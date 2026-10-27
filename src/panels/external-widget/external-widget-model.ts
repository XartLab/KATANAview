// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { MarketScope } from '../catalog'

// 外部小组件（#727，决策记录 0040）：TradingView 的官方小组件，只做参考。这里是纯函数：选哪个小组件、加载哪个脚本、给它什么配置。
//
// 出处（2026-10-26 读）：
// - 嵌入方式照 TradingView 的 iframe 格式（tradingview.com/widget-docs/widget-formats/）：一个
//   `<script src="https://s3.tradingview.com/external-embedding/embed-widget-<名>.js">` 里写 JSON 配置，脚本把自己换成 iframe。
//   脚本运行时从 TradingView 加载，不进仓库（AGENTS.md：不提交 TradingView 受许可限制的 vendor bundle）。
// - 品种信息、公司简介、基本面、技术分析、头条新闻的参数照 widget-docs 的教程
//   tutorials/iframe/build-page/widget-integration/ 的完整代码（symbol、width、height、locale、colorTheme、isTransparent、
//   displayMode、largeChartUrl、interval、showIntervalTabs、feedMode）。
// - 热力图、外汇、筛选器、经济日历的文档页（widgets/heatmaps/heatmap 等）现在只给 Web Component 格式的配置向导，没写 iframe 格式的参数；
//   这几种的参数名与默认值读自 TradingView 自己的加载脚本：每个 embed-widget-*.js 里的 propertiesToWorkWith（它认的参数名单）
//   与内置的默认配置表（同一张表在每个脚本里都有）。
// - 值里文档与脚本都没写明的，标「待核对」。

/** 面板头常驻的一行来源（决策记录 0040：常驻标来源）。 */
export const sourceText = () => t`TradingView 数据 · 只做参考`

/** 加载脚本的地址前缀。脚本建的 iframe 指向 https://www.tradingview-widget.com/embed-widget/<id>/（加载脚本的 _iframeSrcBase）。 */
export const SCRIPT_BASE = 'https://s3.tradingview.com/external-embedding/embed-widget-'

export const WIDGET_IDS = [
  'stockHeatmap',
  'cryptoHeatmap',
  'etfHeatmap',
  'forexCrossRates',
  'forexHeatmap',
  'screener',
  'cryptoScreener',
  'economicCalendar',
  'topStories',
  'symbolInfo',
  'companyProfile',
  'fundamentals',
  'technicalAnalysis',
] as const
export type WidgetId = (typeof WIDGET_IDS)[number]

export const DEFAULT_WIDGET: WidgetId = 'stockHeatmap'
/** 品种类小组件不给代码时用的：TradingView 默认配置表里的 symbol。 */
export const DEFAULT_TV_SYMBOL = 'NASDAQ:AAPL'

export const isWidgetId = (value: unknown): value is WidgetId =>
  typeof value === 'string' && (WIDGET_IDS as readonly string[]).includes(value)

/** 名字照 TradingView 小组件页的叫法（#727 的清单）。 */
export function widgetName(id: WidgetId): string {
  switch (id) {
    case 'stockHeatmap':
      return t`股票热力图`
    case 'cryptoHeatmap':
      return t`加密热力图`
    case 'etfHeatmap':
      return t`ETF 热力图`
    case 'forexCrossRates':
      return t`外汇交叉汇率`
    case 'forexHeatmap':
      return t`外汇热力图`
    case 'screener':
      return t`筛选器`
    case 'cryptoScreener':
      return t`加密市场筛选器`
    case 'economicCalendar':
      return t`经济日历`
    case 'topStories':
      return t`头条新闻`
    case 'symbolInfo':
      return t`品种信息`
    case 'companyProfile':
      return t`公司简介`
    case 'fundamentals':
      return t`基本面`
    case 'technicalAnalysis':
      return t`技术分析`
  }
}

/** 每个小组件用哪个加载脚本（embed-widget-<名>.js 的「名」）。加密市场筛选器跟筛选器是同一个脚本，靠 screener_type 分。 */
const SCRIPT: Record<WidgetId, string> = {
  stockHeatmap: 'stock-heatmap',
  cryptoHeatmap: 'crypto-coins-heatmap',
  etfHeatmap: 'etf-heatmap',
  forexCrossRates: 'forex-cross-rates',
  forexHeatmap: 'forex-heat-map',
  screener: 'screener',
  cryptoScreener: 'screener',
  economicCalendar: 'events',
  // 头条新闻（Top Stories）的 iframe 版脚本仍叫 timeline（widget-integration 教程的 Legacy Top Stories）。
  topStories: 'timeline',
  symbolInfo: 'symbol-info',
  companyProfile: 'symbol-profile',
  fundamentals: 'financials',
  technicalAnalysis: 'technical-analysis',
}

export const scriptUrl = (id: WidgetId): string => `${SCRIPT_BASE}${SCRIPT[id]}.js`

/** 要不要一个 TradingView 代码（交易所:代码）。 */
export const needsSymbol = (id: WidgetId): boolean =>
  id === 'symbolInfo' || id === 'companyProfile' || id === 'fundamentals' || id === 'technicalAnalysis'

/**
 * 工作区的市场 → 筛选器的 market。forex、crypto 读自加载脚本（embed-widget-screener.js 按这两个值分 utm 名）；
 * america、china 是 TradingView 筛选器市场的常见写法，待核对。
 */
export function screenerMarket(market: MarketScope): string {
  switch (market) {
    case 'cn':
      return 'china'
    case 'crypto':
      return 'crypto'
    case 'forex':
      return 'forex'
    default:
      return 'america'
  }
}

/** 颜色：只有能对上 TradingView 参数的才给（外汇两种有 backgroundColor；其余用 isTransparent 透出面板底色）。 */
export type WidgetPalette = { background: string }

export type WidgetInput = {
  widget: WidgetId
  /** TradingView 代码，例 NASDAQ:AAPL；只有品种类的小组件用。 */
  symbol: string
  /** 工作区的市场：筛选器按它选市场。 */
  market: MarketScope
  palette: WidgetPalette
}

export type WidgetConfig = Record<string, string | number | boolean | readonly string[]>

/** 所有小组件都给的：语言、深色主题。locale 的写法 zh_CN 照文档页的 widget-locales 清单。 */
const COMMON = { locale: 'zh_CN', colorTheme: 'dark' } as const
/** 填满格子：文档的完整代码里 width / height 写 "100%"，容器定高。 */
const FILL = { width: '100%', height: '100%' } as const
/** 热力图三种：默认值照加载脚本的默认配置表；autosize 跟着容器大小走。 */
const HEATMAP = {
  autosize: true,
  hasTopBar: false,
  isDataSetEnabled: false,
  isZoomEnabled: true,
  hasSymbolTooltip: true,
  isMonoSize: false,
  symbolUrl: '',
} as const
/** 外汇两种的货币：加载脚本默认配置表里 forex-heat-map 的那组（含人民币）。 */
const CURRENCIES = ['EUR', 'USD', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD', 'CNY'] as const

const tvSymbol = (symbol: string) => symbol.trim() || DEFAULT_TV_SYMBOL

/** 小组件的 JSON 配置（写进 script 标签里的那一份）。 */
export function widgetConfig({ widget, symbol, market, palette }: WidgetInput): WidgetConfig {
  const background: WidgetConfig = palette.background ? { backgroundColor: palette.background } : {}
  switch (widget) {
    case 'stockHeatmap':
      return {
        ...COMMON,
        ...FILL,
        ...HEATMAP,
        dataSource: 'SPX500',
        exchanges: [],
        grouping: 'sector',
        blockSize: 'market_cap_basic',
        blockColor: 'change',
      }
    case 'cryptoHeatmap':
      return {
        ...COMMON,
        ...FILL,
        ...HEATMAP,
        dataSource: 'Crypto',
        blockSize: 'market_cap_calc',
        blockColor: '24h_close_change|5',
      }
    case 'etfHeatmap':
      return {
        ...COMMON,
        ...FILL,
        ...HEATMAP,
        dataSource: 'AllUSEtf',
        grouping: 'asset_class',
        blockSize: 'volume',
        blockColor: 'change',
      }
    case 'forexCrossRates':
      // forex-cross-rates 不认 isTransparent，底色用 backgroundColor。
      return { ...COMMON, ...FILL, currencies: CURRENCIES, ...background }
    case 'forexHeatmap':
      return { ...COMMON, ...FILL, currencies: CURRENCIES, isTransparent: false, ...background }
    case 'screener':
      return {
        ...COMMON,
        ...FILL,
        defaultColumn: 'overview',
        defaultScreen: 'general',
        market: screenerMarket(market),
        showToolbar: true,
        isTransparent: true,
      }
    case 'cryptoScreener':
      return {
        ...COMMON,
        ...FILL,
        defaultColumn: 'overview',
        screener_type: 'crypto_mkt',
        market: 'crypto',
        displayCurrency: 'USD',
        isTransparent: true,
      }
    case 'economicCalendar':
      return { ...COMMON, ...FILL, isTransparent: true }
    case 'topStories':
      return { ...COMMON, ...FILL, feedMode: 'all_symbols', displayMode: 'regular', isTransparent: true }
    case 'symbolInfo':
      // 品种信息按内容定高（加载脚本不给 height 时自己算），只给宽度。
      return { ...COMMON, symbol: tvSymbol(symbol), width: '100%', isTransparent: true }
    case 'companyProfile':
      return { ...COMMON, ...FILL, symbol: tvSymbol(symbol), isTransparent: true }
    case 'fundamentals':
      return {
        ...COMMON,
        ...FILL,
        symbol: tvSymbol(symbol),
        displayMode: 'regular',
        largeChartUrl: '',
        isTransparent: true,
      }
    case 'technicalAnalysis':
      // 周期 15m 照 widget-integration 教程；showIntervalTabs 让用户在小组件里自己换。
      return {
        ...COMMON,
        ...FILL,
        symbol: tvSymbol(symbol),
        interval: '15m',
        showIntervalTabs: true,
        displayMode: 'single',
        isTransparent: true,
      }
  }
}
