// SPDX-License-Identifier: AGPL-3.0-only
// 「假 OKX」的私有账户部分（#405）：REST 验签（OK-ACCESS-KEY / SIGN / TIMESTAMP / PASSPHRASE 和模拟盘请求头）、WebSocket 登录验签、
// 账户 / 持仓 / 委托 / 成交的数据与推送。**全是自己按 OKX 官方格式构造的**（这个沙箱连不上 okx.com）：字段名对照 okx-api@3.2.6 的类型，
// 签名规则对照 okx-api 的 BaseRestClient（REST：base64(HMAC-SHA256(secret, ISO时间 + 方法 + 路径含查询))）和 websocket-client.js
// （WebSocket 登录：base64(HMAC-SHA256(secret, 秒级时间戳 + 'GET' + '/users/self/verify'))），2026-10-20 读；错误码与文案来自记忆，待核对。
// 所以它能证明「我们按这套规则签名、按这套格式读，对了」，证明不了「OKX 真的是这套」，后者要本机用模拟盘密钥实测。
// 只在开发 / 测试入口出现（依赖规则 service-dev-only-via-dev-entry、no-sim-in-product；打包产物另有标记检查）。
//
// 它收 GET；写请求只认下单、撤单、改单、条件单（#407、#1702：POST /trade/order、cancel-order、amend-order、order-algo、amend-algos、cancel-algos），别的写请求回 405 并记下
// （测试用它证明账户只读那条线上没有下单路径）。下单的撮合是假的：市价按 lastPrice，普通限价类新单可单独设买一卖一。挂着的单留着等测试调 fill。

import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { OkxCredentials } from '../exchanges/okx/account/credentials.ts'
import type {
  OkxAccountConfigRaw,
  OkxBalanceDetailRaw,
  OkxFillRaw,
  OkxOrderRaw,
  OkxPositionRaw,
} from '../exchanges/okx/account/types.ts'

/** 假 OKX 认可的那组模拟盘密钥。字符串特意写得好认：测试会在日志、帧、页面存储里搜它们。 */
export const FAKE_CREDENTIALS: OkxCredentials = {
  apiKey: 'FAKEKEY-aaaa-bbbb-cccc-0123456789',
  apiSecret: 'FAKESECRET0123456789ABCDEF01234567',
  passphrase: 'FakePass-Demo-9',
}

const TRADE_WRITES = new Set([
  '/api/v5/trade/order',
  '/api/v5/trade/cancel-order',
  '/api/v5/trade/amend-order',
  '/api/v5/trade/cancel-algos',
  '/api/v5/trade/order-algo',
  '/api/v5/trade/amend-algos',
])

export type PrivateChannel = 'account' | 'balance_and_position' | 'positions' | 'orders' | 'orders-algo'
export const PRIVATE_CHANNELS: readonly string[] = [
  'account',
  'balance_and_position',
  'positions',
  'orders',
  'orders-algo',
]

type PushOptions = { push?: boolean }

export type FakeAccount = {
  /** 假 OKX 现在认可的密钥（可以换，模拟用户在 OKX 网页端重建了密钥）。 */
  credentials: OkxCredentials
  /** 假 OKX 是哪个环境的：demo（默认，只收带模拟盘请求头的）或 live（只收不带的）。请求的环境不对回 50101。 */
  environment: 'demo' | 'live'
  /** 假 OKX 的时钟比本机快多少毫秒（可负）；超过 30 秒请求就过期，回 50102（WebSocket 登录回 60006）。 */
  clockSkewMs: number
  /** false：这台机器的 IP 不在这把密钥的白名单里，回 50110。 */
  ipAllowed: boolean
  /** true：这把密钥没有读账户配置的权限，回 50030（权限不够）。 */
  denyPermission: boolean
  /** 验签结果的计数：REST 通过 / 被拒、WebSocket 登录通过 / 被拒。 */
  counts: { restOk: number; restRejected: number; loginOk: number; loginRejected: number }
  /** 改账户配置（比如把持仓模式改成 long_short_mode）。 */
  setConfig(patch: Partial<OkxAccountConfigRaw>): void
  /** 设一个币种的权益；available 是可用（不给等于权益，给小的那部分就是冻结着）。默认推 account 频道。 */
  setBalance(ccy: string, eq: string, options?: PushOptions & { available?: string }): void
  /** 新增 / 更新持仓；pos 为 0 表示平掉。默认推 positions 频道。 */
  setPosition(position: Partial<OkxPositionRaw> & { posId: string; instId: string }, options?: PushOptions): void
  /** 在假账户里放一张委托（像是用户在网页端或别的程序下的）。默认推 orders 频道。 */
  placeOrder(order: Partial<OkxOrderRaw> & { ordId: string; instId: string }, options?: PushOptions): OkxOrderRaw
  /** 成交（部分或全部）：更新委托、记一笔成交；默认推 orders 频道（带这一笔的成交字段）。 */
  fill(
    ordId: string,
    fill: {
      tradeId: string
      px: string
      sz: string
      /** 设置过对手价且实际留簿的委托后续成交默认 M，其他默认 T。可显式覆盖以测试错标。 */
      execType?: 'T' | 'M'
      /** 推送里的手续费，不给是 -0.1。 */
      pushFee?: string
      /** 成交接口（/trade/fills）里跟推送不一样的字段：错费、缺费这类场景用。 */
      rest?: Partial<OkxFillRaw>
    },
    options?: PushOptions,
  ): OkxFillRaw
  /** 只重推 orders 频道已经发过的那一帧，不再撮合。成交号没推过或不唯一就拒绝。 */
  redeliverFill(tradeId: string): { tradeId: string; ordId: string }
  cancel(ordId: string, options?: PushOptions): void
  /**
   * 放一笔持仓和一张挂单，e2e 与台账接入的测试用（#1459）：BTC-USDT-SWAP 多 3 张（面值 0.01，即 0.03 BTC；均价 60000，持仓号 P-SEED），
   * 同品种一张限价买单 2 张 @59000（委托号 O-SEED，tag 不是我们的）。没有成交记录，所以台账那边要用对账补齐成交才推得出这笔持仓。
   * 默认不推（连上之前放，连上以后读全量读到）。
   */
  seedHolding(options?: PushOptions): void
  /** 假 OKX 的最新价（市价单、未设对手价时的跨价限价单按它成交），默认 60000。 */
  lastPrice: string
  /** 只给这个品种的普通限价类新单设对手价，不模拟深度。清除后照旧按最新价。 */
  setMatchingQuote(instId: string, quote: { bid: number; ask: number } | null): void
  /** 收到过的写请求（路径与请求体），测试拿它证明「锁着时一个请求都没收到」、clOrdId 重放、张数换算。 */
  writes(): readonly { path: string; body: unknown }[]
  /**
   * 接下来一次打到 path 的写请求不回话：process 为真时先处理（单已经下出去了，只是没有回话），为假时没处理（单没送达）；
   * 都是掐断连接，客户端看到没拿到响应。
   */
  dropNextResponse(path: string, options: { process: boolean }): void
  /**
   * 每个写请求处理之前先问一次（可以在里面先让某张单成交）：返回 code 就按交易所拒绝回；返回 hold 是照常处理、等它放行才回话；
   * 不返回照常。null 取消。
   */
  intercept(
    hook: ((path: string, body: unknown) => { code: string; msg: string } | { hold: Promise<void> } | undefined) | null,
  ): void
  /**
   * 随单挂的止盈止损被触发：按触发后市价平掉对应的仓位（成交、推送、持仓都更新）。
   * 同一项里带 tp 与 sl 的（OCO）要用 leg 指明触发的是哪一边，成交价取那一边的触发价；触发后这一项就结束了（对侧跟着没了）。
   * 没带 sz 的随单算法单，数量是父单到现在为止的成交量（假 OKX 按「按成交量挂」建模，真 OKX 待模拟盘核对）。
   * options.fill 为 false：触发出来的单挂着不成交（测试自己用 api.cancel 撤掉就是零成交结束）；
   * options.actualSide 为 false：交易所根本没有 actualSide，推送里不带、GET /trade/order-algo 也不返回；
   * options.ordersFirst 为真：先推触发出来的委托与成交（orders 频道），再推 orders-algo（真 OKX 两条连接的先后没有保证，#2341）；
   * options.algoPush 为 false：只不推 orders-algo（触发出来的委托与成交照推；GET /trade/order-algo 仍返回 actualSide），模拟那条连接的推送丢了；
   * options.push 为 false：什么都不推（模拟断线期间触发，重连后只能从 REST 快照里认）；
   * options.fillPx：成交价不取触发价；options.orderSz：触发出来的委托写的数量不是持仓数量（现货市价买的 sz 是计价币数量）。
   * 返回触发出来的那张委托的交易所委托号。
   */
  triggerAlgo(
    attachAlgoClOrdId: string,
    leg?: 'tp' | 'sl',
    options?: {
      fill?: boolean
      actualSide?: boolean
      ordersFirst?: boolean
      push?: boolean
      algoPush?: boolean
      fillPx?: string
      orderSz?: string
    },
  ): string
  /** GET /trade/order-algo 收到过的查询（按 algoClOrdId 或 algoId），测试拿它断言查了几次（#2341）。 */
  algoQueries(): readonly { algoClOrdId?: string; algoId?: string }[]
  /** 让 GET /trade/order-algo 之后都回错误（51000）；false 恢复。模拟查询失败（#2341）。 */
  failAlgoQueries(fail: boolean): void
  /** 让 GET /trade/order-algo 收到请求后先不回话；返回的函数一调，挂着的请求才回。模拟查询挂住（#2341）。 */
  holdAlgoQueries(): () => void
  /** 假 OKX 里某品种某条腿现在的持仓张数（净持仓带符号，双向持仓每条腿是正数）；没有是 '0'。 */
  positionSize(instId: string, posSide?: 'long' | 'short' | 'net'): string
  /** 随单算法单现在的数量（张）：带 sz 的是那个 sz，没带的是父单已成交量；不存在是 null。 */
  algoSize(attachAlgoClOrdId: string): string | null
  /** 现在单独挂着的算法单（sz 是张数）和普通挂单。 */
  resting(): {
    algos: {
      algoClOrdId: string
      side: 'buy' | 'sell'
      sz: string
      tpTriggerPx?: string
      slTriggerPx?: string
      reduceOnly: boolean
    }[]
    orders: OkxOrderRaw[]
  }
  /** 交易所侧撤掉一张条件单（不是我们撤的）：推 orders-algo（#1702）；随单挂的止盈止损（OCO 一整项）也一样。 */
  cancelAlgo(algoClOrdId: string, options?: { pushDelayMs?: number }): void
  /** 只发触发通知，子单等测试调用 triggerAlgo（algoPush: false）时才产生。 */
  pushAlgo(key: string, extra: { state: 'effective'; actualSide: 'tp' | 'sl' }): void
  /** 交易所侧的算法单触发后没下成（order_failed）：推 orders-algo，不下触发单。 */
  failAlgo(algoClOrdId: string): void
  /** 让发到这个地址的请求之后都被拒（写请求回 50011 限流，读请求回 50001），什么都不做；false 恢复。 */
  refuse(path: string, on: boolean): void
  /** 让这个地址的读请求先不回话（回的是收到时的样子）；返回的函数一调就放行。 */
  holdRead(path: string): () => void
  /** 服务端所有已知的成交（按 billId 升序），测试拿它当「该有的」标准答案。 */
  allFills(): readonly OkxFillRaw[]
  /** 让 /trade/fills 跟真接口一样只给近 3 天（按 ts）；默认全给，因为这里的钟停在 2026-10。 */
  limitFills(now: () => number): void
  /** 记一条资金费账单（/api/v5/account/bills-archive，type=8）；push=true 时同时推一条 balance_and_position(funding_fee)；hideForCalls 模拟落账延迟可见。 */
  addFundingBill(input: {
    billId?: string
    instId: string
    ccy?: string
    balChg: string
    posBalChg?: string
    pnl?: string
    ts?: number | string
    type?: string
    subType?: string
    push?: boolean
    hideForCalls?: number
  }): {
    billId: string
    instId: string
    instType: string
    type: string
    subType: string
    ccy: string
    balChg: string
    posBalChg: string
    pnl: string
    ts: string
  }
  /** 记一条划转 / 充提账单（/api/v5/account/bills-archive，type=1）；push 可传 true（默认 transfer）或具体 eventType；hideForCalls 模拟落账延迟可见。 */
  addTransferBill(input: {
    billId?: string
    instId?: string
    ccy?: string
    balChg: string
    posBalChg?: string
    subType?: string
    ts?: number | string
    push?: boolean | 'transfer' | 'deposit' | 'withdraw'
    hideForCalls?: number
  }): {
    billId: string
    instId: string
    instType: string
    type: string
    subType: string
    ccy: string
    balChg: string
    posBalChg: string
    pnl: string
    ts: string
  }
  /** 往 balance_and_position 私有频道推一条指定 eventType 的事件（如 funding_fee、transfer、deposit、withdraw）。 */
  pushBalanceAndPosition(eventType: string, ts?: number | string): void
}

export type FakeAccountHooks = {
  /** 永续的下单步长（张）；不给是 1 张。 */
  lotOf?: (instId: string) => number
  /** 往登录过的、订阅了这个频道的 WebSocket 连接推一条。 */
  push(channel: PrivateChannel, data: unknown[]): void
}

type Verdict = { ok: true } | { ok: false; code: string; msg: string; status: number }

const sign = (secret: string, message: string) => createHmac('sha256', secret).update(message).digest('base64')
const same = (a: string, b: string) => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

const DAY_MS = 24 * 3600_000

export function createFakeAccount(hooks: FakeAccountHooks) {
  const wholeLots = (instId: string, sz: string) => {
    const lots = Number(sz) / (hooks.lotOf?.(instId) ?? 1)
    return Math.abs(lots - Math.round(lots)) < 1e-9
  }
  let credentials = FAKE_CREDENTIALS
  let environment: 'demo' | 'live' = 'demo'
  let clockSkewMs = 0
  let ipAllowed = true
  let denyPermission = false
  const counts = { restOk: 0, restRejected: 0, loginOk: 0, loginRejected: 0 }
  let clock = Date.UTC(2026, 9, 20, 12, 0, 0)
  const tick = () => (clock += 1000)
  let bill = 1_000_000

  let config: OkxAccountConfigRaw = { uid: '7700123456', acctLv: '2', posMode: 'net_mode', perm: 'read_only' }
  const balances = new Map<string, OkxBalanceDetailRaw>()
  const positions = new Map<string, OkxPositionRaw>()
  const orders = new Map<string, OkxOrderRaw>()
  const fills: OkxFillRaw[] = []
  const fundingBills: {
    billId: string
    instId: string
    instType: string
    type: string
    subType: string
    ccy: string
    balChg: string
    posBalChg: string
    pnl: string
    ts: string
    hiddenCalls: number
  }[] = []
  let fillsNow: (() => number) | null = null
  let lastPrice = '60000'
  const matchingQuotes = new Map<string, { bid: number; ask: number }>()
  // 记录实际留簿的委托对象。测试直接放单即使复用委托号，也不会继承之前的留簿记录。
  const restingOrders = new WeakSet<OkxOrderRaw>()
  // 必须保留原推送，之后委托可能又成交；推送的手续费也可能和 REST 不一样。
  const fillFrames = new Map<string, OkxOrderRaw | null>()
  const writes: { path: string; body: unknown }[] = []
  const dropping = new Map<string, { process: boolean }>()
  let interceptor: Parameters<FakeAccount['intercept']>[0] = null
  const refusing = new Set<string>()
  const heldReads = new Map<string, Promise<void>>()
  type Algo = {
    algoClOrdId: string
    instId: string
    side: 'buy' | 'sell'
    posSide: string
    sz: string
    parent: string
    state: string
    /** 随单挂的止盈止损（attachAlgoOrds）：没带 sz 的数量跟着父单的成交量走，带了就钉死。 */
    followsFill?: boolean
    tpTriggerPx?: string
    slTriggerPx?: string
    /** 单独下的条件单（order-algo，#1702）才有：触发价、触发后的委托价（'-1' 市价）、只减仓、算法单号。 */
    algoId?: string
    triggerPx?: string
    orderPx?: string
    reduceOnly?: boolean
    /** 触发后记下的触发边（同一项里带 tp 与 sl 的才有）；GET /trade/order-algo 回给调用方。 */
    actualSide?: string
  }
  const algos = new Map<string, Algo>()
  const algoQueries: { algoClOrdId?: string; algoId?: string }[] = []
  let algoQueriesFail = false
  let algoQueriesHeld: Promise<void> | null = null
  /** 算法单现在的数量：随单挂且没带 sz 的是父单的已成交量。 */
  const algoSz = (algo: Algo): string => (algo.followsFill ? (orders.get(algo.parent)?.accFillSz ?? '0') : algo.sz)
  /** 随单挂的没有单独的算法单号，用 ATT- 加客户端号顶。 */
  const algoIdOf = (algo: Algo): string => algo.algoId ?? `ATT-${algo.algoClOrdId}`
  let tradeSeq = 0
  /** 条件单的算法单号单独数，不占普通委托的 FO 序号（测试里按 FO<n> 认委托）。 */
  let algoSeq = 0

  const detail = (ccy: string, eq: string): OkxBalanceDetailRaw => ({
    ccy,
    eq,
    cashBal: eq,
    availBal: eq,
    availEq: eq,
    frozenBal: '0',
    ordFrozen: '0',
    eqUsd: ccy === 'USDT' ? eq : String(Number(eq) * 60_000),
    upl: '0',
    uTime: String(tick()),
  })
  balances.set('USDT', detail('USDT', '10000'))
  balances.set('BTC', detail('BTC', '0.5'))

  const balanceFrame = (items: readonly OkxBalanceDetailRaw[]) => {
    const total = [...balances.values()].reduce((sum, item) => sum + Number(item.eqUsd), 0)
    return { uTime: String(clock), totalEq: String(total), details: [...items] }
  }

  // ---- 验签 ----

  const withinWindow = (millis: number) => Math.abs(millis - (Date.now() + clockSkewMs)) < 30_000

  function verifyRest(method: string, url: string, headers: IncomingHttpHeaders, path: string, body: string): Verdict {
    const header = (name: string) => {
      const value = headers[name]
      return typeof value === 'string' ? value : ''
    }
    if ((header('x-simulated-trading') === '1') !== (environment === 'demo'))
      return { ok: false, status: 401, code: '50101', msg: 'APIKey does not match current environment.' }
    if (!same(header('ok-access-key'), credentials.apiKey))
      return { ok: false, status: 401, code: '50111', msg: 'Invalid OK-ACCESS-KEY' }
    if (!ipAllowed)
      return {
        ok: false,
        status: 401,
        code: '50110',
        msg: "Your IP 203.0.113.9 is not included in your API key's IP whitelist.",
      }
    const stamp = header('ok-access-timestamp')
    if (!withinWindow(Date.parse(stamp)))
      return { ok: false, status: 401, code: '50102', msg: 'Timestamp request expired' }
    if (!same(header('ok-access-passphrase'), credentials.passphrase))
      return { ok: false, status: 401, code: '50105', msg: 'Request header "OK-ACCESS-PASSPHRASE" incorrect.' }
    if (!same(header('ok-access-sign'), sign(credentials.apiSecret, stamp + method + url + body)))
      return { ok: false, status: 401, code: '50113', msg: 'Invalid Sign' }
    if (denyPermission && path === '/api/v5/account/config')
      return { ok: false, status: 403, code: '50030', msg: 'No permission to use this API' }
    return { ok: true }
  }

  function verifyLogin(arg: { apiKey?: string; passphrase?: string; timestamp?: string; sign?: string }): Verdict {
    const fail = (code: string, msg: string): Verdict => ({ ok: false, status: 200, code, msg })
    if (!same(arg.apiKey ?? '', credentials.apiKey)) return fail('60005', 'Invalid apiKey')
    if (!withinWindow(Number(arg.timestamp) * 1000)) return fail('60006', 'Timestamp request expired')
    if (!same(arg.passphrase ?? '', credentials.passphrase)) return fail('60024', 'Wrong passphrase')
    if (!same(arg.sign ?? '', sign(credentials.apiSecret, `${arg.timestamp}GET/users/self/verify`)))
      return fail('60022', 'Invalid sign')
    return { ok: true }
  }

  // ---- 路由 ----

  const body = (code: string, msg: string, data: unknown[] = []) => JSON.stringify({ code, msg, data })
  const isOpen = (order: OkxOrderRaw) => order.state === 'live' || order.state === 'partially_filled'
  const typeOf = (instId: string) => (instId.endsWith('-SWAP') ? 'SWAP' : 'SPOT')

  /** 单独挂着的算法单；随单挂的要等父单结束了才是单独一张。 */
  const armedAlgos = () =>
    [...algos.values()].filter((algo) => {
      const parent = orders.get(algo.parent)
      const armed = algo.triggerPx || algo.tpTriggerPx || algo.slTriggerPx
      return algo.state === 'live' && armed && Number(algoSz(algo)) > 0 && !(parent && isOpen(parent))
    })

  /** 不是私有路径返回 null（交给公开行情的路由）。 */
  function rest(
    method: string,
    requestUrl: string,
    headers: IncomingHttpHeaders,
    requestBody = '',
  ): { status: number; text: string; drop?: true; hold?: Promise<void> } | null {
    const url = new URL(requestUrl, 'http://fake')
    if (!url.pathname.startsWith('/api/v5/account/') && !url.pathname.startsWith('/api/v5/trade/')) return null
    const tradeWrite = method === 'POST' && TRADE_WRITES.has(url.pathname)
    // 除了下单这几条，写请求都是服务里出了不该有的代码。
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 假上游的回包，模拟交易所的原话
    if (method !== 'GET' && !tradeWrite) return { status: 405, text: body('50405', 'fake okx 是只读的，不收写请求') }
    const verdict = verifyRest(method, requestUrl, headers, url.pathname, requestBody)
    if (!verdict.ok) {
      counts.restRejected += 1
      return { status: verdict.status, text: body(verdict.code, verdict.msg) }
    }
    counts.restOk += 1
    const query = Object.fromEntries(url.searchParams)
    const ok = (data: unknown[]) => ({ status: 200, text: body('0', '', data) })
    /** 一页最多 100 条；after 是上一页最后那条的号，只给它后面的。 */
    const page = <T>(rows: T[], idOf: (row: T) => string) => {
      const from = query.after === undefined ? 0 : rows.findIndex((row) => idOf(row) === query.after) + 1
      return rows.slice(from, from + 100)
    }
    const held = heldReads.get(url.pathname)
    if (!tradeWrite && refusing.has(url.pathname))
      return { status: 200, text: body('50001', 'Service temporarily unavailable (fake okx: refuse switch)') }
    if (tradeWrite) {
      let parsed: unknown
      try {
        parsed = JSON.parse(requestBody)
      } catch {
        return { status: 200, text: body('50000', 'Body can not be empty') }
      }
      const drop = dropping.get(url.pathname)
      if (drop) dropping.delete(url.pathname)
      // 没送达的（process 为假）：连请求都没收到，不记、不处理
      if (drop && !drop.process) return { status: 200, text: '', drop: true }
      writes.push({ path: url.pathname, body: parsed })
      const asked = interceptor?.(url.pathname, parsed)
      if (asked && 'code' in asked) return failure(asked.code, asked.msg)
      const reply = refusing.has(url.pathname)
        ? failure('50011', 'Rate limit reached (fake okx: refuse switch)')
        : trade(url.pathname, parsed)
      if (asked) return { ...reply, hold: asked.hold }
      return drop ? { ...reply, drop: true } : reply
    }
    const answer = (): { status: number; text: string; hold?: Promise<void> } => {
      switch (url.pathname) {
        case '/api/v5/account/config':
          return ok([config])
        case '/api/v5/account/balance':
          return ok([balanceFrame([...balances.values()])])
        case '/api/v5/account/positions':
          return ok([...positions.values()].filter((item) => Number(item.pos) !== 0))
        case '/api/v5/trade/order': {
          const found = [...orders.values()].find(
            (item) => (query.clOrdId !== undefined && item.clOrdId === query.clOrdId) || item.ordId === query.ordId,
          )
          return found ? ok([found]) : { status: 200, text: body('51603', 'Order does not exist') }
        }
        case '/api/v5/trade/order-algo': {
          algoQueries.push({
            ...(query.algoClOrdId !== undefined ? { algoClOrdId: query.algoClOrdId } : {}),
            ...(query.algoId !== undefined ? { algoId: query.algoId } : {}),
          })
          if (algoQueriesFail)
            return { status: 200, text: body('51000', 'Parameter error (fake okx: query failure switch)') }
          // 随单挂的止盈止损（没有单独的算法单号，用 ATT- 加客户端号顶）也查得到
          const held = algoQueriesHeld
          const found = [...algos.values()].find(
            (item) =>
              (query.algoClOrdId !== undefined && item.algoClOrdId === query.algoClOrdId) ||
              (query.algoId !== undefined && (item.algoId ?? `ATT-${item.algoClOrdId}`) === query.algoId),
          )
          const reply = found
            ? ok([
                {
                  algoId: found.algoId ?? `ATT-${found.algoClOrdId}`,
                  algoClOrdId: found.algoClOrdId,
                  instId: found.instId,
                  state: found.state,
                  ordType: found.triggerPx ? 'trigger' : found.tpTriggerPx && found.slTriggerPx ? 'oco' : 'conditional',
                  slTriggerPx: found.slTriggerPx,
                  tpTriggerPx: found.tpTriggerPx,
                  sz: found.sz,
                  triggerPx: found.triggerPx,
                  ordPx: found.orderPx,
                  ...(found.actualSide ? { actualSide: found.actualSide } : {}),
                  ordIdList: [...orders.values()]
                    .filter((item) => (item as { algoClOrdId?: string }).algoClOrdId === found.algoClOrdId)
                    .map((item) => item.ordId),
                },
              ])
            : ok([])
          return held ? { ...reply, hold: held } : reply
        }
        case '/api/v5/trade/orders-pending':
          return ok(
            page([...orders.values()].filter(isOpen).reverse(), (item) => item.ordId).map((item) => {
              const attached = [...algos.values()].filter((algo) => algo.parent === item.ordId && algo.state === 'live')
              if (attached.length === 0) return item
              return {
                ...item,
                attachAlgoOrds: attached.map((algo) => ({
                  attachAlgoId: algoIdOf(algo),
                  attachAlgoClOrdId: algo.algoClOrdId,
                  tpTriggerPx: algo.tpTriggerPx ?? '',
                  slTriggerPx: algo.slTriggerPx ?? '',
                })),
              }
            }),
          )
        case '/api/v5/trade/orders-algo-pending': {
          const types = (query.ordType ?? '').split(',')
          const waiting = armedAlgos()
            .map((algo) => ({
              algoId: algoIdOf(algo),
              algoClOrdId: algo.algoClOrdId,
              instId: algo.instId,
              instType: typeOf(algo.instId),
              ordType: algo.triggerPx ? 'trigger' : algo.tpTriggerPx && algo.slTriggerPx ? 'oco' : 'conditional',
              side: algo.side,
              posSide: algo.posSide,
              sz: algoSz(algo),
              reduceOnly: String(algo.reduceOnly === true),
              triggerPx: algo.triggerPx ?? '',
              tpTriggerPx: algo.tpTriggerPx ?? '',
              slTriggerPx: algo.slTriggerPx ?? '',
            }))
            .filter((algo) => types.includes(algo.ordType))
            .reverse()
          return ok(page(waiting, (item) => item.algoId))
        }
        case '/api/v5/trade/orders-history': {
          const type = query.instType
          const all = [...orders.values()]
          const from = all.findIndex((item) => item.ordId === query.after)
          return ok(
            (from < 0 ? all : all.slice(0, from))
              .filter((item) => !isOpen(item) && (type === undefined || typeOf(item.instId) === type))
              .reverse()
              .slice(0, Math.min(Number(query.limit ?? 100), 100)),
          )
        }
        case '/api/v5/trade/fills': {
          const after = query.after === undefined ? Number.POSITIVE_INFINITY : Number(query.after)
          return ok(
            [...fills]
              .reverse()
              .filter(
                (item) => Number(item.billId) < after && Number(item.ts) >= (fillsNow ? fillsNow() - 3 * DAY_MS : 0),
              )
              .slice(0, Math.min(Number(query.limit ?? 100), 100)),
          )
        }
        case '/api/v5/account/bills-archive': {
          const after = query.after === undefined ? Number.POSITIVE_INFINITY : Number(query.after)
          const begin = query.begin === undefined ? 0 : Number(query.begin)
          const type = query.type
          const limit = Math.min(Number(query.limit ?? 100), 100)
          const visible: Omit<(typeof fundingBills)[number], 'hiddenCalls'>[] = []
          for (let index = fundingBills.length - 1; index >= 0 && visible.length < limit; index -= 1) {
            const item = fundingBills[index]!
            if ((type !== undefined && item.type !== type) || Number(item.billId) >= after || Number(item.ts) < begin)
              continue
            if (item.hiddenCalls > 0) {
              item.hiddenCalls -= 1
              continue
            }
            visible.push({
              billId: item.billId,
              instId: item.instId,
              instType: item.instType,
              type: item.type,
              subType: item.subType,
              ccy: item.ccy,
              balChg: item.balChg,
              posBalChg: item.posBalChg,
              pnl: item.pnl,
              ts: item.ts,
            })
          }
          return ok(visible)
        }
        default:
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 假上游的回包，模拟交易所的原话
          return { status: 200, text: body('50404', `fake okx 没有 ${url.pathname}`) }
      }
    }
    const reply = answer()
    return held ? { ...reply, hold: held } : reply
  }

  // ---- 状态变化与推送 ----

  const maybePush = (channel: PrivateChannel, data: unknown[], options: PushOptions | undefined) => {
    if (options?.push !== false) hooks.push(channel, data)
  }

  // ---- 下单、撤单、改单（#407） ----

  const failure = (code: string, msg: string, extra: Record<string, string> = {}) => ({
    status: 200,
    text: body('1', 'All operations failed', [{ sCode: code, sMsg: msg, ordId: '', clOrdId: '', ...extra }]),
  })
  const success = (data: Record<string, string>) => ({
    status: 200,
    text: body('0', '', [{ sCode: '0', sMsg: '', ts: String(clock), tag: '', ...data }]),
  })
  const hedgeMode = () => config.posMode === 'long_short_mode'
  /** 持仓号：净持仓一个品种一条；双向持仓每条腿一条；逐仓跟全仓各是一条。 */
  const posIdOf = (instId: string, posSide: string) => `P-${instId}-${posSide}`
  const held = (instId: string, posSide: string) => Number(positions.get(posIdOf(instId, posSide))?.pos ?? 0)

  /** 这张单动的是哪一条：腿名，逐仓的后面带 -isolated。 */
  const legOf = (posSide: string, mode: unknown) => (mode === 'isolated' ? `${posSide}-isolated` : posSide)

  /** 成交以后更新持仓：净持仓带符号，双向持仓每条腿是正数。 */
  function applyFillToPosition(order: OkxOrderRaw & { posSide?: string; tdMode?: string }, px: string, sz: string) {
    // 现货成交动的是余额，不是持仓
    if (!order.instId.endsWith('-SWAP')) return
    const posSide = hedgeMode() ? (order.posSide as string) : 'net'
    const leg = legOf(posSide, order.tdMode)
    const id = posIdOf(order.instId, leg)
    const before = held(order.instId, leg)
    const delta =
      posSide === 'net'
        ? (order.side === 'buy' ? 1 : -1) * Number(sz)
        : (order.side === (posSide === 'long' ? 'buy' : 'sell') ? 1 : -1) * Number(sz)
    const after = before + delta
    const previous = positions.get(id)
    const growing = Math.abs(after) > Math.abs(before)
    const avg =
      growing && before !== 0 && previous
        ? (Number(previous.avgPx) * Math.abs(before) + Number(px) * Number(sz)) / Math.abs(after)
        : growing
          ? Number(px)
          : Number(previous?.avgPx ?? px)
    api.setPosition({
      posId: id,
      instId: order.instId,
      posSide,
      pos: String(after),
      avgPx: String(avg),
      ...(order.tdMode === 'isolated' ? { mgnMode: 'isolated' } : {}),
    })
  }

  let tradeNo = 0
  function execute(order: OkxOrderRaw & { posSide?: string }, px: string, sz: string, push = true) {
    api.fill(order.ordId, { tradeId: `T${(tradeNo += 1)}`, px, sz }, { push })
    applyFillToPosition(order, px, sz)
  }

  /**
   * 新的只减仓单收下以后，别的只减仓挂单加起来超过仓位的部分减量或撤掉（OKX 帮助中心 Basic order types 的例子：多 100 张，挂着 80、20，
   * 再下更好价的 50，原来的 80 改成 50、20 撤掉）。这里只管价格最好的新单（市价），别的按价格排。
   */
  function yieldResting(newId: string, instId: string, side: string, net: number, taken: number) {
    let room = Math.abs(net) - taken
    const resting = [...orders.values()]
      .filter((item) => (item as { reduceOnly?: string }).reduceOnly === 'true' && item.ordId !== newId)
      .filter((item) => item.instId === instId && item.side === side && isOpen(item))
      .sort((a, b) => (side === 'sell' ? 1 : -1) * (Number(a.px) - Number(b.px)))
    for (const item of resting) {
      const keep = Math.min(room, Number(item.sz) - Number(item.accFillSz))
      room -= Math.max(keep, 0)
      if (keep <= 0) api.cancel(item.ordId)
      else orders.set(item.ordId, { ...item, sz: String(Number(item.accFillSz) + keep) })
    }
  }

  function place(raw: Record<string, any>) {
    const instId = String(raw.instId ?? '')
    const side = raw.side === 'buy' || raw.side === 'sell' ? raw.side : null
    const ordType = String(raw.ordType ?? '')
    const sz = String(raw.sz ?? '')
    const clOrdId = String(raw.clOrdId ?? '')
    const posSide = typeof raw.posSide === 'string' ? raw.posSide : undefined
    if (!instId || !side || !['market', 'limit', 'post_only', 'fok', 'ioc'].includes(ordType) || !(Number(sz) > 0))
      return failure('51000', 'Parameter error', { clOrdId })
    if (!/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(clOrdId) && clOrdId !== '')
      return failure('51000', 'Invalid clOrdId', { clOrdId })
    if (clOrdId && [...orders.values()].some((item) => item.clOrdId === clOrdId))
      return failure('51016', 'Duplicated client order ID', { clOrdId })
    // 现货模式（acctLv 1）的账户下合约单：OKX 回 51010（用户模拟盘实测，2026-11-07）
    if (instId.endsWith('-SWAP') && config.acctLv === '1')
      return failure('51010', "You can't complete this request under your current account mode", { clOrdId })
    if (instId.endsWith('-SWAP') && !wholeLots(instId, sz))
      return failure('51121', 'Order quantity must be a multiple of the lot size', { clOrdId })
    if (hedgeMode() ? posSide !== 'long' && posSide !== 'short' : posSide !== undefined && posSide !== 'net')
      return failure('51000', 'Parameter posSide error', { clOrdId })
    // 净持仓下的只减仓：会让持仓变大（或没有持仓）就拒
    if (raw.reduceOnly === true && !hedgeMode()) {
      const net = held(instId, legOf('net', raw.tdMode))
      const closes = (net > 0 && side === 'sell') || (net < 0 && side === 'buy')
      if (!closes || Number(sz) > Math.abs(net))
        return failure('51169', 'Reduce-only order would increase the position', { clOrdId })
    }
    // 双向持仓下平仓的单（买平空、卖平多）超过那条腿的持仓：拒
    if (hedgeMode()) {
      const closing = (posSide === 'long' && side === 'sell') || (posSide === 'short' && side === 'buy')
      if (closing && Number(sz) > held(instId, legOf(posSide as string, raw.tdMode)))
        return failure('51169', 'Insufficient position on this leg', { clOrdId })
    }
    const px = typeof raw.px === 'string' ? raw.px : ''
    const quote = ordType === 'market' ? undefined : matchingQuotes.get(instId)
    const matchPx = quote ? String(side === 'buy' ? quote.ask : quote.bid) : lastPrice
    const marketable =
      ordType === 'market' || (side === 'buy' ? Number(px) >= Number(matchPx) : Number(px) <= Number(matchPx))
    const ordId = `FO${(tradeSeq += 1)}`
    const placed = api.placeOrder(
      {
        ordId,
        instId,
        clOrdId,
        side,
        ordType,
        px: ordType === 'market' ? '' : px,
        sz,
        tag: String(raw.tag ?? ''),
        ...(posSide ? { posSide } : {}),
        ...(raw.tdMode === 'isolated' ? { tdMode: 'isolated' } : {}),
        ...(raw.reduceOnly === true ? { reduceOnly: 'true' } : {}),
      } as never,
      { push: true },
    ) as OkxOrderRaw & { posSide?: string }
    for (const item of Array.isArray(raw.attachAlgoOrds) ? (raw.attachAlgoOrds as Record<string, string>[]) : []) {
      algos.set(item.attachAlgoClOrdId ?? `A${tradeSeq}`, {
        algoClOrdId: item.attachAlgoClOrdId ?? `A${tradeSeq}`,
        instId,
        side: side === 'buy' ? 'sell' : 'buy',
        posSide: hedgeMode() ? (posSide as string) : 'net',
        sz: item.sz ?? '',
        followsFill: item.sz === undefined,
        ...(item.tpTriggerPx ? { tpTriggerPx: item.tpTriggerPx } : {}),
        ...(item.slTriggerPx ? { slTriggerPx: item.slTriggerPx } : {}),
        parent: ordId,
        state: 'live',
      })
    }
    if (raw.reduceOnly === true) yieldResting(ordId, instId, side, held(instId, legOf('net', raw.tdMode)), Number(sz))
    if (marketable && ordType !== 'post_only') execute(placed, matchPx, sz)
    else if (ordType === 'post_only' && marketable) api.cancel(ordId)
    else if (ordType === 'ioc' || ordType === 'fok') api.cancel(ordId)
    else if (quote && Number.isFinite(Number(px)) && Number(px) > 0) restingOrders.add(placed)
    return success({ ordId, clOrdId })
  }

  /** 下条件单（order-algo，ordType trigger）：校验照普通单，挂着等测试用 triggerAlgo 触发。 */
  function placeAlgo(raw: Record<string, any>) {
    const instId = String(raw.instId ?? '')
    const side = raw.side === 'buy' || raw.side === 'sell' ? raw.side : null
    const sz = String(raw.sz ?? '')
    const algoClOrdId = String(raw.algoClOrdId ?? '')
    const posSide = typeof raw.posSide === 'string' ? raw.posSide : undefined
    const fail = (code: string, msg: string) => failure(code, msg, { algoId: '', algoClOrdId })
    const tpSl = raw.ordType === 'oco' || raw.ordType === 'conditional'
    // 计划单不收只减仓（2026-12-29 OKX 模拟盘实测 XAU-USDT-SWAP）
    if (raw.ordType === 'trigger' && raw.reduceOnly === true) return fail('51205', 'Reduce Only is not available.')
    const sides = [raw.tpTriggerPx, raw.slTriggerPx].filter((px) => Number(px) > 0).length
    if (
      !instId ||
      !side ||
      !(Number(sz) > 0) ||
      (tpSl ? sides !== (raw.ordType === 'oco' ? 2 : 1) : raw.ordType !== 'trigger')
    )
      return fail('51000', 'Parameter error')
    if (!tpSl && !(Number(raw.triggerPx) > 0)) return fail('51000', 'Parameter error')
    if (!/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(algoClOrdId)) return fail('51000', 'Invalid algoClOrdId')
    if (algos.has(algoClOrdId)) return fail('51016', 'Duplicated client order ID')
    const orderPx = String((tpSl ? (raw.slOrdPx ?? raw.tpOrdPx) : raw.orderPx) ?? '')
    if (orderPx !== '-1' && !(Number(orderPx) > 0)) return fail('51000', 'Parameter orderPx error')
    if (instId.endsWith('-SWAP') && config.acctLv === '1')
      return fail('51010', "You can't complete this request under your current account mode")
    if (instId.endsWith('-SWAP') && !wholeLots(instId, sz))
      return fail('51121', 'Order quantity must be a multiple of the lot size')
    if (hedgeMode() ? posSide !== 'long' && posSide !== 'short' : posSide !== undefined && posSide !== 'net')
      return fail('51000', 'Parameter posSide error')
    // 现货市价（orderPx -1）的 sz 不带 tgtCcy: base_ccy 时按计价币（USDT）解读：0.0001 当成 0.0001 USDT，低于最小下单额，
    // 回 51020（用户模拟盘实测，2026-11-08：现货 BTCUSDT 买入止损 0.0001）
    // 现货 trigger 市价买只认计价币数量（tgtCcy quote_ccy）：基础币数量一律 51020；卖按基础币（用户模拟盘实测，2026-11-08）
    if (!instId.endsWith('-SWAP') && orderPx === '-1' && side === 'buy' && raw.tgtCcy !== 'quote_ccy')
      return fail('51020', 'Your order should meet or exceed the minimum order amount')
    const algoId = `FA${(algoSeq += 1)}`
    algos.set(algoClOrdId, {
      algoClOrdId,
      algoId,
      instId,
      side,
      posSide: hedgeMode() ? (posSide as string) : 'net',
      // 计价币数量（quote_ccy）：触发时按触发价折成基础币成交
      sz: raw.tgtCcy === 'quote_ccy' ? (Number(sz) / Number(raw.triggerPx)).toFixed(8) : sz,
      parent: '',
      state: 'live',
      ...(tpSl
        ? {
            ...(raw.tpTriggerPx ? { tpTriggerPx: String(raw.tpTriggerPx) } : {}),
            ...(raw.slTriggerPx ? { slTriggerPx: String(raw.slTriggerPx) } : {}),
          }
        : { triggerPx: String(raw.triggerPx) }),
      orderPx,
      reduceOnly: raw.reduceOnly === true,
    })
    return success({ algoId, algoClOrdId })
  }

  /**
   * orders-algo 频道的推送：一张算法单现在的状态。随单挂的止盈止损也推（没有单独的算法单号，用 ATT- 加客户端号顶）；
   * 触发时 extra 带 actualSide 等（OKX 文档：只有 oco 与条件单才有，待核对）。
   */
  function pushAlgo(key: string, extra: Record<string, string> = {}) {
    const algo = algos.get(key)
    if (!algo) return
    hooks.push('orders-algo', [
      {
        algoId: algo.algoId ?? `ATT-${algo.algoClOrdId}`,
        algoClOrdId: algo.algoClOrdId,
        instId: algo.instId,
        state: algo.state,
        uTime: String(tick()),
        ...extra,
      },
    ])
  }

  function trade(path: string, parsed: unknown) {
    switch (path) {
      case '/api/v5/trade/order-algo':
        return placeAlgo(parsed as Record<string, unknown>)
      case '/api/v5/trade/amend-algos': {
        const raw = parsed as {
          algoClOrdId?: string
          algoId?: string
          newSz?: string
          newSlTriggerPx?: string
          newTpTriggerPx?: string
          newTriggerPx?: string
          newOrdPx?: string
        }
        const key = raw.algoClOrdId ?? [...algos.values()].find((item) => item.algoId === raw.algoId)?.algoClOrdId ?? ''
        const algo = algos.get(key)
        if (!algo || algo.state !== 'live')
          return failure('51000', 'Algo order does not exist', { algoId: raw.algoId ?? '', algoClOrdId: key })
        algos.set(key, {
          ...algo,
          // 改过量的不再跟着父单的成交量走
          ...(raw.newSz ? { sz: raw.newSz, followsFill: false } : {}),
          ...(raw.newSlTriggerPx ? { slTriggerPx: raw.newSlTriggerPx } : {}),
          ...(raw.newTpTriggerPx ? { tpTriggerPx: raw.newTpTriggerPx } : {}),
          ...(raw.newTriggerPx ? { triggerPx: raw.newTriggerPx } : {}),
          ...(raw.newOrdPx ? { orderPx: raw.newOrdPx } : {}),
        })
        return success({ algoId: algoIdOf(algo), algoClOrdId: key })
      }
      case '/api/v5/trade/order':
        return place(parsed as Record<string, unknown>)
      case '/api/v5/trade/cancel-order': {
        const raw = parsed as { clOrdId?: string; ordId?: string }
        const found = [...orders.values()].find(
          (item) => (raw.clOrdId && item.clOrdId === raw.clOrdId) || item.ordId === raw.ordId,
        )
        if (!found) return failure('51603', 'Order does not exist')
        if (!isOpen(found))
          return failure(
            '51400',
            'Order cancellation failed as the order has been filled, canceled or does not exist',
            { ordId: found.ordId },
          )
        api.cancel(found.ordId)
        for (const [key, algo] of algos)
          if (algo.parent === found.ordId && Number(found.accFillSz) === 0)
            algos.set(key, { ...algo, state: 'canceled' })
        return success({ ordId: found.ordId, clOrdId: found.clOrdId })
      }
      case '/api/v5/trade/amend-order': {
        const raw = parsed as {
          clOrdId?: string
          ordId?: string
          newSz?: string
          newPx?: string
          attachAlgoOrds?: { attachAlgoClOrdId?: string; newTpTriggerPx?: string; newSlTriggerPx?: string }[]
        }
        const found = [...orders.values()].find(
          (item) => (raw.clOrdId && item.clOrdId === raw.clOrdId) || item.ordId === raw.ordId,
        )
        if (!found || !isOpen(found))
          return failure('51503', 'Order amendment failed as the order does not exist or has ended')
        // 改随单挂的止盈止损（attachAlgoOrds）：下单时没带的不收（OKX 51538），触发价给 0 是删那一边
        for (const item of raw.attachAlgoOrds ?? []) {
          const key = item.attachAlgoClOrdId ?? ''
          const algo = algos.get(key)
          if (!algo || algo.parent !== found.ordId)
            return failure(
              '51538',
              'You need to use attachAlgoOrds if you used attachAlgoOrds when placing an order. attachAlgoOrds is not supported if you did not use attachAlgoOrds when placing this order.',
            )
          const next = { ...algo }
          if (item.newTpTriggerPx !== undefined)
            if (item.newTpTriggerPx === '0') delete next.tpTriggerPx
            else next.tpTriggerPx = item.newTpTriggerPx
          if (item.newSlTriggerPx !== undefined)
            if (item.newSlTriggerPx === '0') delete next.slTriggerPx
            else next.slTriggerPx = item.newSlTriggerPx
          algos.set(key, next)
        }
        const updated = {
          ...found,
          ...(raw.newSz ? { sz: raw.newSz } : {}),
          ...(raw.newPx ? { px: raw.newPx } : {}),
          uTime: String(tick()),
        }
        orders.set(found.ordId, updated)
        hooks.push('orders', [updated])
        return success({ ordId: found.ordId, clOrdId: found.clOrdId })
      }
      default: {
        // cancel-algos：请求体是数组
        const list = Array.isArray(parsed) ? (parsed as { algoId?: string; algoClOrdId?: string }[]) : []
        const wanted = list[0]?.algoClOrdId ?? list[0]?.algoId ?? ''
        const target = [...algos.values()].find((item) => algoIdOf(item) === wanted)?.algoClOrdId ?? wanted
        const algo = algos.get(target)
        if (!algo || algo.state !== 'live') return failure('51000', 'Algo order does not exist', { algoId: target })
        algos.set(target, { ...algo, state: 'canceled' })
        pushAlgo(target)
        return success({ algoId: target })
      }
    }
  }

  const api: FakeAccount = {
    pushAlgo,
    get credentials() {
      return credentials
    },
    set credentials(next: OkxCredentials) {
      credentials = next
    },
    get environment() {
      return environment
    },
    set environment(next: 'demo' | 'live') {
      environment = next
    },
    get clockSkewMs() {
      return clockSkewMs
    },
    set clockSkewMs(next: number) {
      clockSkewMs = next
    },
    get ipAllowed() {
      return ipAllowed
    },
    set ipAllowed(next: boolean) {
      ipAllowed = next
    },
    get denyPermission() {
      return denyPermission
    },
    set denyPermission(next: boolean) {
      denyPermission = next
    },
    counts,
    setConfig(patch) {
      config = { ...config, ...patch }
    },
    setBalance(ccy, eq, options) {
      const next = { ...detail(ccy, eq), ...(options?.available === undefined ? {} : { availBal: options.available }) }
      balances.set(ccy, next)
      maybePush('account', [balanceFrame([next])], options)
    },
    setPosition(position, options) {
      const next: OkxPositionRaw = {
        instType: typeOf(position.instId),
        posSide: 'net',
        pos: '1',
        avgPx: '60000',
        markPx: '60100',
        upl: '0',
        liqPx: '',
        lever: '3',
        mgnMode: 'cross',
        ...position,
        uTime: String(tick()),
      }
      if (Number(next.pos) === 0) positions.delete(next.posId)
      else positions.set(next.posId, next)
      maybePush('positions', [next], options)
    },
    placeOrder(order, options) {
      const stamp = String(tick())
      const next: OkxOrderRaw = {
        clOrdId: '',
        side: 'buy',
        ordType: 'limit',
        state: 'live',
        px: '59000',
        sz: '1',
        accFillSz: '0',
        avgPx: '',
        tag: '',
        cTime: stamp,
        uTime: stamp,
        ...order,
      }
      orders.set(next.ordId, next)
      maybePush('orders', [next], options)
      return next
    },
    fill(ordId, input, options) {
      const order = orders.get(ordId)
      if (!order) throw new Error(`假 OKX 没有委托 ${ordId}`)
      const stamp = String(tick())
      const done = Number(order.accFillSz) + Number(input.sz)
      const updated: OkxOrderRaw = {
        ...order,
        accFillSz: String(done),
        avgPx: input.px,
        state: done >= Number(order.sz) ? 'filled' : 'partially_filled',
        uTime: stamp,
      }
      orders.set(ordId, updated)
      const wasResting = restingOrders.has(order)
      if (wasResting && isOpen(updated)) restingOrders.add(updated)
      const record: OkxFillRaw = {
        instId: order.instId,
        tradeId: input.tradeId,
        ordId,
        clOrdId: order.clOrdId,
        billId: String((bill += 1)),
        tag: order.tag,
        fillPx: input.px,
        fillSz: input.sz,
        side: order.side,
        execType: input.execType ?? (wasResting ? 'M' : 'T'),
        feeCcy: 'USDT',
        fee: '-0.1',
        ts: stamp,
        ...input.rest,
      }
      fills.push(record)
      const frame: OkxOrderRaw = {
        ...updated,
        tradeId: input.tradeId,
        fillPx: input.px,
        fillSz: input.sz,
        fillTime: stamp,
        fillFee: input.pushFee ?? '-0.1',
        fillFeeCcy: 'USDT',
        execType: record.execType,
      }
      const unique = !fillFrames.has(input.tradeId) && options?.push !== false
      fillFrames.set(input.tradeId, unique ? structuredClone(frame) : null)
      maybePush('orders', [frame], options)
      return record
    },
    redeliverFill(tradeId) {
      const frame = fillFrames.get(tradeId)
      if (!tradeId || !frame) throw new Error(`假 OKX 找不到唯一已推送的成交 ${tradeId}`)
      hooks.push('orders', [structuredClone(frame)])
      return { tradeId, ordId: frame.ordId }
    },
    cancel(ordId, options) {
      const order = orders.get(ordId)
      if (!order) throw new Error(`假 OKX 没有委托 ${ordId}`)
      const updated = { ...order, state: 'canceled', uTime: String(tick()) }
      orders.set(ordId, updated)
      maybePush('orders', [updated], options)
    },
    get lastPrice() {
      return lastPrice
    },
    set lastPrice(next: string) {
      lastPrice = next
    },
    setMatchingQuote(instId, quote) {
      if (!instId.trim()) throw new Error('假 OKX 缺少品种')
      if (quote === null) {
        matchingQuotes.delete(instId)
        return
      }
      const { bid, ask } = quote
      if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || bid >= ask) throw new Error('假 OKX 买卖价无效')
      matchingQuotes.set(instId, { bid, ask })
    },
    writes: () => writes,
    dropNextResponse(path, options) {
      dropping.set(path, options)
    },
    intercept(hook) {
      interceptor = hook
    },
    refuse(path, on) {
      if (on) refusing.add(path)
      else refusing.delete(path)
    },
    holdRead(path) {
      let release = () => {}
      heldReads.set(
        path,
        new Promise<void>((resolve) => {
          release = resolve
        }),
      )
      return () => {
        heldReads.delete(path)
        release()
      }
    },
    failAlgo(id) {
      const algo = algos.get(id)
      if (!algo || algo.state !== 'live') throw new Error(`假 OKX 没有在等的算法单 ${id}`)
      algos.set(id, { ...algo, state: 'order_failed' })
      pushAlgo(id)
    },
    cancelAlgo(id, options) {
      const algo = algos.get(id)
      if (!algo || algo.state !== 'live') throw new Error(`假 OKX 没有在等的算法单 ${id}`)
      algos.set(id, { ...algo, state: 'canceled' })
      if (options?.pushDelayMs && options.pushDelayMs > 0) {
        const timer = setTimeout(() => pushAlgo(id), options.pushDelayMs)
        ;(timer as { unref?: () => void }).unref?.()
      } else {
        pushAlgo(id)
      }
    },
    positionSize(instId, posSide = 'net') {
      return String(held(instId, posSide))
    },
    resting: () => ({
      algos: armedAlgos().map((algo) => ({ ...algo, sz: algoSz(algo), reduceOnly: algo.reduceOnly === true })),
      orders: [...orders.values()].filter(isOpen),
    }),
    algoSize(id) {
      const algo = algos.get(id)
      return algo ? algoSz(algo) : null
    },
    triggerAlgo(id, leg, options) {
      const algo = algos.get(id)
      if (!algo || algo.state !== 'live') throw new Error(`假 OKX 没有在等的算法单 ${id}`)
      const both = algo.tpTriggerPx !== undefined && algo.slTriggerPx !== undefined
      if (both && !leg) throw new Error(`算法单 ${id} 同一项里有止盈和止损：要指明触发的是 tp 还是 sl`)
      // 净持仓下的只减仓：OKX 把量压到现在的仓位，没有可减的就下不成
      const net = held(algo.instId, 'net')
      const closable = Math.max(0, algo.side === 'sell' ? net : -net)
      const sz = algo.reduceOnly && !hedgeMode() ? String(Math.min(Number(algoSz(algo)), closable)) : algoSz(algo)
      if (algo.reduceOnly && Number(sz) === 0) {
        api.failAlgo(id)
        return ''
      }
      if (!(Number(sz) > 0)) throw new Error(`算法单 ${id} 的父单还没成交，没有可保护的数量`)
      const triggerPx =
        leg === 'tp' ? algo.tpTriggerPx : leg === 'sl' ? algo.slTriggerPx : (algo.tpTriggerPx ?? algo.slTriggerPx)
      const withSide = both && options?.actualSide !== false
      const push = options?.push !== false
      algos.set(id, { ...algo, state: 'effective', ...(withSide ? { actualSide: leg as string } : {}) })
      // 同一项里带 tp 与 sl 的（OCO）推 actualSide（触发的是哪一边）；只带一边的条件单没有这个字段
      const announce = () => {
        if (push && options?.algoPush !== false)
          pushAlgo(id, withSide ? { actualSide: leg as string, actualSz: sz, actualPx: triggerPx ?? '' } : {})
      }
      if (!options?.ordersFirst) announce()
      // 触发后是一张市价单（没有 clOrdId，带 algoClOrdId），成交把持仓平掉；成交价取触发价（没有触发价的条件单取最新价）
      const ordId = `FO${(tradeSeq += 1)}`
      const placed = api.placeOrder(
        {
          ordId,
          instId: algo.instId,
          side: algo.side,
          ordType: algo.orderPx && algo.orderPx !== '-1' ? 'limit' : 'market',
          px: algo.orderPx && algo.orderPx !== '-1' ? algo.orderPx : '',
          sz: options?.orderSz ?? sz,
          ...(algo.posSide === 'net' ? {} : { posSide: algo.posSide }),
          algoClOrdId: id,
          ...(algo.reduceOnly ? { reduceOnly: 'true' } : {}),
        } as never,
        { push },
      ) as OkxOrderRaw & { posSide?: string }
      // 触发后的限价单价格没到就挂着（成交由测试调 fill）；市价与已经跨价的限价立即成交
      const crossed =
        placed.ordType === 'market' ||
        (algo.side === 'buy' ? Number(placed.px) >= Number(lastPrice) : Number(placed.px) <= Number(lastPrice))
      if (options?.fill !== false && crossed)
        execute(
          placed,
          options?.fillPx ?? (placed.ordType === 'market' ? (triggerPx ?? lastPrice) : placed.px),
          sz,
          push,
        )
      if (options?.ordersFirst) announce()
      return ordId
    },
    algoQueries: () => algoQueries,
    failAlgoQueries(fail) {
      algoQueriesFail = fail
    },
    holdAlgoQueries() {
      let release = () => {}
      algoQueriesHeld = new Promise<void>((resolve) => {
        release = resolve
      })
      return () => {
        release()
        algoQueriesHeld = null
      }
    },
    allFills: () => fills,
    limitFills: (now) => void (fillsNow = now),
    addFundingBill(input) {
      const row = {
        billId: input.billId ?? String((bill += 1)),
        instId: input.instId,
        instType: input.instId.endsWith('-SWAP') ? 'SWAP' : 'SPOT',
        type: input.type ?? '8',
        subType: input.subType ?? (Number(input.balChg) < 0 ? '173' : '174'),
        ccy: input.ccy ?? 'USDT',
        balChg: input.balChg,
        posBalChg: input.posBalChg ?? '0',
        pnl: input.pnl ?? '0',
        ts: String(input.ts ?? tick()),
      }
      fundingBills.push({ ...row, hiddenCalls: input.hideForCalls ?? 0 })
      if (input.push) api.pushBalanceAndPosition('funding_fee', row.ts)
      return row
    },
    addTransferBill(input) {
      const row = {
        billId: input.billId ?? String((bill += 1)),
        instId: input.instId ?? '',
        instType: '',
        type: '1',
        subType: input.subType ?? (Number(input.balChg) >= 0 ? '11' : '12'),
        ccy: input.ccy ?? 'USDT',
        balChg: input.balChg,
        posBalChg: input.posBalChg ?? '0',
        pnl: '0',
        ts: String(input.ts ?? tick()),
      }
      fundingBills.push({ ...row, hiddenCalls: input.hideForCalls ?? 0 })
      if (input.push) api.pushBalanceAndPosition(input.push === true ? 'transfer' : input.push, row.ts)
      return row
    },
    pushBalanceAndPosition(eventType, ts) {
      const pTime = String(ts ?? tick())
      hooks.push('balance_and_position', [
        { pTime, eventType, balData: [{ ccy: 'USDT', cashBal: '10000', uTime: pTime }], posData: [] },
      ])
    },
    seedHolding(options) {
      const push = { push: options?.push ?? false }
      api.setPosition({ posId: 'P-SEED', instId: 'BTC-USDT-SWAP', pos: '3', avgPx: '60000' }, push)
      api.placeOrder({ ordId: 'O-SEED', instId: 'BTC-USDT-SWAP', side: 'buy', px: '59000', sz: '2' }, push)
    },
  }

  return {
    api,
    rest,
    verifyLogin,
    /** 订阅私有频道时的第一条（account、positions 订阅后 OKX 先推一次全量）；没有东西可推返回 null。 */
    initial(channel: PrivateChannel): unknown[] | null {
      if (channel === 'account') return [balanceFrame([...balances.values()])]
      if (channel === 'positions') {
        const open = [...positions.values()].filter((item) => Number(item.pos) !== 0)
        return open.length > 0 ? open : null
      }
      return null
    },
  }
}
