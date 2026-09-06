// TradingView 官方 widget 目录（CERE-357 first wave）。
//
// 验证方式说明（写清楚是怎么核实的，而不是凭记忆编造 tag/attribute）：
// - Web Component vs iframe 的 "type" 标签、custom-links（symbol-url / tv-link-open）、
//   主题 token（--tv-widget-positive-color 等）：来自官方 widget-docs 页面正文抓取
//   （https://www.tradingview.com/widget-docs/widgets/ 及 widget-formats / tutorials 子页）。
// - 每个 iframe widget 的 JSON 字段名：不是从渲染页面正文抓的（config 生成器是客户端 JS，
//   静态抓取拿不到），而是直接下载官方自己的 widget 配置向导 bundle
//   `https://www.tradingview.com/widget-docs/widget-wizard-wc/widget-configs/<slug>.js`
//   （gzip，需要 --compressed）并在其中检索确实出现的字段名逐一核对，属于一手证据。
// - iframe 加载脚本真实存在性：直接请求 `https://s3.tradingview.com/external-embedding/
//   embed-widget-<slug>.js` 拿 200/403 判断——403 对已用官方页面代码块验证过的 Ticker Tape
//   （web component 专属，走 tradingview-widget.com 域）同样出现，证明这只是该 CDN 对非
//   浏览器 UA 的防盗链拦截，不能反推 slug 错误；s3.tradingview.com 域下经典 iframe slug
//   全部拿到 200：symbol-info / financials / timeline / events / market-overview /
//   stock-heatmap / crypto-coins-heatmap（注意 financials/timeline/events/
//   crypto-coins-heatmap 是历史稳定命名，不等于当前文档 URL 最后一段）。
// - Company Profile 与 Ticker Tag：配置向导 bundle 里完全不出现 "embed-widget-" 前缀，
//   与文档页 "type: Web Component" 的标注一致——判定这两个 widget 没有 iframe 兜底，
//   只能用 Web Component 形态；custom element 标签名遵循官方教程明文的
//   `<tv-[widget-name]>` 命名规则（tv-ticker-tag 已被 custom-links 教程原文举例验证，
//   tv-mini-chart 已被 widget-formats 教程原文举例验证；tv-company-profile 按同一条
//   明文规则推得，未见反例）。
// - Mini Chart 的 web component 属性只采用官方页面代码块里逐字出现过的 symbol / theme /
//   symbol-url；配置向导 bundle 里还出现了 dateRange / trendLineColor / underLineColor /
//   isTransparent / autosize，但那是它经典 iframe 版本的 JSON key，不能确认 Web Component
//   属性名的 kebab-case 拼法，因此本片不实现，记为已知缺口（receipt 会写明）。
//
// 置信度标注（CONFIDENCE）供 receipt 引用，不是运行时逻辑：
//   verified = 逐字节从官方资源里检索到该字段名；pattern = 按官方教程明文的命名规则推出、
//   未见反例，但没有逐字节命中该具体 widget。

import type { TvWidgetFormat } from './types'

export type TvColorThemeParam = 'light' | 'dark'

// ---------- iframe 形态（脚本自注入 iframe，见 widget-formats 教程） ----------

const IFRAME_SCRIPT_BASE = 'https://s3.tradingview.com/external-embedding/embed-widget-'

export type TvIframeWidgetId =
  | 'symbol-info'
  | 'fundamental-data'
  | 'top-stories'
  | 'economic-calendar'
  | 'market-overview'
  | 'stock-heatmap'
  | 'crypto-heatmap'
  | 'mini-chart'

const IFRAME_SLUG: Record<TvIframeWidgetId, string> = {
  'symbol-info': 'symbol-info',
  'fundamental-data': 'financials',
  'top-stories': 'timeline',
  'economic-calendar': 'events',
  'market-overview': 'market-overview',
  'stock-heatmap': 'stock-heatmap',
  'crypto-heatmap': 'crypto-coins-heatmap',
  // Mini Chart 的官方 Web Component 形态（tv-mini-chart，走 tradingview-widget.com/w/en/）
  // 在浏览器 QA 里被该 CDN 用 403（浏览器侧报 CORS）挡掉——见 receipt "已知缺口"，
  // 因此改用它的经典 iframe 版本；经典脚本名不是 "mini-chart" 而是历史命名
  // "mini-symbol-overview"（s3.tradingview.com 上实测 200，其余猜测名 403）。
  'mini-chart': 'mini-symbol-overview',
}

export function iframeScriptSrc(id: TvIframeWidgetId): string {
  return `${IFRAME_SCRIPT_BASE}${IFRAME_SLUG[id]}.js`
}

export const IFRAME_WIDGET_DOCS_URL: Record<TvIframeWidgetId, string> = {
  'symbol-info': 'https://www.tradingview.com/widget-docs/widgets/symbol-details/symbol-info/',
  'fundamental-data': 'https://www.tradingview.com/widget-docs/widgets/symbol-details/fundamental-data/',
  'top-stories': 'https://www.tradingview.com/widget-docs/widgets/news/top-stories/',
  'economic-calendar': 'https://www.tradingview.com/widget-docs/widgets/calendars/economic-calendar/',
  'market-overview': 'https://www.tradingview.com/widget-docs/widgets/watchlists/market-overview/',
  'stock-heatmap': 'https://www.tradingview.com/widget-docs/widgets/heatmaps/stock-heatmap/',
  'crypto-heatmap': 'https://www.tradingview.com/widget-docs/widgets/heatmaps/crypto-heatmap/',
  'mini-chart': 'https://www.tradingview.com/widget-docs/widgets/charts/mini-chart/',
}

// CONFIRMED（verified）：{symbol,width,height,locale,colorTheme,isTransparent,largeChartUrl}
export function buildSymbolInfoConfig(params: {
  symbol: string
  colorTheme: TvColorThemeParam
  locale?: string
}): Record<string, unknown> {
  return {
    symbol: params.symbol,
    width: '100%',
    height: 170,
    locale: params.locale ?? 'zh_CN',
    colorTheme: params.colorTheme,
    isTransparent: false,
  }
}

// CONFIRMED（verified）：{symbol,width,height,locale,colorTheme,displayMode,isTransparent,largeChartUrl}
export function buildFundamentalDataConfig(params: {
  symbol: string
  colorTheme: TvColorThemeParam
  locale?: string
}): Record<string, unknown> {
  return {
    symbol: params.symbol,
    width: '100%',
    height: 550,
    locale: params.locale ?? 'zh_CN',
    colorTheme: params.colorTheme,
    displayMode: 'regular',
    isTransparent: false,
  }
}

// CONFIRMED（verified）：{symbol,market,feedMode,displayMode,colorTheme,isTransparent,locale,width,height}
export function buildTopStoriesConfig(params: {
  symbol: string
  colorTheme: TvColorThemeParam
  feedMode?: 'symbol' | 'market' | 'all_symbols'
  market?: string
  locale?: string
}): Record<string, unknown> {
  const feedMode = params.feedMode ?? 'symbol'
  return {
    feedMode,
    symbol: params.symbol,
    market: params.market ?? 'stock',
    isTransparent: false,
    displayMode: 'regular',
    width: '100%',
    height: 550,
    colorTheme: params.colorTheme,
    locale: params.locale ?? 'zh_CN',
  }
}

// CONFIRMED（verified）：{colorTheme,isTransparent,locale,countryFilter,importanceFilter,width,height}
export function buildEconomicCalendarConfig(params: {
  colorTheme: TvColorThemeParam
  importanceFilter?: string
  countryFilter?: string
  locale?: string
}): Record<string, unknown> {
  return {
    colorTheme: params.colorTheme,
    isTransparent: false,
    width: '100%',
    height: 600,
    locale: params.locale ?? 'zh_CN',
    importanceFilter: params.importanceFilter ?? '-1,0,1',
    countryFilter: params.countryFilter ?? '',
  }
}

export type MarketOverviewTab = {
  title: string
  symbols: { s: string; d?: string }[]
}

// CONFIRMED（verified）：{tabs,colorTheme,dateRange,largeChartUrl,isTransparent,showSymbolLogo,showChart,width,height,locale}
export function buildMarketOverviewConfig(params: {
  colorTheme: TvColorThemeParam
  tabs: MarketOverviewTab[]
  locale?: string
}): Record<string, unknown> {
  return {
    colorTheme: params.colorTheme,
    dateRange: '12M',
    showChart: true,
    locale: params.locale ?? 'zh_CN',
    width: '100%',
    height: 550,
    isTransparent: false,
    showSymbolLogo: true,
    tabs: params.tabs,
  }
}

// CONFIRMED（verified）：{dataSource,blockSize,blockColor,grouping,symbolUrl,colorTheme,
//   hasTopBar,isDataSetEnabled,isZoomEnabled,hasSymbolTooltip,isMonoSize}
export function buildStockHeatmapConfig(params: {
  colorTheme: TvColorThemeParam
  dataSource?: string
  locale?: string
}): Record<string, unknown> {
  return {
    exchanges: [],
    dataSource: params.dataSource ?? 'SPX500',
    grouping: 'sector',
    blockSize: 'market_cap_basic',
    blockColor: 'change',
    locale: params.locale ?? 'zh_CN',
    symbolUrl: '',
    colorTheme: params.colorTheme,
    hasTopBar: false,
    isDataSetEnabled: false,
    isZoomEnabled: true,
    hasSymbolTooltip: true,
    isMonoSize: false,
    width: '100%',
    height: '100%',
  }
}

// CONFIRMED（verified）：{dataSource,blockSize,blockColor,locale,colorTheme,hasTopBar,
//   isDataSetEnabled,isZoomEnabled,hasSymbolTooltip}（比 stock-heatmap 少 grouping/exchanges/symbolUrl/isMonoSize）
export function buildCryptoHeatmapConfig(params: {
  colorTheme: TvColorThemeParam
  locale?: string
}): Record<string, unknown> {
  return {
    dataSource: 'Crypto',
    blockSize: 'market_cap_calc',
    blockColor: 'change',
    locale: params.locale ?? 'zh_CN',
    colorTheme: params.colorTheme,
    hasTopBar: false,
    isDataSetEnabled: false,
    isZoomEnabled: true,
    hasSymbolTooltip: true,
    width: '100%',
    height: '100%',
  }
}

// CONFIRMED（verified，官方配置向导 bundle 逐字出现 symbol/width/height/locale/dateRange/
//   trendLineColor/underLineColor/isTransparent/autosize——这是它经典 iframe 版本的 JSON key；
//   见 widget-catalog 顶部说明：tv-mini-chart Web Component 在浏览器 QA 里被
//   tradingview-widget.com 的 CDN 用 403（浏览器侧报 CORS）挡掉，因此改走这条经过实测可用
//   的 iframe 路径，脚本名是历史命名 "mini-symbol-overview"，不是 "mini-chart"）。
export function buildMiniChartConfig(params: {
  symbol: string
  colorTheme: TvColorThemeParam
  locale?: string
}): Record<string, unknown> {
  return {
    symbol: params.symbol,
    width: '100%',
    height: 220,
    locale: params.locale ?? 'zh_CN',
    dateRange: '12M',
    colorTheme: params.colorTheme,
    isTransparent: false,
    autosize: false,
  }
}

// ---------- Web Component 形态（<tv-xxx> 自定义元素，见 tutorials/web-components/*） ----------

export type TvWebComponentWidgetId = 'company-profile' | 'ticker-tag'

const WC_TAG: Record<TvWebComponentWidgetId, string> = {
  'company-profile': 'tv-company-profile',
  'ticker-tag': 'tv-ticker-tag',
}

// CONFIRMED（verified，widget-formats/custom-links 教程原文示例逐字出现 tv-mini-chart、tv-ticker-tag）；
// tv-company-profile 为 pattern（按教程明文的 <tv-[widget-name]> 命名规则推出，未见反例）。
// 已知缺口：这两个 widget 在浏览器 QA 里实测被 tradingview-widget.com 的 CDN 挡掉
// （script 请求收到 403，浏览器侧表现为 CORS 报错），且它们的配置向导 bundle 里完全没有
// "embed-widget-" 引用——没有 iframe 兜底可切，只能保留 Web Component 路径 + 明确的
// 失败/重试状态，见 receipt「已知缺口」。
const WC_SCRIPT_SRC: Record<TvWebComponentWidgetId, string> = {
  'company-profile': 'https://www.tradingview-widget.com/w/en/tv-company-profile.js',
  'ticker-tag': 'https://www.tradingview-widget.com/w/en/tv-ticker-tag.js',
}

export const WEB_COMPONENT_WIDGET_DOCS_URL: Record<TvWebComponentWidgetId, string> = {
  'company-profile': 'https://www.tradingview.com/widget-docs/widgets/symbol-details/company-profile/',
  'ticker-tag': 'https://www.tradingview.com/widget-docs/widgets/tickers/ticker-tag/',
}

export function webComponentTagName(id: TvWebComponentWidgetId): string {
  return WC_TAG[id]
}

export function webComponentScriptSrc(id: TvWebComponentWidgetId): string {
  return WC_SCRIPT_SRC[id]
}

/** company-profile: 官方 wizard bundle 逐字出现 symbol/theme/width/height（无 iframe 版本对照）。 */
export function buildCompanyProfileAttrs(params: {
  symbol: string
  theme: TvColorThemeParam
}): Record<string, string> {
  return { symbol: params.symbol, theme: params.theme }
}

/** ticker-tag: 官方 wizard bundle 逐字出现 symbol/theme/direction；symbol-url 见 custom-links 教程。 */
export function buildTickerTagAttrs(params: {
  symbol: string
  theme: TvColorThemeParam
  symbolUrl?: string
}): Record<string, string> {
  const attrs: Record<string, string> = { symbol: params.symbol, theme: params.theme }
  if (params.symbolUrl) attrs['symbol-url'] = params.symbolUrl
  return attrs
}

export type TvWidgetCatalogEntry = {
  format: TvWidgetFormat
  docsUrl: string
}

export const TV_WIDGET_CATALOG: Record<TvIframeWidgetId | TvWebComponentWidgetId, TvWidgetCatalogEntry> = {
  'symbol-info': { format: 'iframe', docsUrl: IFRAME_WIDGET_DOCS_URL['symbol-info'] },
  'fundamental-data': { format: 'iframe', docsUrl: IFRAME_WIDGET_DOCS_URL['fundamental-data'] },
  'top-stories': { format: 'iframe', docsUrl: IFRAME_WIDGET_DOCS_URL['top-stories'] },
  'economic-calendar': { format: 'iframe', docsUrl: IFRAME_WIDGET_DOCS_URL['economic-calendar'] },
  'market-overview': { format: 'iframe', docsUrl: IFRAME_WIDGET_DOCS_URL['market-overview'] },
  'stock-heatmap': { format: 'iframe', docsUrl: IFRAME_WIDGET_DOCS_URL['stock-heatmap'] },
  'crypto-heatmap': { format: 'iframe', docsUrl: IFRAME_WIDGET_DOCS_URL['crypto-heatmap'] },
  'mini-chart': { format: 'iframe', docsUrl: IFRAME_WIDGET_DOCS_URL['mini-chart'] },
  'company-profile': { format: 'web-component', docsUrl: WEB_COMPONENT_WIDGET_DOCS_URL['company-profile'] },
  'ticker-tag': { format: 'web-component', docsUrl: WEB_COMPONENT_WIDGET_DOCS_URL['ticker-tag'] },
}
