import { productName, type Instrument } from '@katanaview/market'
import type { FieldSpec } from '../kit/types'

// 设置 › 状态栏：图左上角那一块（TradingView 叫 status line、ATAS 叫图例）显示什么。
// 照 TradingView 的 Chart settings › Status line（对齐表 docs/parity/tradingview.md 第 4.11、4.12、4.13、4.14、4.15 行；
// 标题三选一照图表库文档 https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend 的 Description / Ticker / Ticker and description）。
// 帮助页 https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ 2026-10-15 读到的只有「Status line 可设 logo、title、chart values 等」，没有列出逐项开关的名字与默认值：
// 它们来自对齐表的转述和第三方博客，待核对（对齐表「未核实」第 8 行）。图表库文档那页这次没能打开。
// 默认值就是加这些设置之前图上写的东西：品种代码、交易所 logo、开高低收、涨跌（比上一根）、量、指标名加参数加值。
// 品种 logo：TradingView 的 Logo 是品种自己的图标；我们没有品种图标的数据（不画假数据），目前图例里的 logo 只有交易所的，开关管它。

export const TITLE_MODES = [
  ['ticker', '代码'],
  ['description', '描述'],
  ['both', '代码加描述'],
] as const
export type TitleMode = (typeof TITLE_MODES)[number][0]

export const statusLineFields: FieldSpec[] = [
  {
    key: 'legendLogo',
    label: '交易所 logo',
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: '品种后面的交易所图标（点它换品种）。TradingView 的 Logo 是品种自己的图标，我们没有品种图标的数据，只有交易所的',
  },
  {
    key: 'legendTitle',
    label: '标题',
    tab: 'statusLine',
    type: 'enum',
    default: 'ticker',
    options: TITLE_MODES,
    tip: '代码：BTCUSDT.P；描述：BTC / USDT 永续（交易对加品种类型，品种目录里没有更长的名字）；代码加描述：两个都写',
  },
  { key: 'legendOhlc', label: '开高低收', tab: 'statusLine', type: 'bool', default: true },
  {
    key: 'legendBarChange',
    label: '柱的涨跌',
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: '这一根的收盘比上一根的收盘涨了或跌了多少',
  },
  {
    key: 'legendDayChange',
    label: '比昨天收盘的涨跌',
    tab: 'statusLine',
    type: 'bool',
    default: false,
    tip: '这一根的收盘比昨天最后一根的收盘涨了或跌了多少。昨天按 UTC 0 点切，交易所日历（#193）之后再改；3 日以上的周期没有昨天，写「—」',
  },
  {
    key: 'legendVolume',
    label: '成交量',
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: '只管图例里的量，图上的成交量柱在「样式」页',
  },
  { key: 'legendIndicatorTitle', label: '指标名', tab: 'statusLine', type: 'bool', default: true },
  {
    key: 'legendIndicatorArgs',
    label: '指标参数',
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: 'RSI 14 收盘里的 14 和收盘',
  },
  { key: 'legendIndicatorValues', label: '指标值', tab: 'statusLine', type: 'bool', default: true },
]

/** 图例每一项显示不显示（没设过的都显示，比昨天收盘的涨跌除外）。 */
export type LegendItems = {
  logo: boolean
  title: TitleMode
  ohlc: boolean
  barChange: boolean
  dayChange: boolean
  volume: boolean
  indicatorTitle: boolean
  indicatorArgs: boolean
  indicatorValues: boolean
}

export function legendItems(settings: Record<string, unknown>): LegendItems {
  return {
    logo: settings.legendLogo !== false,
    title: TITLE_MODES.find(([id]) => id === settings.legendTitle)?.[0] ?? 'ticker',
    ohlc: settings.legendOhlc !== false,
    barChange: settings.legendBarChange !== false,
    dayChange: settings.legendDayChange === true,
    volume: settings.legendVolume !== false,
    indicatorTitle: settings.legendIndicatorTitle !== false,
    indicatorArgs: settings.legendIndicatorArgs !== false,
    indicatorValues: settings.legendIndicatorValues !== false,
  }
}

/** 品种的描述：交易对加品种类型（「BTC / USDT 永续」）；品种目录还没到时没有。 */
export const instrumentDescription = (instrument: Pick<Instrument, 'base' | 'quote' | 'product'> | null) =>
  instrument ? `${instrument.base} / ${instrument.quote} ${productName(instrument.product)}` : null

/** 图例品种行的标题：按模式写代码、描述或两者；要描述而没有描述时退回代码。 */
export function legendTitle(
  mode: TitleMode,
  code: string,
  instrument: Pick<Instrument, 'base' | 'quote' | 'product'> | null,
): string {
  const description = instrumentDescription(instrument)
  if (mode === 'ticker' || description === null) return code
  return mode === 'description' ? description : `${code} · ${description}`
}
