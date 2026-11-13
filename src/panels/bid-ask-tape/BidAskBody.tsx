// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { hotkeyText } from '../../hotkeys/match'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useId, useRef, useState } from 'react'
import { canvasFont } from '../kit/canvas-font'
import { columnLabel } from '../kit/label-text'
import { resolveColumns } from '../kit/config'
import { downloadText } from '../kit/download'
import { freezeClearEntries, useFreezeClear } from '../kit/freeze-clear'
import { MenuEntries } from '../kit/MenuEntries'
import type { PaintHandle } from '../kit/paint-client'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import { tableStyle } from '../kit/table-appearance'
import type { MenuEntry, PanelContext } from '../kit/types'
import { layoutSpreadColumns, readSpreadPalette } from './bid-ask-draw'
import {
  BID_ASK_EXPORT,
  BID_ASK_PAINTER,
  type BidAskExport,
  type BidAskPaintView,
  type BidAskStatus,
} from './bid-ask-painter'
import { bidAskView } from './bid-ask-settings'
import { formatFileStamp } from '../../time/format'

// Bid/Ask Tape 主体（主线程这一半）：段数一行、列头是 DOM；行交给画图 Worker 画，成交也在 Worker 里收（bid-ask-painter.ts）。
// 冻结与清空是成交带类面板共用的（kit/freeze-clear.ts）。

/** 列头靠右的列（时间靠左）。 */
const END = new Set(['bid', 'ask', 'delta', 'bidSize', 'between', 'askSize'])

export function BidAskBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它每个价差里的成交`}
        offline={t`Bid/Ask Tape 不显示任何成交`}
      />
    )
  const { feed, source, symbol, instrument } = resolved
  if (!feed.subscribeTrades) {
    const why = missingReason(source, 'trades')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供逐笔成交`}>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return <SpreadList key={symbol} ctx={ctx} source={source.id} symbol={symbol} precision={instrument.precision} />
}

function SpreadList({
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
  const { t } = useLingui()
  const { settings, instance } = ctx
  // 速率、买入占比每秒变几次，不能当 role=status 播报；读屏用户聚焦成交带时才作为描述读一遍（2026-10-22，WAI-ARIA 1.2 aria-live 的用法）。
  const statusId = useId()
  const [status, setStatus] = useState<BidAskStatus>({ type: 'status', ready: false, rows: 0, unquoted: false })
  const { frozen, register, onKeyDown } = useFreezeClear(instance.id)
  const handle = useRef<PaintHandle | null>(null)
  const view = bidAskView(settings, resolveColumns(ctx.spec.columns, instance.config.columns))
  const paintView = (element: HTMLElement): BidAskPaintView => ({
    columns: view.columns,
    palette: readSpreadPalette(element, view.colors, view.altRow),
    font: canvasFont(element, view.fontSize, 'sans'),
    rowHeight: view.rowHeight,
    decimals: view.priceDigits ?? precision,
    size: view.size,
    milliseconds: view.milliseconds,
    frozen,
  })
  const onReport = (report: unknown) => {
    const message = report as BidAskStatus | BidAskExport
    if (message.type === 'status') return setStatus(message)
    downloadText(message.text, `${symbol.replace(/[@/]/g, '_')}-bid-ask-tape-${formatFileStamp(Date.now())}.csv`)
  }
  // 右键菜单照 ATAS 的 Bid/Ask Tape：Freeze、Save to file、Settings、Clone window、Reset。
  const [freeze, clear] = freezeClearEntries(instance.id, frozen)
  const entries: MenuEntry[] = [
    freeze,
    {
      type: 'item',
      label: t`导出 CSV…`,
      disabled: status.rows === 0,
      onSelect: () => handle.current?.input({ type: 'command', name: BID_ASK_EXPORT }),
    },
    clear,
    { type: 'item', label: t`克隆面板`, disabled: ctx.clone === null, onSelect: () => ctx.clone?.() },
    { type: 'separator' },
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
  ]

  const layout = layoutSpreadColumns(view.columns, 100)
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <div
            tabIndex={0}
            role="group"
            aria-describedby={statusId}
            aria-label={t`${symbol} Bid/Ask Tape：${hotkeyText('tape.clear')} 清空，右键打开菜单`}
          />
        }
        className="kc-canvas-table"
        style={tableStyle(view)}
        onKeyDown={onKeyDown}
      >
        <div className="kc-canvas-table-status" id={statusId}>
          {status.ready ? t`${plural(status.rows, { other: '# 段' })}` : t`等成交…`}
          {frozen ? t` · 已冻结` : ''}
        </div>
        <div className="kc-canvas-table-head">
          {layout.map((column) => (
            <span
              key={column.id}
              className={`kc-canvas-table-col${END.has(column.id) ? ' is-end' : ''}`}
              style={{ width: `${column.width}%` }}
            >
              {columnLabel(ctx.spec.columns, column.id)}
            </span>
          ))}
        </div>
        <PaintSurface
          kind={BID_ASK_PAINTER}
          source={source}
          symbol={symbol}
          view={paintView}
          onStatus={onReport}
          onHandle={(next) => {
            handle.current = next
            register(next)
          }}
          className="kc-canvas-table-rows"
          canvasClassName="kc-canvas-table-canvas"
          label={t`${symbol} 每个价差里的成交：最新的在最上面`}
        >
          {!status.ready && <PanelState tag={t`等待`} title={t`等成交…`} />}
          {status.ready && status.unquoted && (
            <PanelState tag={t`不支持`} title={t`这个数据源的成交不带买一卖一`}>
              <p>{t`分不出打在买一、价差内还是卖一。`}</p>
            </PanelState>
          )}
        </PaintSurface>
      </ContextMenu.Trigger>
      {/* 菜单开着时焦点在菜单里（它挂在面板外面），菜单上标着清空的键，也在这里拦下。 */}
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="kc-menu-positioner">
          <ContextMenu.Popup className="k-pop" aria-label={t`Bid/Ask Tape 菜单`} onKeyDown={onKeyDown}>
            <MenuEntries entries={entries} />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
