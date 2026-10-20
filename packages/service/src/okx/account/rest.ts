import { RestClient } from 'okx-api'
import { redact, type OkxCredentials } from './credentials.ts'
import type { OkxAccountConfigRaw, OkxBalanceRaw, OkxFillRaw, OkxOrderRaw, OkxPositionRaw } from './types.ts'

// OKX 账户的 REST 只经这里出去（okx-api 只在 rest.ts 与 stream.ts 里引用，依赖规则 okx-api-behind-interface），而且只有读：
// 账户配置、余额、持仓、在途委托、近期委托、近期成交，对应 okx-api@3.2.6 的 getAccountConfiguration / getBalance / getPositions /
// getOrderList / getOrderHistory / getFills（/api/v5/account/config、/account/balance、/account/positions、/trade/orders-pending、
// /trade/orders-history、/trade/fills，都是 GET），2026-10-20 读。这一票没有任何写接口：下单、撤单、改单、改持仓模式、设杠杆一个都没有
// （okx/account/no-orders.test.ts 读源码守着，假 OKX 的测试再确认它只收到 GET）。
//
// 密钥只在这里的 RestClient 里。okx-api 在请求没拿到响应（超时、断网）时会把 axios 的原始错误对象抛出来，那个对象的 config.headers
// 里就是 OK-ACCESS-KEY、签名和口令；所以所有失败都在这里换成只含 OKX 错误码与简短说明的 OkxApiError，原始错误对象不往外传。

export type OkxPrivateRest = {
  config(): Promise<OkxAccountConfigRaw[]>
  balance(): Promise<OkxBalanceRaw[]>
  positions(): Promise<OkxPositionRaw[]>
  /** 在途的委托（OKX 一次最多 100 条，够用；超过的下次推送会补上）。 */
  pendingOrders(): Promise<OkxOrderRaw[]>
  /** 近期（7 天内，待核对）已经结束的委托，最新的在前；instType 是 OKX 的产品类型。 */
  recentOrders(type: 'SPOT' | 'SWAP'): Promise<OkxOrderRaw[]>
  /** 近期成交，最新的在前；after 是 billId，只要比它更早的。 */
  fills(query: { after?: string; limit: number }): Promise<OkxFillRaw[]>
}

export type OkxPrivateRestOptions = {
  credentials: OkxCredentials
  /** 连别处（开发 / 测试里的假 OKX）；不给就是 OKX 官方（www.okx.com，模拟盘靠请求头 x-simulated-trading 区分）。 */
  baseUrl?: string
  timeoutMs?: number
}

/** 失败的类别：auth 密钥被拒（无效、环境不符、口令错、签名错、IP 不在白名单、权限不够）；rate 被限频；other 其余（含网络）。 */
export type OkxFailureKind = 'auth' | 'rate' | 'other'

export class OkxApiError extends Error {
  readonly code: string
  readonly kind: OkxFailureKind
  constructor(code: string, message: string, kind: OkxFailureKind) {
    super(message)
    this.name = 'OkxApiError'
    this.code = code
    this.kind = kind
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
  '60005', // WebSocket：无效的 apiKey
  '60006', // WebSocket：时间戳过期
  '60007', // WebSocket：签名无效
  '60009', // WebSocket：登录失败
  '60022', // WebSocket：签名错
  '60024', // WebSocket：口令错
  '60026',
])
const RATE_CODES = new Set(['50011', '50013', '50061'])

export const isAuthCode = (code: string) => AUTH_CODES.has(code)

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
      return new OkxApiError(code, `OKX 返回错误 ${code}：${redact(msg, credentials)}`, classifyFailure(code))
    // axios 的原始错误对象（没拿到响应）：只取它的 code（ECONNREFUSED、ECONNABORTED……），不取 message、config、request。
    const network = (error as { code?: unknown; isAxiosError?: unknown }).code
    if (typeof network === 'string' && /^[A-Z_]{3,32}$/.test(network))
      return new OkxApiError(network, `连不上 OKX（${network}）`, 'other')
  }
  if (typeof error === 'string')
    return new OkxApiError('unknown', `OKX 请求失败：${redact(error, credentials).slice(0, 200)}`, 'other')
  return new OkxApiError('unknown', 'OKX 请求失败', 'other')
}

export function createOkxPrivateRest(options: OkxPrivateRestOptions): OkxPrivateRest {
  const { credentials } = options
  const client = new RestClient(
    {
      apiKey: credentials.apiKey,
      apiSecret: credentials.apiSecret,
      apiPass: credentials.passphrase,
      // 只连模拟盘：请求头带 x-simulated-trading: 1，实盘密钥会被 OKX 拒绝（50101）。实盘账户的接入是另一张票。
      demoTrading: true,
      ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    },
    // 连本机假服务时不走环境里的代理；连官方时照环境。
    { timeout: options.timeoutMs ?? 15_000, ...(options.baseUrl ? { proxy: false as const } : {}) },
  )
  const guard = <T>(run: () => Promise<T>): Promise<T> =>
    run().catch((error: unknown) => Promise.reject(sanitizeFailure(error, credentials)))

  return {
    config: () => guard(() => client.getAccountConfiguration()) as Promise<OkxAccountConfigRaw[]>,
    balance: () => guard(() => client.getBalance()) as Promise<OkxBalanceRaw[]>,
    positions: () => guard(() => client.getPositions()) as Promise<OkxPositionRaw[]>,
    // 不带 instType 就是所有产品类型的在途委托；okx-api 的类型把 instType 写成必填，这里按文档不传。
    pendingOrders: () => guard(() => client.getOrderList({} as never)) as Promise<OkxOrderRaw[]>,
    recentOrders: (type) =>
      guard(() => client.getOrderHistory({ instType: type, limit: '100' })) as Promise<OkxOrderRaw[]>,
    fills: ({ after, limit }) =>
      guard(() => client.getFills({ limit: String(limit), ...(after === undefined ? {} : { after }) })) as Promise<
        OkxFillRaw[]
      >,
  }
}
