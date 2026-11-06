// SPDX-License-Identifier: AGPL-3.0-only
// 「假 OKX」的私有账户部分（#405）：REST 验签（OK-ACCESS-KEY / SIGN / TIMESTAMP / PASSPHRASE 和模拟盘请求头）、WebSocket 登录验签、
// 账户 / 持仓 / 委托 / 成交的数据与推送。**全是自己按 OKX 官方格式构造的**（这个沙箱连不上 okx.com）：字段名对照 okx-api@3.2.6 的类型，
// 签名规则对照 okx-api 的 BaseRestClient（REST：base64(HMAC-SHA256(secret, ISO时间 + 方法 + 路径含查询))）和 websocket-client.js
// （WebSocket 登录：base64(HMAC-SHA256(secret, 秒级时间戳 + 'GET' + '/users/self/verify'))），2026-10-20 读；错误码与文案来自记忆，待核对。
// 所以它能证明「我们按这套规则签名、按这套格式读，对了」，证明不了「OKX 真的是这套」，后者要本机用模拟盘密钥实测。
// 只在开发 / 测试入口出现（依赖规则 service-dev-only-via-dev-entry、no-sim-in-product；打包产物另有标记检查）。
//
// 它只收 GET：写请求一律回 405 并记下（测试用它证明服务没有下单路径）。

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

export type PrivateChannel = 'account' | 'positions' | 'orders'
export const PRIVATE_CHANNELS: readonly string[] = ['account', 'positions', 'orders']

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
  /** 设一个币种的权益；默认推 account 频道。 */
  setBalance(ccy: string, eq: string, options?: PushOptions): void
  /** 新增 / 更新持仓；pos 为 0 表示平掉。默认推 positions 频道。 */
  setPosition(position: Partial<OkxPositionRaw> & { posId: string; instId: string }, options?: PushOptions): void
  /** 在假账户里放一张委托（像是用户在网页端或别的程序下的）。默认推 orders 频道。 */
  placeOrder(order: Partial<OkxOrderRaw> & { ordId: string; instId: string }, options?: PushOptions): OkxOrderRaw
  /** 成交（部分或全部）：更新委托、记一笔成交；默认推 orders 频道（带这一笔的成交字段）。 */
  fill(
    ordId: string,
    fill: { tradeId: string; px: string; sz: string; execType?: 'T' | 'M' },
    options?: PushOptions,
  ): OkxFillRaw
  cancel(ordId: string, options?: PushOptions): void
  /**
   * 放一笔持仓和一张挂单，e2e 与台账接入的测试用（#1459）：BTC-USDT-SWAP 多 3 张（面值 0.01，即 0.03 BTC；均价 60000，持仓号 P-SEED），
   * 同品种一张限价买单 2 张 @59000（委托号 O-SEED，tag 不是我们的）。没有成交记录，所以台账那边要用对账补齐成交才推得出这笔持仓。
   * 默认不推（连上之前放，连上以后读全量读到）。
   */
  seedHolding(options?: PushOptions): void
  /** 服务端所有已知的成交（按 billId 升序），测试拿它当「该有的」标准答案。 */
  allFills(): readonly OkxFillRaw[]
}

export type FakeAccountHooks = {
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

export function createFakeAccount(hooks: FakeAccountHooks) {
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

  function verifyRest(method: string, url: string, headers: IncomingHttpHeaders, path: string): Verdict {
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
    if (!same(header('ok-access-sign'), sign(credentials.apiSecret, stamp + method + url)))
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

  /** 不是私有路径返回 null（交给公开行情的路由）。 */
  function rest(
    method: string,
    requestUrl: string,
    headers: IncomingHttpHeaders,
  ): { status: number; text: string } | null {
    const url = new URL(requestUrl, 'http://fake')
    if (!url.pathname.startsWith('/api/v5/account/') && !url.pathname.startsWith('/api/v5/trade/')) return null
    // 只收 GET：任何写请求都是服务里出了不该有的代码。
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 假上游的回包，模拟交易所的原话
    if (method !== 'GET') return { status: 405, text: body('50405', 'fake okx 是只读的，不收写请求') }
    const verdict = verifyRest(method, requestUrl, headers, url.pathname)
    if (!verdict.ok) {
      counts.restRejected += 1
      return { status: verdict.status, text: body(verdict.code, verdict.msg) }
    }
    counts.restOk += 1
    const query = Object.fromEntries(url.searchParams)
    const ok = (data: unknown[]) => ({ status: 200, text: body('0', '', data) })
    switch (url.pathname) {
      case '/api/v5/account/config':
        return ok([config])
      case '/api/v5/account/balance':
        return ok([balanceFrame([...balances.values()])])
      case '/api/v5/account/positions':
        return ok([...positions.values()].filter((item) => Number(item.pos) !== 0))
      case '/api/v5/trade/orders-pending':
        return ok([...orders.values()].filter(isOpen).reverse())
      case '/api/v5/trade/orders-history': {
        const type = query.instType
        return ok(
          [...orders.values()]
            .filter((item) => !isOpen(item) && (type === undefined || typeOf(item.instId) === type))
            .sort((a, b) => Number(b.uTime) - Number(a.uTime))
            .slice(0, Math.min(Number(query.limit ?? 100), 100)),
        )
      }
      case '/api/v5/trade/fills': {
        const after = query.after === undefined ? Number.POSITIVE_INFINITY : Number(query.after)
        return ok(
          [...fills]
            .reverse()
            .filter((item) => Number(item.billId) < after)
            .slice(0, Math.min(Number(query.limit ?? 100), 100)),
        )
      }
      default:
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 假上游的回包，模拟交易所的原话
        return { status: 200, text: body('50404', `fake okx 没有 ${url.pathname}`) }
    }
  }

  // ---- 状态变化与推送 ----

  const maybePush = (channel: PrivateChannel, data: unknown[], options: PushOptions | undefined) => {
    if (options?.push !== false) hooks.push(channel, data)
  }

  const api: FakeAccount = {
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
      const next = detail(ccy, eq)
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
        execType: input.execType ?? 'T',
        feeCcy: 'USDT',
        fee: '-0.1',
        ts: stamp,
      }
      fills.push(record)
      maybePush(
        'orders',
        [
          {
            ...updated,
            tradeId: input.tradeId,
            fillPx: input.px,
            fillSz: input.sz,
            fillTime: stamp,
            fillFee: record.fee,
            fillFeeCcy: record.feeCcy,
            execType: record.execType,
          },
        ],
        options,
      )
      return record
    },
    cancel(ordId, options) {
      const order = orders.get(ordId)
      if (!order) throw new Error(`假 OKX 没有委托 ${ordId}`)
      const updated = { ...order, state: 'canceled', uTime: String(tick()) }
      orders.set(ordId, updated)
      maybePush('orders', [updated], options)
    },
    allFills: () => fills,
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
