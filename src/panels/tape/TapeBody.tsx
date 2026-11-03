// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react'
import { hotkeyText } from '../../hotkeys/match'
import { ContextMenu } from '@base-ui/react/context-menu'
import { t } from '@lingui/core/macro'
import { columnLabel } from '../kit/label-text'
import { useId, useState } from 'react'
import { canvasFont } from '../kit/canvas-font'
import { resolveColumns } from '../kit/config'
import { playEvent } from '../kit/sound-events'
import { freezeClearEntries, useFreezeClear } from '../kit/freeze-clear'
import { MenuEntries } from '../kit/MenuEntries'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import { tableStyle } from '../kit/table-appearance'
import type { MenuEntry, PanelContext } from '../kit/types'
import { layoutTapeColumns, readTapePalette } from './tape-draw'
import { StrengthBar } from './StrengthBar'
import { tapeAlerts } from '../kit/tape-alerts'
import { TAPE_PAINTER, type TapeAlertEvent, type TapePaintView, type TapeStatus } from './tape-painter'
import { speedLevel } from '../kit/tape-model'
import { tapeView } from './tape-settings'
import { tapeSummary } from './tape-summary'
import { useThrottledText } from '../kit/use-throttled-text'

// 逐笔成交带主体（主线程这一半）：速率与列头是 DOM；行交给画图 Worker 画，成交也在 Worker 里收（tape-painter.ts）。
// 这里把设置解析成画法参数、读颜色与字体，显示 Worker 回报的状态；冻结与清空是成交带类面板共用的（kit/freeze-clear.ts）。

export function TapeBody({ ctx }: { ctx: PanelContext }) {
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
      precision={resolved.instrument.precision}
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
}: {
  ctx: PanelContext
  source: string
  symbol: string
  precision: number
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
  // 右键菜单照 ATAS Smart Tape 的 Freeze、Reset（我们叫清空）、Clone Window、Settings。
  const entries: MenuEntry[] = [
    ...freezeClearEntries(instance.id, frozen),
    { type: 'item', label: t`复制面板`, disabled: ctx.clone === null, onSelect: () => ctx.clone?.() },
    { type: 'separator' },
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
  ]

  const layout = layoutTapeColumns(view.columns, 100)
  const rate = status.rate === null ? null : status.rate.toFixed(1)
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <div
            tabIndex={0}
            role="group"
            aria-describedby={`${statusId} ${summaryId}`}
            aria-label={t`${symbol} 逐笔成交：${hotkeyText('tape.clear')} 清空，右键打开菜单`}
          />
        }
        className="kc-canvas-table"
        style={tableStyle(view)}
        onKeyDown={onKeyDown}
      >
        <div className="kc-canvas-table-status kc-tape-status" id={statusId}>
          <span className={`kc-tape-speed is-${speedLevel(status.rate, view.speedThreshold)}`}>
            {rate === null ? t`等成交…` : t`${rate} 笔/秒`}
            {frozen ? t` · 已冻结` : ''}
          </span>
          {status.strength !== null && <StrengthBar buy={status.strength} />}
        </div>
        <span className="kc-visually-hidden" id={summaryId}>
          {summary}
        </span>
        <div className="kc-canvas-table-head">
          {layout.map((column) => (
            <span
              key={column.id}
              className={`kc-canvas-table-col${START.has(column.id) ? '' : ' is-end'}`}
              style={{ width: `${column.width}%` }}
            >
              {column.id === 'bar' ? null : columnLabel(ctx.spec.columns, column.id)}
            </span>
          ))}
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
      </ContextMenu.Trigger>
      {/* 菜单开着时焦点在菜单里（它挂在面板外面），菜单上标着清空的键，也在这里拦下。 */}
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="kc-menu-positioner">
          <ContextMenu.Popup className="k-pop" aria-label={t`逐笔成交菜单`} onKeyDown={onKeyDown}>
            <MenuEntries entries={entries} />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
