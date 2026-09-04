import { createExecutionGateway } from '@/lib/execution-gateway'
import {
  MAX_BODY_BYTES,
  createTradingOrderService,
  type TradingOrderResult,
} from '@/lib/trading-order'
import { createUnavailableOrderRepository } from '@/lib/trading-order-repository'
import { createFailClosedAuthProvider } from '@/lib/trading-safety'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }
const gateway = createExecutionGateway()
const orderService = createTradingOrderService({ gateway, repository: createUnavailableOrderRepository() })

function statusFor(result: TradingOrderResult): number {
  if (result.status === 'dry_run') return 200
  if (result.code === 'PERSISTENCE_UNAVAILABLE') return 503
  if (result.code === 'PERMISSION_REQUIRED' || result.code === 'LIVE_AUTHORIZATION_REQUIRED' || result.code === 'LIVE_CONFIRMATION_REQUIRED') return 403
  if (result.code === 'LIMIT_EXCEEDED') return 413
  if (result.code === 'TRADING_LOCKED' || result.code === 'KILL_SWITCH') return 409
  return 400
}
const authProvider = createFailClosedAuthProvider()

async function requestContext(request: Request) {
  return authProvider(request)
}

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text()
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return Response.json({ status: 'rejected', code: 'INVALID_REQUEST', reason: 'request body exceeds limit' }, { status: 413, headers: noStore })
  }
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return Response.json({ status: 'rejected', code: 'INVALID_REQUEST', reason: 'invalid JSON' }, { status: 400, headers: noStore })
  }
  const context = await requestContext(request)
  if (!context) {
    return Response.json({ status: 'rejected', code: 'AUTH_UNAVAILABLE', reason: 'server authentication is unavailable' }, { status: 503, headers: noStore })
  }
  const result = await orderService.submit(body, context)
  return Response.json(result, { status: statusFor(result), headers: noStore })
}
