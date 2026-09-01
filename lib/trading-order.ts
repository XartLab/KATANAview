import {
  createInMemoryTestOrderRepository,
  type TradingOrderRepository,
} from './trading-order-repository'
import type {
  ExecutionAuditMetadata,
  ExecutionGateway,
  PaperExecutionAdmission,
} from './execution-gateway'
import type { OrderIntent } from './risk-gate'

export type TradingOrderMode = 'paper' | 'live'
export type TradingPermission = 'read' | 'trade'
export type TradingOrderKind = 'market' | 'limit'

export type TradingOrderRequest = {
  mode?: TradingOrderMode
  kind: TradingOrderKind
  symbol: string
  side: 'buy' | 'sell'
  qty: number
  price?: number
  clientOrderId: string
  idempotencyKey: string
}

/** Context must be produced by trusted server authentication, never by the JSON body. */
export type TradingRequestContext = {
  actorId: string
  accountId?: string
  permissions: readonly TradingPermission[]
  humanConfirmed: boolean
  trustedAuthorization: boolean
  requestId: string
}

export type TradingAccountAuthority = {
  accountType: TradingOrderMode
  accountId?: string
  canTrade: (context: TradingRequestContext) => boolean
}

export type CanonicalTradingOrder = TradingOrderRequest & {
  mode: TradingOrderMode
  notional: number | null
}

/** A dry-run receipt is never an order, fill, position, or account mutation. */
export type PaperDryRunReceipt = {
  simulationId: string
  status: 'admitted_for_simulation'
  mode: 'paper'
  clientOrderId: string
}

export type LiveOrderReceipt = never

export type PaperOrderAdapter = {
  dryRun: (order: CanonicalTradingOrder) => Promise<PaperDryRunReceipt> | PaperDryRunReceipt
}

/** Disconnected server seam: this adapter must never receive credentials from the API. */
export type LiveOrderAdapter = {
  placeOrder: (order: CanonicalTradingOrder) => Promise<LiveOrderReceipt> | LiveOrderReceipt
}

export type TradingOrderConfig = {
  executionMode: TradingOrderMode
  liveEnabled: boolean
  killSwitch: boolean
  maxQty: number
  maxNotional: number
}

export type TradingOrderRejection = {
  status: 'rejected'
  mode: TradingOrderMode
  clientOrderId?: string
  idempotent: false
  code:
    | 'PERSISTENCE_UNAVAILABLE'
    | 'INVALID_REQUEST'
    | 'KILL_SWITCH'
    | 'PERMISSION_REQUIRED'
    | 'ACCOUNT_MISMATCH'
    | 'TRADING_LOCKED'
    | 'LIVE_DISABLED'
    | 'LIVE_CONFIRMATION_REQUIRED'
    | 'LIVE_AUTHORIZATION_REQUIRED'
    | 'LIVE_ADAPTER_UNAVAILABLE'
    | 'LIMIT_EXCEEDED'
    | 'IDEMPOTENCY_CONFLICT'
    | 'GATEWAY_REJECTED'
  reason: string
}

export type TradingOrderDryRun = {
  status: 'dry_run'
  mode: 'paper'
  clientOrderId: string
  idempotent: boolean
  simulation: PaperDryRunReceipt
  audit: {
    actorId: string
    requestId: string
    idempotencyKey: string
  }
}

export type TradingOrderResult = TradingOrderDryRun | TradingOrderRejection

const DEFAULT_MAX_QTY = 100_000
const DEFAULT_MAX_NOTIONAL = 1_000_000
export const MAX_BODY_BYTES = 64_000
const ORDER_KEYS = new Set(['mode', 'kind', 'symbol', 'side', 'qty', 'price', 'clientOrderId', 'idempotencyKey'])
const CLIENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/
const SYMBOL_PATTERN = /^[A-Za-z0-9._:/-]{1,64}$/

function envFlag(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true' || value?.toLowerCase() === 'on'
}

function positiveEnv(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function loadTradingOrderConfig(env: NodeJS.ProcessEnv = process.env): TradingOrderConfig {
  const executionMode: TradingOrderMode = env.TRADING_EXECUTION_MODE?.toLowerCase() === 'live' ? 'live' : 'paper'
  return {
    executionMode,
    liveEnabled: envFlag(env.TRADING_LIVE_ENABLED),
    killSwitch: envFlag(env.TRADING_KILL_SWITCH),
    maxQty: positiveEnv(env.TRADING_MAX_ORDER_QTY, DEFAULT_MAX_QTY),
    maxNotional: positiveEnv(env.TRADING_MAX_ORDER_NOTIONAL, DEFAULT_MAX_NOTIONAL),
  }
}

export function createPaperFixtureAdapter(): PaperOrderAdapter {
  return {
    dryRun: (order) => ({
      simulationId: `paper-sim:${order.clientOrderId}`,
      status: 'admitted_for_simulation',
      mode: 'paper',
      clientOrderId: order.clientOrderId,
    }),
  }
}

export function createDisconnectedLiveAdapter(): LiveOrderAdapter {
  return {
    placeOrder: () => {
      throw new Error('live adapter is intentionally disconnected')
    },
  }
}

export function createPaperAccountAuthority(): TradingAccountAuthority {
  return {
    accountType: 'paper',
    accountId: 'paper',
    canTrade: (context) => context.permissions.includes('trade') &&
      (context.accountId === undefined || context.accountId === 'paper'),
  }
}

function rejected(code: TradingOrderRejection['code'], reason: string, mode: TradingOrderMode, clientOrderId?: string): TradingOrderRejection {
  return { status: 'rejected', mode, clientOrderId, idempotent: false, code, reason }
}

function parseOrderRequest(input: unknown, config: TradingOrderConfig):
  | { ok: true; order: CanonicalTradingOrder }
  | { ok: false; result: TradingOrderRejection } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, result: rejected('INVALID_REQUEST', '订单请求必须是 JSON 对象', 'paper') }
  }
  const record = input as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!ORDER_KEYS.has(key)) return { ok: false, result: rejected('INVALID_REQUEST', '订单请求包含不支持的字段', 'paper') }
  }

  const mode = record.mode === undefined ? 'paper' : record.mode
  const kind = record.kind
  const symbol = record.symbol
  const side = record.side
  const qty = record.qty
  const price = record.price
  const clientOrderId = record.clientOrderId
  const idempotencyKey = record.idempotencyKey
  if (mode !== 'paper' && mode !== 'live') return { ok: false, result: rejected('INVALID_REQUEST', 'mode 必须是 paper 或 live', 'paper') }
  if (kind !== 'market' && kind !== 'limit') return { ok: false, result: rejected('INVALID_REQUEST', 'kind 必须是 market 或 limit', mode) }
  if (typeof symbol !== 'string' || !SYMBOL_PATTERN.test(symbol)) return { ok: false, result: rejected('INVALID_REQUEST', 'symbol 格式无效', mode) }
  if (side !== 'buy' && side !== 'sell') return { ok: false, result: rejected('INVALID_REQUEST', 'side 必须是 buy 或 sell', mode) }
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) return { ok: false, result: rejected('INVALID_REQUEST', 'qty 必须是正数', mode) }
  if (typeof clientOrderId !== 'string' || !CLIENT_ID_PATTERN.test(clientOrderId)) return { ok: false, result: rejected('INVALID_REQUEST', 'clientOrderId 格式无效', mode) }
  if (typeof idempotencyKey !== 'string' || !CLIENT_ID_PATTERN.test(idempotencyKey)) return { ok: false, result: rejected('INVALID_REQUEST', 'idempotencyKey 格式无效', mode, clientOrderId) }
  if (kind === 'limit' && (typeof price !== 'number' || !Number.isFinite(price) || price <= 0)) {
    return { ok: false, result: rejected('INVALID_REQUEST', 'limit order 必须提供正数 price', mode, clientOrderId) }
  }
  if (kind === 'market' && price !== undefined) {
    return { ok: false, result: rejected('INVALID_REQUEST', 'market order 不接受 price', mode, clientOrderId) }
  }
  if (qty > config.maxQty) return { ok: false, result: rejected('LIMIT_EXCEEDED', '订单数量超过服务端上限', mode, clientOrderId) }

  const notional = kind === 'limit' ? qty * (price as number) : null
  if (notional !== null && (!Number.isFinite(notional) || notional > config.maxNotional)) {
    return { ok: false, result: rejected('LIMIT_EXCEEDED', '订单名义金额超过服务端上限', mode, clientOrderId) }
  }
  return {
    ok: true,
    order: {
      mode,
      kind,
      symbol,
      side,
      qty,
      ...(typeof price === 'number' ? { price } : {}),
      clientOrderId,
      idempotencyKey,
      notional,
    },
  }
}

function fingerprint(order: CanonicalTradingOrder): string {
  return JSON.stringify([order.mode, order.kind, order.symbol, order.side, order.qty, order.price ?? null, order.clientOrderId])
}

export type TradingOrderService = {
  submit: (input: unknown, context: TradingRequestContext) => Promise<TradingOrderResult>
  clearIdempotency: () => void
}

export type TradingOrderServiceOptions = {
  gateway: ExecutionGateway
  config?: Partial<TradingOrderConfig>
  paperAdapter?: PaperOrderAdapter
  liveAdapter?: LiveOrderAdapter
  accountAuthority?: TradingAccountAuthority
  repository?: TradingOrderRepository
}

export function createTradingOrderService(options: TradingOrderServiceOptions): TradingOrderService {
  const config = { ...loadTradingOrderConfig(), ...options.config }
  const paperAdapter = options.paperAdapter ?? createPaperFixtureAdapter()
  const accountAuthority = options.accountAuthority ?? createPaperAccountAuthority()
  const repository = options.repository ?? createInMemoryTestOrderRepository()
  return {
    async submit(input, context) {
      const parsed = parseOrderRequest(input, config)
      if (!parsed.ok) return parsed.result
      const order = parsed.order
      if (config.killSwitch) return rejected('KILL_SWITCH', '交易 kill switch 已启用', order.mode, order.clientOrderId)
      if (!context.permissions.includes('trade') || !accountAuthority.canTrade(context)) {
        return rejected('PERMISSION_REQUIRED', '下单需要 trade 权限', order.mode, order.clientOrderId)
      }
      let previous
      try {
        previous = await repository.getIdempotency(context.actorId, order.mode, order.idempotencyKey)
      } catch {
        return rejected('PERSISTENCE_UNAVAILABLE', 'order persistence is unavailable', order.mode, order.clientOrderId)
      }
      if (previous) {
        if (previous.fingerprint !== fingerprint(order)) return rejected('IDEMPOTENCY_CONFLICT', 'idempotencyKey 已用于另一订单', order.mode, order.clientOrderId)
        return { ...previous.result, idempotent: true }
      }
      if (order.mode === 'live' && (config.executionMode !== 'live' || !config.liveEnabled)) {
        return rejected('LIVE_DISABLED', 'live trading requires explicit server environment gates', order.mode, order.clientOrderId)
      }
      if (accountAuthority.accountType !== order.mode) return rejected('ACCOUNT_MISMATCH', '请求账户与权威交易账户不匹配', order.mode, order.clientOrderId)

      const lock = options.gateway.getLockState()
      if (order.mode === 'paper') {
        if (lock.mode !== 'PAPER' || lock.locked) return rejected('TRADING_LOCKED', '交易锁定：paper dry-run 未进入执行账户', order.mode, order.clientOrderId)
        const intent: OrderIntent = {
          kind: order.kind,
          symbol: order.symbol,
          side: order.side,
          qty: order.qty,
          ...(order.price === undefined ? {} : { price: order.price }),
        }
        const metadata: ExecutionAuditMetadata = {
          mode: 'PAPER',
          clientOrderId: order.clientOrderId,
          idempotencyKey: order.idempotencyKey,
          actorId: context.actorId,
          requestId: context.requestId,
        }
        const admission: PaperExecutionAdmission = options.gateway.submitPaper('server_api', intent, metadata)
        if (admission.decision !== 'ADMITTED_FOR_SIMULATION') return rejected('GATEWAY_REJECTED', admission.reason, order.mode, order.clientOrderId)
        try {
          const simulation = await paperAdapter.dryRun(order)
          const result: TradingOrderDryRun = {
            status: 'dry_run', mode: 'paper', clientOrderId: order.clientOrderId,
            idempotent: false, simulation,
            audit: { actorId: context.actorId, requestId: context.requestId, idempotencyKey: order.idempotencyKey },
          }
          try {
            await repository.putIdempotency({
              actorId: context.actorId,
              mode: order.mode,
              idempotencyKey: order.idempotencyKey,
              fingerprint: fingerprint(order),
              result,
              createdAt: new Date().toISOString(),
            })
          } catch {
            return rejected('PERSISTENCE_UNAVAILABLE', 'order persistence is unavailable', order.mode, order.clientOrderId)
          }
          return result
        } catch {
          return rejected('GATEWAY_REJECTED', 'paper simulator 未接受 dry-run', order.mode, order.clientOrderId)
        }
      }
      if (!context.humanConfirmed || !context.permissions.includes('trade')) return rejected('LIVE_CONFIRMATION_REQUIRED', 'live order requires human confirmation and trade permission', order.mode, order.clientOrderId)
      if (lock.mode !== 'LIVE' || lock.locked) return rejected('TRADING_LOCKED', 'live order requires an unlocked LIVE trading lock', order.mode, order.clientOrderId)
      // No live adapter is connected in this release. Keep this branch fail-closed;
      // the seam is intentionally not invoked, so no exchange request can occur.
      return rejected('LIVE_ADAPTER_UNAVAILABLE', 'NOT_CONFIGURED: live adapter is disconnected; no real order was sent', order.mode, order.clientOrderId)
    },
    clearIdempotency: () => { void repository.clear() },
  }
}
