// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Info, Settings2, StickyNote } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { FeedStatus, PaneInfo } from '@katanaview/chart'
import { parseSymbolRef, FORMULA_VENUE } from '@katanaview/market/catalog'
import { tradesRoundTheClock, type Instrument } from '@katanaview/market/instruments'
import type { MarketStatus } from '@katanaview/market/market-status'
import { translateText } from '../../../i18n/translate-message'
import { Badges } from '../../../ui/Badges'
import { Led } from '../../../ui/Led'
import { RollingText } from '../../../ui/RollingText'
import { VenueLogo } from '../../../ui/VenueLogo'
import { usePanelHost } from '../../kit/host'
import { MARKET_STATUS_LED, marketStatusName, marketStatusTitle, quoteDelayText } from '../../kit/market/market-status'
import { symbolCode, symbolTip } from '../../kit/symbol/symbol-identity'
import type { Layer, PanelContext } from '../../kit/types'
import { isCompare } from '../appearance/compare'
import { DrawingRail } from '../drawings/drawing-rail/DrawingRail'
import type { Armed } from '../drawings/drawing-rail/rail-contract'
import { visibleTools } from '../drawings/drawings'
import { useDrawingRail } from '../drawings/use-drawing-rail'
import { HudStack } from '../hud/HudStack'
import { barReadout } from '../hud/readout'
import { legendItems, legendTitle } from '../hud/status-line'
import { CompareRow } from '../indicators/indicator-legend/CompareRow'
import { IndicatorRow } from '../indicators/indicator-legend/IndicatorRow'
import { LegendValues } from '../indicators/indicator-legend/LegendValues'
import { compareRow, indicatorRow, legendRowActions } from '../indicators/indicator-rows'
import { layerDef } from '../indicators/studies'
import type { LegendValues as LegendReadout } from '../LiveChart'
import { LegendInterval } from '../timeframe/LegendInterval'
import { ChartTradeBar, ChartTradeNote } from '../trade/ChartTradeBar'

/** 绘图栏上的组：正式构建不列还画不了的工具（#722）。 */
const RAIL_GROUPS = visibleTools(import.meta.env.PROD)

export function ChartDrawingRail({
  ctx,
  armed,
  onArm,
}: {
  ctx: PanelContext
  armed: Armed
  onArm: (armed: Armed) => void
}) {
  return <DrawingRail groups={RAIL_GROUPS} armed={armed} onArm={onArm} {...useDrawingRail(ctx)} />
}

/**
 * 图例品种：标题（代码、描述或两者，设置 › 状态栏）+ 交易所 logo（照 OpenMarket csb__venue，悬停显示交易所，点开品种搜索；
 * 状态栏里能关）+ 品种笔记的按钮（#703：写了笔记的一直显示，悬停是全文；没写的悬停图例才出来，不占图例的地方）。
 */
function LegendSymbol({ ctx, instrument }: { ctx: PanelContext; instrument: Instrument | null }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const symbol = ctx.instance.symbol
  const note = useSelector(host.store, (state) => (symbol ? state.prefs.symbolNotes[symbol] : undefined))
  if (!symbol)
    return (
      <b>
        <Trans>未选品种</Trans>
      </b>
    )
  const ref = parseSymbolRef(symbol)
  const items = legendItems(ctx.settings)
  return (
    <>
      <b title={symbolTip(symbol, instrument)}>{legendTitle(items.title, symbolCode(symbol), instrument)}</b>
      <Badges instrument={instrument} />
      {ref.venue && items.logo && (
        <Button
          variant="icon"
          size="icon"
          className="kc-legend-venue"
          title={translateText(ref.venue.name)}
          aria-label={t`交易所：${translateText(ref.venue.name)}，换品种`}
          onClick={() => ctx.openDialog({ type: 'instruments' })}
        >
          <VenueLogo venue={ref.venue} size={14} />
        </Button>
      )}
      <Button
        variant="icon"
        size="icon"
        className={`kc-legend-notebtn${note === undefined ? '' : ' has-note'}`}
        title={note ?? t({ message: '写笔记', context: 'tooltip' })}
        aria-label={note === undefined ? t`写笔记` : t`笔记`}
        onClick={() => ctx.openPanelDialog('symbolNote', { symbol })}
      >
        <StickyNote />
      </Button>
    </>
  )
}

/**
 * 图例里的市场状态（#700）：StatusLED 加「开盘 / 集合竞价 / 午休 / 盘后 / 休市」，放在周期后面。照 TradingView 状态行品种名后的市场状态小标
 * （2026-10-15 在 cn.tradingview.com 看到，悬停写状态；图标的具体样子与位置待核对）。状态由市场包按交易所日历与时段算（marketStatusOf），
 * 只在数据源连着、不在回放里时算；不知道（交易所没有规则、又不是 7×24）时不写。
 */
function LegendMarketStatus({ status, instrument }: { status: MarketStatus | null; instrument: Instrument | null }) {
  if (status === null || instrument === null) return null
  const name = marketStatusName(status)
  return (
    <span
      className={`kc-legend-market is-${status}`}
      title={marketStatusTitle(status, tradesRoundTheClock(instrument))}
      data-market-status={status}
    >
      <Led state={MARKET_STATUS_LED[status]} label={name} />
      {name}
    </span>
  )
}

/**
 * 延迟行情的标记（#700）：数据源随品种声明了延迟（Instrument.delaySeconds）时写「延迟 N 分钟」，没声明什么也不写。
 * 照 TradingView 状态行的延迟数据标记（「D」图标、悬停写 Data is delayed，库文档 Legend 页，按对齐表 6.89 的转述，待核对）；我们直接写字。
 * 跟市场状态不同，它不受「开市状态」开关管：看的是不是实时的数，不能藏。
 */
function LegendDelay({ instrument, live }: { instrument: Instrument | null; live: boolean }) {
  const text = live && instrument ? quoteDelayText(instrument.delaySeconds) : null
  if (text === null) return null
  return (
    <span className="kc-legend-delay" title={text}>
      {text}
    </span>
  )
}

/** 指标是否画在自己的副图（叠加的和还不能算的留在主图例里）。 */
/** 图例贴在自己副图左上角的指标。画成表格的（集群统计）副图里没有空地方，图例放在主图的图例里（照 ATAS 不在表格上写指标名）。 */
const ownPane = (layer: Layer) => {
  const def = layerDef(layer)
  return def?.overlay === false && def.table !== true
}

/** 比较品种图例上写的原因：接不上（数据源、品种）优先，再是数据源报的（出错、没数据、加载中）。 */
export function compareNotes(
  resolved: ReadonlyMap<string, string>,
  statuses: ReadonlyMap<string, FeedStatus>,
): ReadonlyMap<string, string> {
  const notes = new Map(resolved)
  for (const [id, status] of statuses) {
    if (notes.has(id)) continue
    if (status.state === 'error')
      notes.set(id, status.message ? t`出错：${status.message}` : t({ message: '出错', context: '状态' }))
    else if (status.state === 'empty') notes.set(id, t`这个周期没有数据`)
    else if (status.state === 'loading') notes.set(id, t`正在加载…`)
  }
  return notes
}

/** 「开高低收读数颜色」设置：给了颜色就把它放进 --legend-ohlc（panel 样式里读数的字色读它），没给用主题的正文色。 */
const ohlcInk = (value: unknown): CSSProperties =>
  typeof value === 'string' && value.trim() ? ({ '--legend-ohlc': value } as CSSProperties) : {}

/** 图例的位置与可用宽度：左边让开左价格轴，右边让开右价格轴（--legend-inset 是两列价格轴的宽，panel.css 里从最大宽度里扣）。 */
const legendStyle = (left: number, right: number): CSSProperties => ({
  ...(left ? { left: `calc(var(--space-2) + ${left}px)` } : {}),
  ...(left + right ? ({ '--legend-inset': `${left + right}px` } as CSSProperties) : {}),
})

/**
 * 主图例照 OpenMarket：品种行（代码 · 周期 · OHLC · 涨跌 · 量）+ 比较的品种各一行 + 主图上的每个指标一行。没有数据一律「—」。
 * left、right：左右价格轴各占多宽（有左价格轴时图例跟着往右挪，右边不伸进价格轴，写不下的值在行尾截掉）。folded：主图被别的窗格最大化收成了细条，只留品种行。
 */
export function ChartHeaderLegend({
  ctx,
  instrument,
  values,
  live,
  left,
  right,
  folded,
  compares,
  paneIds,
  marketStatus,
  rootRef,
}: {
  ctx: PanelContext
  instrument: Instrument | null
  values: LegendReadout | null
  live: boolean
  /** 品种现在的市场状态（数据源连着、不在回放里时按交易所时段算；不知道是 null）：开市状态开着才写。 */
  marketStatus: MarketStatus | null
  left: number
  right: number
  folded: boolean
  compares: { colors: ReadonlyMap<string, string>; notes: ReadonlyMap<string, string> }
  /** 图上现有的窗格 id：比较品种放进了新面板的，图例贴在那个面板左上角，不在这里写。 */
  paneIds: ReadonlySet<string>
  /** 图例根节点：主体量它占的矩形告诉引擎（见 legend-box.ts）。 */
  rootRef: (element: HTMLDivElement | null) => void
}) {
  const { t } = useLingui()
  const { instance, settings } = ctx
  const rowActions = legendRowActions(ctx, usePanelHost())
  const bar = barReadout(values)
  const items = legendItems(settings)
  const ohlc = [
    [t`开`, bar.ohlc.open],
    [t`高`, bar.ohlc.high],
    [t`低`, bar.ohlc.low],
    [t`收`, bar.ohlc.close],
  ] as const
  const readouts = new Map(values?.studies.map((item) => [item.id, item]))
  // 照 OpenMarket：开高低收用正文色，变化时逐位滚动并闪涨跌色；只有涨跌一项按涨跌着色。十字线在看历史时直接换字。
  // KatanaUI 0.8.0 的 RollingText 只在 animate 时调用动效钩子。历史读数直接显示文本，避免同一实例切换钩子顺序。
  const rolling = (value: number, text: string) =>
    values?.latest === true ? <RollingText text={text} value={value} animate /> : text
  // 涨跌：这一根比上一根（柱的涨跌），或比昨天最后一根的收盘（比昨天收盘的涨跌）；两项各自开关。
  const changes = [
    { shown: items.barChange, label: t`涨跌`, change: bar.change },
    { shown: items.dayChange, label: t`日涨跌`, change: bar.dayChange },
  ]
  return (
    <div
      className={`kc-legend${folded ? ' is-folded' : ''}`}
      ref={rootRef}
      style={{ ...legendStyle(left, right), ...ohlcInk(settings.ohlcColor) }}
    >
      <div className="kc-legend-row is-symbol">
        <LegendSymbol ctx={ctx} instrument={instrument} />
        <LegendInterval ctx={ctx} />
        {items.marketStatus && <LegendMarketStatus status={marketStatus} instrument={instrument} />}
        <LegendDelay instrument={instrument} live={live} />
        {/* 没选品种就只有「未选品种 · 5m」：没有数可读，不摆一排「开— 高— 低— 收—」（#352 评审）。 */}
        {instance.symbol !== null && (
          <LegendValues>
            {items.ohlc &&
              ohlc.map(([key, { value, text }]) => (
                <span key={key} className="kc-legend-kv is-value">
                  <i>{key}</i>
                  {value === undefined ? text : rolling(value, text)}
                </span>
              ))}
            {changes.map(
              ({ shown, label, change }) =>
                shown && (
                  <span key={label} className={`kc-legend-kv${change.tone === null ? '' : ` is-${change.tone}`}`}>
                    <i>{label}</i>
                    {change.value === null ? change.text : rolling(change.value, change.text)}
                  </span>
                ),
            )}
            {items.volume && (
              <span className="kc-legend-kv">
                <i>
                  <Trans>量</Trans>
                </i>
                {/* 公式品种没有成交量，不写 0 */}
                {instrument?.venue === FORMULA_VENUE ? '—' : bar.volume}
              </span>
            )}
          </LegendValues>
        )}
        {/* 照 OpenMarket 的品种图例齿轮：悬停出现，点开这张图的设置（单图配色在「样式」页）。 */}
        <span className="kc-legend-actions">
          {/* 品种信息（#700）：照 TradingView 图例上品种行的「Symbol info」（悬停出的更多菜单里，位置待核对），这里跟齿轮并排放一个 i。 */}
          {instance.symbol !== null && (
            <Button
              variant="icon"
              size="icon"
              className="k-icon-btn"
              aria-label={t`品种信息`}
              title={t({ message: '品种信息', context: 'tooltip' })}
              onClick={() => ctx.openPanelDialog('symbolInfo')}
            >
              <Info />
            </Button>
          )}
          <Button
            variant="icon"
            size="icon"
            className="k-icon-btn"
            aria-label={t`图表设置`}
            title={t({ message: '图表设置', context: 'tooltip' })}
            onClick={() => ctx.openSettings()}
          >
            <Settings2 />
          </Button>
        </span>
      </div>
      {!folded && items.tradeButtons ? <ChartTradeBar ctx={ctx} /> : <ChartTradeNote ctx={ctx} />}
      {!folded &&
        instance.config.layers
          .filter((layer) => isCompare(layer) && !(live && paneIds.has(layer.id)))
          .map((layer) => (
            <CompareRow
              key={layer.id}
              row={compareRow(
                layer,
                live ? values?.compares[layer.id] : undefined,
                live ? compares.notes.get(layer.id) : undefined,
                compares.colors.get(layer.id),
              )}
              actions={rowActions}
            />
          ))}
      {!folded &&
        settings.hideIndicators !== true &&
        instance.config.layers
          // 不叠加的指标这一次没给副图输出时（#1123，引擎收起了它的窗格，paneIds 里没有它）：图例也回到主图。
          .filter((layer) => !isCompare(layer) && (!live || !ownPane(layer) || !paneIds.has(layer.id)))
          .map((layer) => (
            <IndicatorRow
              key={layer.id}
              row={indicatorRow(settings, layer, readouts.get(layer.id), live)}
              actions={rowActions}
            />
          ))}
      {/* 左上角的 HUD 卡排在图例下面（#589）：图例多一行它就往下让，量图例的矩形时也把它算进去。 */}
      {!folded && settings.hideIndicators !== true && <HudStack studies={values?.studies} anchor="top-left" />}
    </div>
  )
}

/** 副图图例：贴在每个副图左上角，照 TradingView。 */
export function PaneLegends({
  ctx,
  panes,
  values,
  compares,
  hideIndicators,
}: {
  ctx: PanelContext
  panes: readonly PaneInfo[]
  values: LegendReadout | null
  compares: { colors: ReadonlyMap<string, string>; notes: ReadonlyMap<string, string> }
  hideIndicators: boolean
}) {
  const readouts = new Map(values?.studies.map((item) => [item.id, item]))
  const rowActions = legendRowActions(ctx, usePanelHost())
  return panes.slice(1).map((pane) => {
    const layer = ctx.instance.config.layers.find((item) => item.id === pane.id)
    if (!layer) return null
    // 比较品种放进新面板（#153）：它的图例行贴在那个面板左上角，跟指标的副图一样。
    const row = isCompare(layer) ? (
      <CompareRow
        row={compareRow(layer, values?.compares[layer.id], compares.notes.get(layer.id), compares.colors.get(layer.id))}
        actions={rowActions}
      />
    ) : ownPane(layer) && !hideIndicators ? (
      <IndicatorRow row={indicatorRow(ctx.settings, layer, readouts.get(layer.id), true)} actions={rowActions} />
    ) : null
    return (
      row && (
        <div
          key={pane.id}
          className={`kc-legend is-pane${pane.collapsed ? ' is-folded' : ''}`}
          style={{ top: pane.top + 4, ...legendStyle(pane.left, pane.right) }}
        >
          {row}
        </div>
      )
    )
  })
}
