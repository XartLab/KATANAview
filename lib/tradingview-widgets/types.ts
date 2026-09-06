// TradingView 官方 widget 集成的共享类型（CERE-357）。
// 来源与验证方式见 widget-catalog.ts 顶部说明；本文件只放跨 widget 复用的形状定义。

/** TradingView widget 只理解 light/dark 两态；本终端 dark/tv 主题都映射到 dark。 */
export type TvColorTheme = 'light' | 'dark'

/** 两种官方支持的嵌入形态：Web Component（推荐，shadow DOM + 共享连接）与 iframe（脚本自注入）。 */
export type TvWidgetFormat = 'web-component' | 'iframe'

/**
 * 面板可见的加载状态机：
 * - idle: 尚未开始加载（懒加载场景，v1 未使用，先占位）
 * - loading: 已插入 script，尚未收到 load/error 事件
 * - embedded: script 触发 load 事件——只代表"外部脚本已下载并执行"，不代表 TradingView
 *   自己的 iframe/自定义元素内部数据已经渲染完成（TradingView 未提供该回调，见 FAQ 调查）。
 * - error: script 触发 error 事件（网络失败、被广告拦截器/CSP 阻断等）。
 */
export type TvWidgetLoadState = 'idle' | 'loading' | 'embedded' | 'error'

/** 品种映射结果；tvSymbol 为空表示明确不支持，调用方不得猜测兜底。 */
export type TvSymbolMapping = {
  tvSymbol: string
  /** true 表示该映射基于假设的交易所/交易对（如加密永续 → 假设现货挂在 Binance），非权威口径。 */
  assumedVenue?: boolean
}
