// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { MarketScope } from '../catalog'
import { DEFAULT_THEME, isTheme, type Theme } from '../../styles/appearance'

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
export const sourceText = () => t`TradingView 数据 · 只做参考，不含持仓和下单`

/** 加载脚本的地址前缀。脚本建的 iframe 指向 https://www.tradingview-widget.com/embed-widget/<id>/（加载脚本的 _iframeSrcBase）。 */
export const SCRIPT_BASE = 'https://s3.tradingview.com/external-embedding/embed-widget-'

export const WIDGET_IDS = [
  'advancedChart',
  'symbolOverview',
  'marketOverview',
  'marketData',
  'hotlists',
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
    case 'advancedChart':
      return t`高级图表`
    case 'symbolOverview':
      return t`品种走势`
    case 'marketOverview':
      return t`市场总览`
    case 'marketData':
      return t`行情表`
    case 'hotlists':
      return t`涨跌榜`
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
  advancedChart: 'advanced-chart',
  symbolOverview: 'symbol-overview',
  marketOverview: 'market-overview',
  // 小组件页叫 Market Data，加载脚本仍叫 market-quotes。
  marketData: 'market-quotes',
  hotlists: 'hotlists',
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
  id === 'advancedChart' ||
  id === 'symbolOverview' ||
  id === 'symbolInfo' ||
  id === 'companyProfile' ||
  id === 'fundamentals' ||
  id === 'technicalAnalysis'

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
  /** 界面语言（Lingui 当前的语言标签，如 zh-CN、en），换成小组件的 locale 见 widgetLocale。 */
  locale: string
  /** 当前主题（根节点的 data-theme），换成小组件的 colorTheme 见 widgetTheme。 */
  theme: string | undefined
}

export type WidgetConfig = Record<
  string,
  string | number | boolean | readonly string[] | readonly (readonly string[])[] | readonly Record<string, unknown>[]
>

/**
 * 小组件的语言跟界面语言（#1298）：中文界面 zh_CN，英文界面 en（写法照 TradingView 文档页的 widget-locales 清单）；
 * 别的语言（用户加的、检查模式的文案 id）TradingView 不一定认，回 en。按主语言判，zh-CN、zh 都算中文，en-US 算英文。
 */
export function widgetLocale(locale: string): 'zh_CN' | 'en' {
  return locale.split('-')[0]?.toLowerCase() === 'zh' ? 'zh_CN' : 'en'
}

/** 每个主题对应小组件的哪种配色。现在两个主题都是暗色；加主题时这里要补一项（类型会提醒），不认识的按默认主题。 */
const WIDGET_THEMES: Record<Theme, 'dark' | 'light'> = { console: 'dark', graphite: 'dark', paper: 'light' }
/** 小组件的配色跟当前主题（#1298）。 */
export const widgetTheme = (theme: string | undefined): 'dark' | 'light' =>
  WIDGET_THEMES[isTheme(theme) ? theme : DEFAULT_THEME]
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

/**
 * 市场总览、行情表看哪些品种：[组名, [代码, 名字]]。自己给名字，因为 TradingView 默认那组的名字有俄文、韩文，不跟界面语言走。
 * 参数名读自 embed-widget-market-overview.js 的 tabs、embed-widget-market-quotes.js 的 symbolsGroups（2026-12-30）。
 */
const marketGroups = (): [string, [string, string][]][] => [
  [
    t`指数`,
    [
      ['SSE:000001', t`上证指数`],
      ['SZSE:399001', t`深证成指`],
      ['INDEX:HSI', t`恒生指数`],
      ['FOREXCOM:SPXUSD', t`标普 500`],
      ['FOREXCOM:NSXUSD', t`纳斯达克 100`],
      ['INDEX:NKY', t`日经 225`],
    ],
  ],
  [
    t`加密货币`,
    [
      ['BINANCE:BTCUSDT', t`比特币`],
      ['BINANCE:ETHUSDT', t`以太坊`],
      ['BINANCE:SOLUSDT', 'SOL'],
      ['BINANCE:BNBUSDT', 'BNB'],
    ],
  ],
  [
    t`外汇与商品`,
    [
      ['FX_IDC:USDCNH', t`美元 / 离岸人民币`],
      ['FX:EURUSD', t`欧元 / 美元`],
      ['OANDA:XAUUSD', t`黄金`],
      ['TVC:USOIL', t`原油`],
    ],
  ],
]

const tvSymbol = (symbol: string) => symbol.trim() || DEFAULT_TV_SYMBOL

/** 小组件的 JSON 配置（写进 script 标签里的那一份）。 */
export function widgetConfig({ widget, symbol, market, palette, locale, theme }: WidgetInput): WidgetConfig {
  const background: WidgetConfig = palette.background ? { backgroundColor: palette.background } : {}
  /** 所有小组件都给的：语言、配色。 */
  const common = { locale: widgetLocale(locale), colorTheme: widgetTheme(theme) }
  switch (widget) {
    case 'advancedChart':
      // TradingView 网页版的整张图：画线工具栏、指标、周期、换品种都在小组件里。它用 theme 不用 colorTheme。
      // 参数名读自 embed-widget-advanced-chart.js 的 propertiesToWorkWith（2026-12-29）；style '1' 是蜡烛。
      return {
        ...FILL,
        ...background,
        locale: common.locale,
        theme: common.colorTheme,
        symbol: tvSymbol(symbol),
        interval: 'D',
        style: '1',
        allow_symbol_change: true,
        hide_side_toolbar: false,
        withdateranges: true,
        save_image: true,
      }
    case 'symbolOverview':
      // symbols 的写法照加载脚本的默认配置表：[["名字", "代码|周期"]]。
      return {
        ...common,
        ...FILL,
        symbols: [[tvSymbol(symbol), `${tvSymbol(symbol)}|1D`]],
        isTransparent: true,
      }
    case 'marketOverview':
      return {
        ...common,
        ...FILL,
        isTransparent: true,
        tabs: marketGroups().map(([title, symbols]) => ({ title, symbols: symbols.map(([s, d]) => ({ s, d })) })),
      }
    case 'marketData':
      return {
        ...common,
        ...FILL,
        isTransparent: true,
        symbolsGroups: marketGroups().map(([name, symbols]) => ({
          name,
          symbols: symbols.map(([symbol, displayName]) => ({ name: symbol, displayName })),
        })),
      }
    case 'hotlists':
      // 看哪个交易所用 TradingView 的内置默认。
      return { ...common, ...FILL, isTransparent: true }
    case 'stockHeatmap':
      return {
        ...common,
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
        ...common,
        ...FILL,
        ...HEATMAP,
        dataSource: 'Crypto',
        blockSize: 'market_cap_calc',
        blockColor: '24h_close_change|5',
      }
    case 'etfHeatmap':
      return {
        ...common,
        ...FILL,
        ...HEATMAP,
        dataSource: 'AllUSEtf',
        grouping: 'asset_class',
        blockSize: 'volume',
        blockColor: 'change',
      }
    case 'forexCrossRates':
      // forex-cross-rates 不认 isTransparent，底色用 backgroundColor。
      return { ...common, ...FILL, currencies: CURRENCIES, ...background }
    case 'forexHeatmap':
      return { ...common, ...FILL, currencies: CURRENCIES, isTransparent: false, ...background }
    case 'screener':
      return {
        ...common,
        ...FILL,
        defaultColumn: 'overview',
        defaultScreen: 'general',
        market: screenerMarket(market),
        showToolbar: true,
        isTransparent: true,
      }
    case 'cryptoScreener':
      return {
        ...common,
        ...FILL,
        defaultColumn: 'overview',
        screener_type: 'crypto_mkt',
        market: 'crypto',
        displayCurrency: 'USD',
        isTransparent: true,
      }
    case 'economicCalendar':
      return { ...common, ...FILL, isTransparent: true }
    case 'topStories':
      return { ...common, ...FILL, feedMode: 'all_symbols', displayMode: 'regular', isTransparent: true }
    case 'symbolInfo':
      // 品种信息按内容定高（加载脚本不给 height 时自己算），只给宽度。
      return { ...common, symbol: tvSymbol(symbol), width: '100%', isTransparent: true }
    case 'companyProfile':
      return { ...common, ...FILL, symbol: tvSymbol(symbol), isTransparent: true }
    case 'fundamentals':
      return {
        ...common,
        ...FILL,
        symbol: tvSymbol(symbol),
        displayMode: 'regular',
        largeChartUrl: '',
        isTransparent: true,
      }
    case 'technicalAnalysis':
      // 周期 15m 照 widget-integration 教程；showIntervalTabs 让用户在小组件里自己换。
      return {
        ...common,
        ...FILL,
        symbol: tvSymbol(symbol),
        interval: '15m',
        showIntervalTabs: true,
        displayMode: 'single',
        isTransparent: true,
      }
  }
}
