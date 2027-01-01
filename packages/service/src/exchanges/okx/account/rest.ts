// SPDX-License-Identifier: AGPL-3.0-only
import { RestClient } from 'okx-api'
import type { Network } from '../../../network/network.ts'
import { createRatePacer } from '../../rate-rules.ts'
import { OKX_RULES, type OkxRead } from '../rules.ts'
import { redact, type OkxCredentials } from './credentials.ts'
import type {
  OkxAccountConfigRaw,
  OkxBalanceRaw,
  OkxBillRaw,
  OkxFillRaw,
  OkxOrderRaw,
  OkxPendingAlgoRaw,
  OkxPositionRaw,
} from './types.ts'

// OKX 账户的 REST 只经这里出去（okx-api 只在 rest.ts 与 stream.ts 里引用，依赖规则 okx-api-behind-interface），而且只有读：
// 账户配置、余额、持仓、在途委托、近期委托、近期成交，对应 okx-api@3.2.6 的 getAccountConfiguration / getBalance / getPositions /
// getOrderList / getOrderHistory / getFills（/api/v5/account/config、/account/balance、/account/positions、/trade/orders-pending、
// /trade/orders-history、/trade/fills，都是 GET），2026-10-20 读。这一票没有任何写接口：下单、撤单、改单、改持仓模式、设杠杆一个都没有
// （okx/account/no-orders.test.ts 读源码守着，假 OKX 的测试再确认它只收到 GET）。
//
// 密钥只在这里的 RestClient 里。okx-api 在请求没拿到响应（超时、断网）时会把 axios 的原始错误对象抛出来，那个对象的 config.headers
// 里就是 OK-ACCESS-KEY、签名和口令；所以所有失败都在这里换成只含 OKX 错误码与简短说明的 OkxApiError，原始错误对象不往外传。

export type OkxReads = {
  config(): Promise<OkxAccountConfigRaw[]>
  balance(): Promise<OkxBalanceRaw[]>
  positions(): Promise<OkxPositionRaw[]>
  /** 在途的委托（OKX 一次最多 100 条，够用；超过的下次推送会补上）。 */
  /** 在途委托，最新的在前；after：只要委托号比它旧的（一页最多 PENDING_PAGE 张）。 */
  pendingOrders(after?: string): Promise<OkxOrderRaw[]>
  /** 在途的计划、止盈止损单；ordType 可以逗号连着写 conditional,oco。 */
  pendingAlgos(ordType: string, after?: string): Promise<OkxPendingAlgoRaw[]>
  /** 近期（7 天内，待核对）已经结束的委托，最新的在前，一页 100 张；after：只要委托号比它旧的。 */
  recentOrders(type: 'SPOT' | 'SWAP', after?: string): Promise<OkxOrderRaw[]>
  /** 近期成交，最新的在前；after 是 billId，只要比它更早的。 */
  fills(query: { after?: string; limit: number }): Promise<OkxFillRaw[]>
  /** 账单流水（近 3 个月，type=1 是划转、type=8 是资金费），最新的在前；after 是 billId，begin 是起始毫秒。 */
  bills(query: { type?: '1' | '8'; after?: string; begin?: string; limit: number }): Promise<OkxBillRaw[]>
}

export type OkxPrivateRest = OkxReads & {
  /** 同一组读法，但只记账、不排队：急停用。必填，漏给了编译不过，不会悄悄退回排队的读。 */
  urgent: OkxReads
  /** 断开了：还排着的读不再发出去。 */
  close?(): void
}

export type OkxPrivateRestOptions = {
  credentials: OkxCredentials
  /** demo 带模拟盘请求头（x-simulated-trading: 1）；live 不带，连实盘。密钥与环境不符时 OKX 回 50101。 */
  env: 'demo' | 'live'
  /** 连别处（开发 / 测试里的假 OKX）；不给就是 OKX 官方（www.okx.com，模拟盘靠请求头 x-simulated-trading 区分）。 */
  baseUrl?: string
  timeoutMs?: number
  /** 出网代理（#1609）；连官方时经它的 agent。 */
  network?: Network
  /** OKX 说超限、按规则表却还没到（rules.ts 跟真规则对不上）。 */
  onRateMismatch?: (route: string) => void
}

/** 失败的类别：auth 密钥被拒（无效、环境不符、口令错、签名错、IP 不在白名单、权限不够）；rate 被限频；other 其余（含网络）。 */
export type OkxFailureKind = 'auth' | 'rate' | 'other'

/**
 * 给人看的细分（验证接口回给界面的错误类，#1456）：auth 拆成五种，网络（没拿到响应）单列，其余是 other。
 * rejected 是「被拒但说不出更细的原因」（无效的 key、口令错、签名错、冻结……）。
 */
export type OkxFailureCategory =
  | 'rejected'
  | 'permission'
  | 'clock_skew'
  | 'ip_not_allowed'
  | 'env_mismatch'
  | 'network'
  | 'other'

/** 出错指向界面上的哪一处（#1650）：三个密钥框、环境、网络（IP 白名单、地区）；指不到哪一处的是 null。 */
export type OkxFailureField = 'apiKey' | 'apiSecret' | 'passphrase' | 'env' | 'network'

export class OkxApiError extends Error {
  readonly code: string
  readonly kind: OkxFailureKind
  readonly category: OkxFailureCategory
  /** OKX 回的原话（已脱敏），不带我们的中文前缀；界面在认不出这个码时折叠着给人看。 */
  readonly raw: string | undefined
  constructor(code: string, message: string, kind: OkxFailureKind, category?: OkxFailureCategory, raw?: string) {
    super(message)
    this.name = 'OkxApiError'
    this.code = code
    this.kind = kind
    this.category = category ?? (kind === 'auth' ? classifyRejection(code) : 'other')
    this.raw = raw
  }
}

/**
 * 错误码指向哪个输入（#1650）。码与含义同上（待核对）：50111、60005 是 Key；50113、60007、60022 是 Secret；50105、60024 是口令；
 * 50101 是环境；50110 是网络（IP 白名单）；没有网络响应也是网络。时间戳过期、权限不够、冻结指不到某个框。
 */
export function failureField(code: string, category: OkxFailureCategory): OkxFailureField | null {
  switch (code) {
    case '50111':
    case '60005':
      return 'apiKey'
    case '50113':
    case '60007':
    case '60022':
      return 'apiSecret'
    case '50105':
    case '60024':
      return 'passphrase'
    case '50101':
      return 'env'
    case '50110':
      return 'network'
    default:
      return category === 'network' ? 'network' : null
  }
}

/**
 * 属于密钥被拒的 OKX 错误码（REST 的 501xx、WebSocket 登录的 600xx）。出处是记忆里的 OKX 文档错误码表，待核对；
 * 不在表里的错误码一律当 other（显示 OKX 的原话），宁可少认一个也不把网络问题说成「密钥被拒」。
 */
const AUTH_CODES = new Set([
  '50100', // API 被冻结
  '50101', // 密钥与当前环境不符（实盘密钥连模拟盘，或反过来）
  '50102', // 时间戳过期
  '50103',
  '50104',
  '50105', // 口令不对
  '50106',
  '50107',
  '50108',
  '50109',
  '50110', // IP 不在白名单
  '50111', // 无效的 OK-ACCESS-KEY
  '50112',
  '50113', // 签名无效
  '50114',
  '50030', // 没有调用这个接口的权限（权限不够；待核对）
  '60005', // WebSocket：无效的 apiKey
  '60006', // WebSocket：时间戳过期
  '60007', // WebSocket：签名无效
  '60009', // WebSocket：登录失败
  '60022', // WebSocket：签名错
  '60024', // WebSocket：口令错
  '60026',
])
const RATE_CODES = new Set(['50011', '50013', '50061'])

/**
 * 被拒的原因再分类。码与含义同上，来自记忆里的 OKX 文档错误码表，**待核对**（假 OKX 能复现每一类，实机的码和文案要对着官方文档与真实响应再看）：
 * 50101 环境不符；50102、60006 时间戳过期（本机时间不对）；50110 IP 不在白名单；50030 没有这个接口的权限。其余被拒的都是 rejected。
 */
export function classifyRejection(code: string): OkxFailureCategory {
  switch (code) {
    case '50101':
      return 'env_mismatch'
    case '50102':
    case '60006':
      return 'clock_skew'
    case '50110':
      return 'ip_not_allowed'
    case '50030':
      return 'permission'
    default:
      return 'rejected'
  }
}

/** 确实是「太快了」；50013 是 OKX 自己忙，不算。 */
export const isRateLimited = (code: string) => code === '50011' || code === '50061'

export function classifyFailure(code: string): OkxFailureKind {
  if (AUTH_CODES.has(code)) return 'auth'
  if (RATE_CODES.has(code)) return 'rate'
  return 'other'
}

/** okx-api 抛出来的东西五花八门（响应体对象、字符串、axios 的原始错误）：统一成不含密钥的 OkxApiError。 */
export function sanitizeFailure(error: unknown, credentials: OkxCredentials): OkxApiError {
  if (error instanceof OkxApiError) return error
  if (error && typeof error === 'object') {
    const { code, msg } = error as { code?: unknown; msg?: unknown }
    // OKX 的响应体：{ code: '50111', msg: 'Invalid OK-ACCESS-KEY', data: [] }。
    if (typeof code === 'string' && typeof msg === 'string')
      return new OkxApiError(
        code,
        `OKX 返回错误 ${code}：${redact(msg, credentials)}`,
        classifyFailure(code),
        undefined,
        redact(msg, credentials),
      )
    // axios 的原始错误对象（没拿到响应）：只取它的 code（ECONNREFUSED、ECONNABORTED……），不取 message、config、request。
    const network = (error as { code?: unknown; isAxiosError?: unknown }).code
    if (typeof network === 'string' && /^[A-Z_]{3,32}$/.test(network))
      return new OkxApiError(network, `连不上 OKX（${network}）`, 'other', 'network')
  }
  if (typeof error === 'string')
    return new OkxApiError('unknown', `OKX 请求失败：${redact(error, credentials).slice(0, 200)}`, 'other')
  return new OkxApiError('unknown', 'OKX 请求失败', 'other')
}

/** orders-pending、orders-algo-pending 一页最多给几张（OKX v5 文档：Maximum 100, default 100）。 */
export const PENDING_PAGE = 100

/** 请求超时的默认值（毫秒）：沿用本文件原来的数，下单的请求超时也是它（#407 第 4 条不另设数字）。 */
export const DEFAULT_TIMEOUT_MS = 15_000

/**
 * okx-api 的 RestClient 的构造参数（签名用的密钥、模拟盘请求头、超时、出网代理都在这里配好）：账户只读的 createOkxPrivateRest 与交易的 trade/rest.ts 共用这一份，
 * 不另写第二套（#407 第 2 条）。密钥只进这个客户端。
 */
export function restClientArgs(options: OkxPrivateRestOptions): ConstructorParameters<typeof RestClient> {
  const { credentials } = options
  return [
    {
      apiKey: credentials.apiKey,
      apiSecret: credentials.apiSecret,
      apiPass: credentials.passphrase,
      demoTrading: options.env === 'demo',
      ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    },
    // 连本机假服务时不走代理；连官方时经出口的 agent，axios 自己的环境变量代理关掉（同 ../rest.ts）。
    {
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(options.baseUrl ? { proxy: false as const } : {}),
      ...(!options.baseUrl && options.network ? { proxy: false as const, httpsAgent: options.network.agent } : {}),
    },
  ]
}

export function createOkxPrivateRest(options: OkxPrivateRestOptions): OkxPrivateRest {
  const { credentials } = options
  const client = new RestClient(...restClientArgs(options))
  const closed = new AbortController()
  const pace = createRatePacer(OKX_RULES[options.env], {
    signal: closed.signal,
    isLimited: (error) => error instanceof OkxApiError && isRateLimited(error.code),
    onMismatch: options.onRateMismatch,
  })
  const reads = (urgent: boolean): OkxReads => {
    const get = <T>(path: OkxRead, run: () => Promise<unknown>): Promise<T> =>
      pace(
        `GET /api/v5/${path}`,
        () => run().catch((error: unknown) => Promise.reject(sanitizeFailure(error, credentials))) as Promise<T>,
        { urgent },
      )
    const older = (after?: string) => (after === undefined ? {} : { after })
    return {
      config: () => get('account/config', () => client.getAccountConfiguration()),
      balance: () => get('account/balance', () => client.getBalance()),
      positions: () => get('account/positions', () => client.getPositions()),
      // 不带 instType 就是所有产品类型的在途委托；okx-api 的类型把 instType 写成必填，这里按文档不传。
      pendingOrders: (after) => get('trade/orders-pending', () => client.getOrderList(older(after) as never)),
      pendingAlgos: (ordType, after) =>
        get('trade/orders-algo-pending', () => client.getAlgoOrderList({ ordType, ...older(after) } as never)),
      recentOrders: (type, after) =>
        get('trade/orders-history', () => client.getOrderHistory({ instType: type, limit: '100', ...older(after) })),
      fills: ({ after, limit }) => get('trade/fills', () => client.getFills({ limit: String(limit), ...older(after) })),
      bills: ({ type, after, begin, limit }) =>
        get('account/bills-archive', () =>
          client.getBillsArchive({
            ...(type ? { type } : {}),
            ...(begin ? { begin } : {}),
            limit: String(limit),
            ...older(after),
          }),
        ),
    }
  }
  return { ...reads(false), urgent: reads(true), close: () => closed.abort() }
}
