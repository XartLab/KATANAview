// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { parseSymbolRef } from '@katanaview/market'
import { resolveColumns } from '../kit/config'
import { priceDecimals, resolveGrouping } from '../kit/grouping'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import type { PanelContext } from '../kit/types'
import { layoutDomColumns, readPalette } from './dom-draw'
import { domSummary } from './dom-summary'
import { DOM_CENTER, DOM_PAINTER, type DomStatus, type DomView } from './dom-painter'
import { canvasFont } from '../kit/canvas-font'

// 市场深度主体（主线程这一半）：列头是 DOM；行交给画图 Worker 画，数据也在 Worker 里收（dom-painter.ts）。
// 这里算画法参数（档位、颜色、字体）、显示状态，把滚轮与「回到中间」转过去。

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟图表的 liveCharts 一样）。 */
export const domViews = new Map<string, { center(): void }>()

export function DomBody({ ctx }: { ctx: PanelContext }) {
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return <SymbolState ctx={ctx} resolved={resolved} idle="选择一个品种看它的盘口" offline="市场深度不显示任何挂单" />
  const { feed, source, symbol, instrument, quote } = resolved
  if (!feed.subscribeDepth || !feed.subscribeTrades) {
    const why = missingReason(source, 'depth', 'trades')
    return (
      <PanelState tag="不支持" title="这个数据源不提供盘口或逐笔">
        <p>市场深度要实时盘口与逐笔成交。</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <DomLadder
      key={symbol}
      ctx={ctx}
      source={source.id}
      symbol={symbol}
      precision={instrument.precision}
      tick={instrument.tickSize}
      price={quote?.last ?? null}
    />
  )
}

function DomLadder({
  ctx,
  source,
  symbol,
  precision,
  tick,
  price,
}: {
  ctx: PanelContext
  source: string
  symbol: string
  precision: number
  tick: number
  price: number | null
}) {
  const { settings, instance } = ctx
  const [status, setStatus] = useState<DomStatus>({ ready: false, live: false, summary: null })
  const grouping = resolveGrouping(tick, price, Number(settings.grouping))
  const columns = resolveColumns(ctx.spec.columns, instance.config.columns)
  const theme = settings.theme === 'katana' ? 'katana' : 'ocean'
  const view = (element: HTMLElement): DomView => ({
    units: settings.units === 'usd' ? 'usd' : 'base',
    sensitivity: Number(settings.sensitivity),
    step: grouping.step,
    tick: grouping.tick,
    decimals: priceDecimals(tick, precision, grouping.step),
    columns,
    palette: readPalette(element, theme),
    font: canvasFont(element, 'data', 'sans'),
  })

  const layout = layoutDomColumns(columns, 100)
  return (
    <div className="kc-dom" data-dom-theme={theme}>
      <div className="kc-dom-head">
        {layout.map((column) => (
          <span key={column.id} className={`kc-dom-col is-${column.id}`} style={{ width: `${column.width}%` }}>
            {ctx.spec.columns?.find((spec) => spec.id === column.id)?.label}
          </span>
        ))}
      </div>
      <PaintSurface
        kind={DOM_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        wheel
        onStatus={(next) => setStatus(next as DomStatus)}
        onHandle={(handle) => {
          if (handle) domViews.set(instance.id, { center: () => handle.input({ type: 'command', name: DOM_CENTER }) })
          else domViews.delete(instance.id)
        }}
        className="kc-dom-rows"
        canvasClassName="kc-dom-canvas"
        label={`${parseSymbolRef(symbol).code} 市场深度`}
        description={domSummary(status, price, precision)}
        title={status.live ? undefined : '实时盘口未连上'}
      >
        {!status.ready && <PanelState tag="加载中" title="正在等盘口" />}
      </PaintSurface>
    </div>
  )
}
