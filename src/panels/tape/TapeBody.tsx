// SPDX-License-Identifier: AGPL-3.0-only
import { useThemeRevision } from '../../styles/appearance'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@katana-ui/react'
import { pricePrecision } from '@katanaview/market/rules'
import { useLingui } from '@lingui/react'
import { hotkeyText } from '../../hotkeys/match'
import { t } from '@lingui/core/macro'
import { columnLabel } from '../kit/table/label-text'
import { useId, useState } from 'react'
import { canvasFont } from '../kit/paint/canvas-font'
import { resolveColumns } from '../kit/config'
import { playEvent } from '../kit/alerts/sound-events'
import { useFreezeClear } from '../kit/toolbar/freeze-clear'
import { MenuEntries } from '../kit/toolbar/MenuEntries'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { missingReason } from '../kit/market/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import { tableStyle } from '../kit/table/table-appearance'
import type { MenuEntry, PanelContext } from '../kit/types'
import { layoutTapeColumns, readTapePalette } from './tape-draw'
import { StrengthBar } from './StrengthBar'
import { tapeAlerts } from '../kit/alerts/tape-alerts'
import { TAPE_PAINTER, type TapeAlertEvent, type TapePaintView, type TapeStatus } from './tape-painter'
import { speedLevel } from '../kit/tape-model'
import { tapeView } from './tape-settings'
import { tapeColumnHint, tapeColumnName } from './tape-hints'
import { tapeSummary } from './tape-summary'
import { useThrottledText } from '../kit/paint/use-throttled-text'
import type { UnitSymbols } from '../kit/market/volume-unit'

// 逐笔成交带主体（主线程这一半）：速率与列头是 DOM；行交给画图 Worker 画，成交也在 Worker 里收（tape-painter.ts）。
// 这里把设置解析成画法参数、读颜色与字体，显示 Worker 回报的状态；冻结与清空是成交带类面板共用的（kit/freeze-clear.ts）。

export function TapeBody({ ctx }: { ctx: PanelContext }) {
  // 行高、列宽跟全局文字大小走：改了要重渲染。
  useThemeRevision()
  useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它的逐笔成交`}
        offline={t`逐笔成交带不显示任何成交`}
      />
    )
  if (!resolved.feed.subscribeTrades) {
    const why = missingReason(resolved.source, 'trades')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供逐笔成交`}>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <TapeList
      key={resolved.symbol}
      ctx={ctx}
      source={resolved.source.id}
      symbol={resolved.symbol}
      precision={pricePrecision(resolved.instrument)}
      symbols={{ base: resolved.instrument.base, quote: resolved.instrument.quote }}
    />
  )
}

/** 列头靠左的列（其余靠右）。 */
const START = new Set(['bar', 'price'])

function TapeList({
  ctx,
  source,
  symbol,
  precision,
  symbols,
}: {
  ctx: PanelContext
  source: string
  symbol: string
  precision: number
  /** 量的单位用的基础币与计价币（列名里写）。 */
  symbols: UnitSymbols
}) {
  useLingui()
  const { settings, instance } = ctx
  // 速率、买入占比每秒变几次，不能当 role=status 播报；读屏用户聚焦成交带时才作为描述读一遍（2026-10-22，WAI-ARIA 1.2 aria-live 的用法）。
  const statusId = useId()
  const [status, setStatus] = useState<TapeStatus>({
    type: 'status',
    ready: false,
    filteredOut: false,
    rate: null,
    strength: null,
    recent: [],
  })
  const summaryId = useId()
  const summary = useThrottledText(tapeSummary(status.recent, precision), 1000)
  const { frozen, register, onKeyDown } = useFreezeClear(instance.id)
  const view = tapeView(settings, resolveColumns(ctx.spec.columns, instance.config.columns))
  const paintView = (element: HTMLElement): TapePaintView => ({
    ...view,
    palette: readTapePalette(element, view.colors, view.altRow),
    font: canvasFont(element, view.fontSize, 'sans'),
    decimals: precision,
    frozen,
    alerts: tapeAlerts(instance.config.layers),
    bestLabels: { ask: t`卖一`, bid: t`买一` },
  })
  const onReport = (report: unknown) => {
    const message = report as TapeStatus | TapeAlertEvent
    if (message.type === 'status') return setStatus(message)
    // 同一个音高 0.4 秒内只响一次（提示音那边管），一阵密集成交不会连成一片。设置 › 声音里「磁带提醒」关了不响、选了别的音就响那个。
    playEvent('tape', `tick-${message.tone}`)
  }
  // 面板级的项（冻结、清空在工具条，克隆面板在 ⋮）不放内容区右键，这里只剩设置（#1839）。
  const entries: MenuEntry[] = [{ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }]

  const layout = layoutTapeColumns(view.columns, 100)
  const rate = status.rate === null ? null : status.rate.toFixed(1)
  // 口径写在数字旁边（#1664）：速率是最近几秒的滚动笔数，买方强弱按量、按半衰期衰减；两个窗口都是设置里的值，改了文字跟着变。
  const speedSeconds = view.speedWindowMs / 1000
  const halfLifeSeconds = view.strengthHalfLifeMs / 1000
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          tabIndex={0}
          role="group"
          aria-describedby={`${statusId} ${summaryId}`}
          aria-label={t`${symbol} 逐笔成交：${hotkeyText('tape.clear')} 清空，右键打开菜单`}

          className="kc-canvas-table"
          style={tableStyle(view)}
          onKeyDown={onKeyDown}
        >
          <div className="kc-canvas-table-status kc-tape-status" id={statusId}>
            <span
              className={`kc-tape-speed is-${speedLevel(status.rate, view.speedThreshold)}`}
              title={t({
                message: `成交速率：最近 ${speedSeconds} 秒的成交笔数 ÷ 秒数，滚动窗口，设置 › 速率与强弱里改。清空后不满一个窗口时按实际过去的时间算（至少 1 秒）`,
                context: 'tooltip',
              })}
            >
              {rate === null ? t`等成交…` : t`${rate} 笔/秒 · ${speedSeconds} 秒滚动`}
              {frozen ? t` · 已冻结` : ''}
            </span>
            {status.strength !== null && <StrengthBar buy={status.strength} halfLifeSeconds={halfLifeSeconds} />}
          </div>
          <span className="kc-visually-hidden" id={summaryId}>
            {summary}
          </span>
          <div className="kc-canvas-table-head">
            {layout.map((column) => {
              // 数量那一列的名字带单位，$ / 币 切换时跟着变（成交量 (SIM1) / 成交额 (USDT)）；挂单量一直按币，名字写「挂单量 (SIM1)」。
              const label = tapeColumnName(column.id, view.units, symbols, columnLabel(ctx.spec.columns, column.id))
              return (
                <span
                  key={column.id}
                  className={`kc-canvas-table-col${START.has(column.id) ? '' : ' is-end'}`}
                  style={{ width: `${column.width}%` }}
                  title={tapeColumnHint(column.id, view.units, symbols)}
                >
                  {column.id === 'bar' ? null : label}
                </span>
              )
            })}
          </div>
          <PaintSurface
            kind={TAPE_PAINTER}
            source={source}
            symbol={symbol}
            view={paintView}
            onStatus={onReport}
            onHandle={register}
            className="kc-canvas-table-rows"
            canvasClassName="kc-canvas-table-canvas"
          >
            {!status.ready && <PanelState tag={t`等待`} title={t`等成交…`} />}
            {status.ready && status.filteredOut && (
              <PanelState title={t`最近的成交都被筛掉了`}>
                <p>{t`放宽方向、最小金额或过滤条件。`}</p>
              </PanelState>
            )}
          </PaintSurface>
        </div>
      </ContextMenuTrigger>
      {/* 菜单开着时焦点在菜单里（它挂在面板外面），菜单上标着清空的键，也在这里拦下。 */}
      <ContextMenuContent aria-label={t`逐笔成交菜单`} onKeyDown={onKeyDown}>
        <MenuEntries entries={entries} />
      </ContextMenuContent>
    </ContextMenu>
  )
}
