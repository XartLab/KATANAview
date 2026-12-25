// SPDX-License-Identifier: AGPL-3.0-only
import { currentRendering, useThemeRevision } from '../../styles/appearance'
import { msg } from '@lingui/core/macro'
import { pricePrecision } from '@katanaview/market/rules'
import { useLingui } from '@lingui/react/macro'
import type { MessageDescriptor } from '@lingui/core'
import { translateText } from '../../i18n/translate-message'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { type Instrument } from '@katanaview/market/instruments'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { playEvent } from '../kit/alerts/sound-events'
import { formatQuantity } from '@katana-ui/react/quant'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { missingReason } from '../kit/market/missing-reason'
import { PanelState } from '../kit/PanelState'
import { ChangeSymbolButton } from '../kit/ChangeSymbolButton'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import { tableStyle } from '../kit/table/table-appearance'
import type { PanelContext } from '../kit/types'
import { flowPalette } from './tl-draw'
import type { FlowSection } from './tl-model'
import { FLOW_PAINTER, type FlowPaintView, type FlowSoundEvent, type FlowStatus } from './tl-painter'
import { flowSettings, MAX_SPLIT, MIN_SPLIT, sectionShown, type FlowSettings } from './tl-settings'

// 成交与强平主体（主线程这一半）：上下两段各一块画布交给画图 Worker（tl-painter.ts），中间的分隔条是 DOM，能拖、能用方向键调；
// 拖完把比例存进设置。现货没有强平，强平那一段显示空态。

export function TradesLiquidationsBody({ ctx }: { ctx: PanelContext }) {
  // 字号跟全局文字大小走：改了要重渲染。
  useThemeRevision()
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它的大单成交与强平`}
        offline={t`成交与强平不显示任何成交`}
      />
    )
  if (!resolved.feed.subscribeTrades) {
    const why = missingReason(resolved.source, 'trades')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供逐笔成交`} actions={<ChangeSymbolButton ctx={ctx} />}>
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

const SECTION_NAME: Record<FlowSection, MessageDescriptor> = {
  trades: msg({ message: '成交', context: '成交与强平' }),
  liquidations: msg`强平`,
}
/** 句中的段名（英文小写）：「等成交…」「最近没有 ≥ $50K 的成交」。 */
const SECTION_NAME_INLINE: Record<FlowSection, MessageDescriptor> = {
  trades: msg({ message: '成交', context: '成交与强平，句中' }),
  liquidations: msg({ message: '强平', context: '成交与强平，句中' }),
}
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
  const { t } = useLingui()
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
          aria-label={t`成交与强平的分界`}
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
  const { i18n, t } = useLingui()
  const [status, setStatus] = useState<FlowStatus>({ type: 'status', ready: false, empty: false })
  const { appearance } = settings
  const tiers = settings.tiers[section]
  const floor = formatQuantity(tiers[0], 'usd', appearance.size)
  const name = i18n._(SECTION_NAME[section])
  const inlineName = i18n._(SECTION_NAME_INLINE[section])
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
        <PanelState tag={t`没有`} title={t`现货没有强平`}>
          <p>{t`强平只出现在永续、期货这类有杠杆的品种上。`}</p>
        </PanelState>
      </section>
    )
  }
  if (!supported)
    return (
      <section className="kc-flow-pane" style={style} aria-label={name}>
        {caption}
        <PanelState tag={t`不支持`} title={t`这个数据源不提供强平`}>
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
      fontSize: Math.round(appearance.fontSize * currentRendering().textScale),
      family: css.getPropertyValue('--font-sans').trim() || 'sans-serif',
      palette: flowPalette((variable) => css.getPropertyValue(variable).trim(), settings.colors, appearance.altRow),
      decimals: appearance.priceDigits ?? pricePrecision(instrument),
      size: appearance.size,
      venueMark: translateText(parseSymbolRef(symbol).venue?.mark ?? '?'),
      sideNames: { long: t`多头`, short: t`空头` },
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
        label={t`${symbol} ${name}：最新的在最上面`}
      >
        {!status.ready && <PanelState tag={t`等待`} title={t`等${{ name: inlineName }}…`} />}
        {status.ready && status.empty && (
          <PanelState title={t`最近没有 ≥ ${floor} 的${{ name: inlineName }}`}>
            <p>{t`调低门槛或倍数。`}</p>
          </PanelState>
        )}
      </PaintSurface>
    </section>
  )
}
