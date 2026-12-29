// SPDX-License-Identifier: AGPL-3.0-only
import { followPalette } from '../../kit/market/follow-palette'
import { msg } from '@lingui/core/macro'
import { productName } from '@katanaview/market/catalog'
import { type Instrument } from '@katanaview/market/instruments'
import { translateText } from '../../../i18n/translate-message'
import { cnName } from '../../kit/symbol/symbol-identity'
import type { FieldSpec } from '../../kit/types'
import { clamped } from '../appearance/canvas-appearance'

// 设置 › 状态栏：图左上角那一块（TradingView 叫 status line、ATAS 叫图例）显示什么。
// 照 TradingView 的 Chart settings › Status line（对齐表 docs/parity/tradingview.md 第 4.11、4.12、4.13、4.14、4.15 行；
// 标题三选一照图表库文档 https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend 的 Description / Ticker / Ticker and description）。
// 帮助页 https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ 2026-10-15 读到的只有「Status line 可设 logo、title、chart values 等」，没有列出逐项开关的名字与默认值：
// 它们来自对齐表的转述和第三方博客，待核对（对齐表「未核实」第 8 行）。图表库文档那页这次没能打开。
// 默认值就是加这些设置之前图上写的东西：品种代码、交易所 logo、开高低收、涨跌（比上一根）、量、指标名加参数加值。
// 品种 logo：TradingView 的 Logo 是品种自己的图标；我们没有品种图标的数据（不画假数据），目前图例里的 logo 只有交易所的，开关管它。
// 2026-10-15 在 cn.tradingview.com 实测设置 › 状态行（#294 的评论，只看不改）：商品页有 Logo、标题、开市状态、图表值、K 线变化值、成交量、
// 最后一天变化值、买 / 卖按钮（说明「图表上直接显示买入和卖出按钮」）；指标页有标题（下挂「输入」）、数值、背景（带不透明度滑条）。
// 那次读到的勾选状态是那个账户当前的值，不是出厂默认，所以下面新增项的默认值保持我们现在图上的样子（开市状态、指标背景原来没有，默认关）。

/** 指标背景的不透明度（百分数）：0 全透明、100 是图表底色；开着时默认压一半，K 线还看得出来，字也读得清。TradingView 的滑条范围与默认值待核对。 */
export const INDICATOR_BG_OPACITY = { min: 0, max: 100, default: 50 } as const

export const TITLE_MODES = [
  ['ticker', msg`代码`],
  ['description', msg`描述`],
  ['both', msg`代码加描述`],
] as const
export type TitleMode = (typeof TITLE_MODES)[number][0]

export const statusLineFields: FieldSpec[] = [
  {
    key: 'legendLogo',
    label: msg`交易所 logo`,
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: msg({
      message: '品种后面的交易所图标（点它换品种）',
      context: 'tooltip',
    }),
  },
  {
    key: 'legendTitle',
    label: msg`标题`,
    tab: 'statusLine',
    type: 'enum',
    default: 'ticker',
    options: TITLE_MODES,
    tip: msg({
      message:
        '代码：BTCUSDT.P；描述：BTC / USDT 永续（交易对加品种类型，品种目录里没有更长的名字）；代码加描述：两个都写',
      context: 'tooltip',
    }),
  },
  {
    key: 'legendMarketStatus',
    label: msg`开市状态`,
    tab: 'statusLine',
    type: 'bool',
    default: false,
    tip: msg({
      message:
        '周期后面写市场状态：开盘、集合竞价、午休、盘后、休市，按品种所在交易所的交易时段与休市日历算（7×24 的加密货币一直开盘）。只在数据源连着时写；断开、没连上、回放里，和交易所还没有时段规则的品种都不写',
      context: 'tooltip',
    }),
  },
  { key: 'legendOhlc', label: msg`开高低收`, tab: 'statusLine', type: 'bool', default: true },
  {
    key: 'legendBarChange',
    label: msg`柱的涨跌`,
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: msg({ message: '这一根的收盘比上一根的收盘涨了或跌了多少', context: 'tooltip' }),
  },
  {
    key: 'legendDayChange',
    label: msg`最后一天变化值`,
    tab: 'statusLine',
    type: 'bool',
    default: false,
    tip: msg({
      message:
        '这一根的收盘比昨天最后一根的收盘涨了或跌了多少。昨天按 UTC 0 点切，交易所日历之后再改；3 日以上的周期没有昨天，写「—」',
      context: 'tooltip',
    }),
  },
  {
    key: 'legendVolume',
    label: msg`成交量`,
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: msg({ message: '只管图例里的量，图上的成交量柱在「样式」页', context: 'tooltip' }),
  },
  {
    key: 'legendTradeButtons',
    label: msg`买 / 卖按钮`,
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: msg({
      message: '图上直接显示买入和卖出按钮（回放交易时图例下面的那一条）。只管显示，下单仍走下单网关与交易锁',
      context: 'tooltip',
    }),
  },
  { key: 'legendIndicatorTitle', label: msg`指标名`, tab: 'statusLine', type: 'bool', default: true },
  {
    key: 'legendIndicatorArgs',
    label: msg`指标参数`,
    tab: 'statusLine',
    type: 'bool',
    default: true,
    tip: msg({ message: 'RSI 14 收盘里的 14 和收盘', context: 'tooltip' }),
  },
  { key: 'legendIndicatorValues', label: msg`指标值`, tab: 'statusLine', type: 'bool', default: true },
  {
    key: 'legendIndicatorBg',
    label: msg`指标背景`,
    tab: 'statusLine',
    type: 'bool',
    default: false,
    tip: msg({ message: '指标图例行底下垫一层半透明的图表底色，压在 K 线上也读得清', context: 'tooltip' }),
  },
  {
    key: 'legendIndicatorBgOpacity',
    label: msg`指标背景不透明度`,
    tab: 'statusLine',
    type: 'number',
    default: INDICATOR_BG_OPACITY.default,
    min: INDICATOR_BG_OPACITY.min,
    max: INDICATOR_BG_OPACITY.max,
    step: 5,
    unit: '%',
    tip: msg({ message: '上面的「指标背景」开着才看得到；0 是全透明，100 是图表底色', context: 'tooltip' }),
  },
]

/** 图例每一项显示不显示（没设过的都显示，最后一天变化值、开市状态、指标背景除外）。indicatorBg：背景的不透明度（0–1），关着是 null。 */
export type LegendItems = {
  logo: boolean
  title: TitleMode
  marketStatus: boolean
  ohlc: boolean
  barChange: boolean
  dayChange: boolean
  volume: boolean
  tradeButtons: boolean
  indicatorTitle: boolean
  indicatorArgs: boolean
  indicatorValues: boolean
  indicatorBg: number | null
}

export function legendItems(settings: Record<string, unknown>): LegendItems {
  return {
    logo: settings.legendLogo !== false,
    title: TITLE_MODES.find(([id]) => id === settings.legendTitle)?.[0] ?? 'ticker',
    marketStatus: settings.legendMarketStatus === true,
    ohlc: settings.legendOhlc !== false,
    barChange: settings.legendBarChange !== false,
    dayChange: settings.legendDayChange === true,
    volume: settings.legendVolume !== false,
    tradeButtons: settings.legendTradeButtons !== false,
    indicatorTitle: settings.legendIndicatorTitle !== false,
    indicatorArgs: settings.legendIndicatorArgs !== false,
    indicatorValues: settings.legendIndicatorValues !== false,
    indicatorBg:
      settings.legendIndicatorBg === true
        ? clamped(
            settings.legendIndicatorBgOpacity,
            INDICATOR_BG_OPACITY.default,
            INDICATOR_BG_OPACITY.min,
            INDICATOR_BG_OPACITY.max,
          ) / 100
        : null,
  }
}

/** 品种的描述：交易对加品种类型（「BTC / USDT 永续」）；品种目录还没到时没有。 */
export const instrumentDescription = (instrument: Pick<Instrument, 'base' | 'quote' | 'product'> | null) =>
  instrument ? `${instrument.base} / ${instrument.quote} ${translateText(productName(instrument.product))}` : null

/** 图例品种行的标题：按模式写代码、描述或两者；要描述而没有描述时退回代码。 */
export function legendTitle(
  mode: TitleMode,
  code: string,
  instrument: (Pick<Instrument, 'base' | 'quote' | 'product'> & Partial<Pick<Instrument, 'venue' | 'name'>>) | null,
): string {
  // A 股：「广东鸿图 002101」（名字在前，窄了先截代码尾；全名在悬停提示里）。描述档只写名字。
  const name = cnName(instrument)
  if (name) return mode === 'description' ? name : `${name} ${code}`
  const description = instrumentDescription(instrument)
  if (mode === 'ticker' || description === null) return code
  return mode === 'description' ? description : `${code} · ${description}`
}

/** 指标图例行的底：图表底色（设置 › 画布的背景，留空用主题底色）压 opacity（0–1）的透明度；背景关着是 undefined。 */
export const indicatorBackground = (settings: Record<string, unknown>, opacity: number | null): string | undefined => {
  if (opacity === null) return undefined
  const { background } = followPalette(settings)
  const base = typeof background === 'string' && background ? background : 'var(--kc-surface)'
  return `color-mix(in srgb, ${base} ${Math.round(opacity * 100)}%, transparent)`
}
