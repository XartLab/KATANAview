// SPDX-License-Identifier: AGPL-3.0-only
// Alpaca 的地址、路径、限频与出处（美股 L1 行情，#1995）。只读行情与品种目录、日历：代码里没有下单的路径，下单（Alpaca 交易接口）另议。
//
// 出处（2026-11-15 读自 docs.alpaca.markets 的 .md 版页面；clock 与 calendar 页读到的是接口定义，没有页面正文）：
// - 市场数据总览（docs/about-market-data-api）：套餐 Basic（免费）只有 IEX，Algo Trader Plus（99 美元 / 月）才有全部美国交易所（SIP）；
//   历史回溯都到 2016 年；历史接口限频 Basic 每分钟 200 次、Algo Trader Plus 每分钟 10000 次；WebSocket 股票符号数 Basic 30 个、Algo Trader Plus 不限；
//   鉴权头 APCA-API-KEY-ID 与 APCA-API-SECRET-KEY；行情基址 https://data.alpaca.markets。
// - 实时股票行情（docs/real-time-stock-pricing-data、docs/streaming-market-data）：wss://stream.data.alpaca.markets/v2/{iex|sip|delayed_sip}，
//   连上先收 [{"T":"success","msg":"connected"}]，10 秒内发 {"action":"auth","key":…,"secret":…}，成功回 {"T":"success","msg":"authenticated"}；
//   订阅 {"action":"subscribe","trades":[…],"quotes":[…],"bars":[…],"dailyBars":[…]}，回当前全部订阅；多数订阅同一个端点只许一条连接，
//   第二条回 406；错误码 402 鉴权失败、404 鉴权超时、405 符号数超限、406 连接数超限、407 慢客户端、409 套餐没有这个数据源；
//   消息是 JSON 数组，一个数组里可以有好几条；时间戳 RFC-3339，成交与报价到纳秒。
// - 历史（reference/stockbars、stocklatestquotesingle-1、stocklatesttradesingle-1、market-data-faq）：GET /v2/stocks/bars（timeframe、start、end、limit 1 到 10000、
//   adjustment raw / split / dividend / spin-off / all、feed sip（默认）/ iex / otc / boats、sort asc / desc、page_token），不给 start 时默认当天开头；
//   响应 {bars: {符号: [{t,o,h,l,c,v,n,vw}]}, next_page_token}；latest 接口 /v2/stocks/{符号}/quotes/latest、/trades/latest；
//   没有订阅时 SIP 历史的 end 要在 15 分钟以前，latest 接口要订阅才能用 SIP，不给 feed 时默认的是账户能用的最好的那个（没订阅就是 iex）。
//   报价的量：REST 文档写「股数（2025-11-03 以前是整手）」；流文档只写 round lots，这一条待核对。
// - 品种与日历（交易接口，paper-api.alpaca.markets 模拟、api.alpaca.markets 实盘，同一对密钥头）：GET /v2/assets（class、exchange、symbol、status、tradable、name）、
//   GET /v2/clock（timestamp、is_open、next_open、next_close）、GET /v2/calendar（date、open、close、session_open、session_close，open / close 是 HH:MM，session_* 是 HHMM）。
//   clock 与 calendar 页的字段说明读到的是接口定义的 JSON，没有读到「只收哪些参数」的正文，start、end 参数名待核对。

export type AlpacaEndpoints = {
  /** 行情 REST 基址。 */
  data: string
  /** 交易接口基址：模拟盘（密钥是 paper 的）与实盘。assets、clock、calendar 在这里。 */
  paper: string
  live: string
  /** 行情 WebSocket 基址；完整地址是 `${stream}/v2/${feed}`。 */
  stream: string
}

export const ALPACA_ENDPOINTS: AlpacaEndpoints = {
  data: 'https://data.alpaca.markets',
  paper: 'https://paper-api.alpaca.markets',
  live: 'https://api.alpaca.markets',
  stream: 'wss://stream.data.alpaca.markets',
}

/** iex 是不要订阅的唯一数据源（覆盖大约 2.5% 的成交量）；sip 是全部美国交易所，要 Algo Trader Plus。 */
export type AlpacaFeed = 'iex' | 'sip'

/** 历史接口每分钟 200 次（Basic，上面的出处）；只用 80%，余量留给同一个账号上别的程序。 */
export const REQUESTS_PER_MINUTE = 200
export const REQUEST_HEADROOM = 0.8

/** 一次 bars 请求的条数上限（文档：1 到 10000）。 */
export const BARS_PAGE_MAX = 10_000
/** 一次 getBars 最多翻多少根：防止「不限条数」的请求把限频耗光。 */
export const MAX_BARS_PER_CALL = 20_000

/** 历史回溯到 2016 年（出处同上）：取 2016-01-04，那一年第一个交易日。 */
export const FIRST_TIME = Date.UTC(2016, 0, 4)

/** 周期 id（市场包 frames.ts 的写法）→ Alpaca 的 timeframe。Alpaca 的分钟 1 到 59、小时 1 到 23、日只有 1、周只有 1、月 1 2 3 4 6 12。 */
const TIMEFRAMES: Readonly<Record<string, string>> = {
  M1: '1Min',
  M2: '2Min',
  M3: '3Min',
  M5: '5Min',
  M10: '10Min',
  M15: '15Min',
  M30: '30Min',
  H1: '1Hour',
  H2: '2Hour',
  H4: '4Hour',
  D: '1Day',
  W: '1Week',
  MN: '1Month',
}

/** Alpaca 原生给的周期（别的周期由 withResample 从这些合出来）。 */
export const nativeIntervals = (): readonly string[] => Object.keys(TIMEFRAMES)
export const alpacaTimeframe = (frame: string): string | null => TIMEFRAMES[frame] ?? null
