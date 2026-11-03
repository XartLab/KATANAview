// SPDX-License-Identifier: AGPL-3.0-only
import { translateText } from '../../i18n/translate-message'
import { parseSymbolRef, type Instrument } from '@katanaview/market'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { playEvent } from '../kit/sound-events'
import { formatQuantity } from '../kit/quantity-format'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import { tableStyle } from '../kit/table-appearance'
import type { PanelContext } from '../kit/types'
import { flowPalette } from './tl-draw'
import type { FlowSection } from './tl-model'
import { FLOW_PAINTER, type FlowPaintView, type FlowSoundEvent, type FlowStatus } from './tl-painter'
import { flowSettings, MAX_SPLIT, MIN_SPLIT, sectionShown, type FlowSettings } from './tl-settings'

// 成交与强平主体（主线程这一半）：上下两段各一块画布交给画图 Worker（tl-painter.ts），中间的分隔条是 DOM，能拖、能用方向键调；
// 拖完把比例存进设置。现货没有强平，强平那一段显示空态。

export function TradesLiquidationsBody({ ctx }: { ctx: PanelContext }) {
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle="选择一个品种看它的大单成交与强平"
        offline="成交与强平不显示任何成交"
      />
    )
  if (!resolved.feed.subscribeTrades) {
    const why = missingReason(resolved.source, 'trades')
    return (
      <PanelState tag="不支持" title="这个数据源不提供逐笔成交">
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <Flow
      key={resolved.symbol}
      ctx={ctx}
      source={resolved.source.id}
      symbol={resolved.symbol}
      instrument={resolved.instrument}
      liquidations={!!resolved.feed.subscribeLiquidations}
      whyNoLiquidations={missingReason(resolved.source, 'liquidations')}
    />
  )
}

const SECTION_NAME: Record<FlowSection, string> = { trades: '成交', liquidations: '强平' }
const KEY_STEP = 5

function Flow({
  ctx,
  source,
  symbol,
  instrument,
  liquidations,
  whyNoLiquidations,
}: {
  ctx: PanelContext
  source: string
  symbol: string
  instrument: Instrument
  liquidations: boolean
  whyNoLiquidations: string | null
}) {
  const settings = flowSettings(ctx.settings)
  const box = useRef<HTMLDivElement>(null)
  /** 拖动时的比例；松手才存进设置。 */
  const [dragging, setDragging] = useState<number | null>(null)
  const split = dragging ?? settings.split
  const both = settings.sections === 'both'
  const save = (value: number) =>
    ctx.dispatch({ type: 'set', key: 'split', value: Math.round(Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, value))) })
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const rect = box.current!.getBoundingClientRect()
    return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, ((event.clientY - rect.top) / rect.height) * 100))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    save(settings.split + (event.key === 'ArrowUp' ? -KEY_STEP : KEY_STEP))
  }
  const pane = (section: FlowSection) => (
    <FlowPane
      key={section}
      section={section}
      settings={settings}
      source={source}
      symbol={symbol}
      instrument={instrument}
      supported={section === 'trades' || liquidations}
      whyNot={section === 'liquidations' ? whyNoLiquidations : null}
      grow={both ? (section === 'trades' ? split : 100 - split) : 100}
    />
  )
  return (
    <div ref={box} className="kc-flow" style={tableStyle(settings.appearance)}>
      {sectionShown(settings.sections, 'trades') && pane('trades')}
      {both && (
        <div
          className="kc-flow-divider"
          role="separator"
          aria-orientation="horizontal"
          aria-label="成交与强平的分界"
          tabIndex={0}
          aria-valuemin={MIN_SPLIT}
          aria-valuemax={MAX_SPLIT}
          aria-valuenow={Math.round(split)}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            setDragging(at(event))
          }}
          onPointerMove={(event) => {
            if (dragging !== null) setDragging(at(event))
          }}
          onPointerUp={(event) => {
            if (dragging === null) return
            save(at(event))
            setDragging(null)
          }}
          onPointerCancel={() => setDragging(null)}
        />
      )}
      {sectionShown(settings.sections, 'liquidations') && pane('liquidations')}
    </div>
  )
}

function FlowPane({
  section,
  settings,
  source,
  symbol,
  instrument,
  supported,
  whyNot,
  grow,
}: {
  section: FlowSection
  settings: FlowSettings
  source: string
  symbol: string
  instrument: Instrument
  supported: boolean
  whyNot: string | null
  grow: number
}) {
  const [status, setStatus] = useState<FlowStatus>({ type: 'status', ready: false, empty: false })
  const { appearance } = settings
  const tiers = settings.tiers[section]
  const floor = formatQuantity(tiers[0], 'usd', appearance.size)
  const name = SECTION_NAME[section]
  const caption = (
    <div className="kc-flow-caption">
      {name}
      <span>≥ {floor}</span>
    </div>
  )
  const style = { flexGrow: grow }
  if (section === 'liquidations' && instrument.product === 'spot') {
    return (
      <section className="kc-flow-pane" style={style} aria-label={name}>
        {caption}
        <PanelState tag="没有" title="现货没有强平">
          <p>强平只出现在永续、期货这类有杠杆的品种上。</p>
        </PanelState>
      </section>
    )
  }
  if (!supported)
    return (
      <section className="kc-flow-pane" style={style} aria-label={name}>
        {caption}
        <PanelState tag="不支持" title="这个数据源不提供强平">
          {whyNot && <p>{whyNot}</p>}
        </PanelState>
      </section>
    )
  const view = (element: HTMLElement): FlowPaintView => {
    const css = getComputedStyle(element)
    return {
      section,
      tiers,
      rowHeight: appearance.rowHeight,
      fontSize: appearance.fontSize,
      family: css.getPropertyValue('--font-sans').trim() || 'sans-serif',
      palette: flowPalette((variable) => css.getPropertyValue(variable).trim(), settings.colors, appearance.altRow),
      decimals: appearance.priceDigits ?? instrument.precision,
      size: appearance.size,
      venueMark: translateText(parseSymbolRef(symbol).venue?.mark ?? '?'),
      sound: settings.sound[section],
    }
  }
  const onStatus = (report: unknown) => {
    const message = report as FlowStatus | FlowSoundEvent
    if (message.type === 'status') return setStatus(message)
    // 同一个音高 0.4 秒内只响一次（提示音那边管）；档越高音越高。归在设置 › 声音的「磁带提醒」下。
    playEvent('tape', message.tier >= 4 ? 'tick-high' : message.tier === 3 ? 'tick-mid' : 'tick-low')
  }
  return (
    <section className="kc-flow-pane" style={style} aria-label={name}>
      {caption}
      <PaintSurface
        kind={FLOW_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        onStatus={onStatus}
        className="kc-canvas-table-rows"
        canvasClassName="kc-canvas-table-canvas"
        label={`${symbol} ${name}：最新的在最上面`}
      >
        {!status.ready && <PanelState tag="等待" title={`等${name}…`} />}
        {status.ready && status.empty && (
          <PanelState title={`最近没有 ≥ ${floor} 的${name}`}>
            <p>调低门槛或倍数。</p>
          </PanelState>
        )}
      </PaintSurface>
    </section>
  )
}
