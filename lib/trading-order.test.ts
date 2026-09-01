import { describe, expect, it, vi } from 'vitest'
import { createExecutionGateway } from './execution-gateway'
import {
  createTradingOrderService,
  type TradingRequestContext,
} from './trading-order'

const context: TradingRequestContext = {
  actorId: 'operator-1',
  permissions: ['trade'],
  humanConfirmed: false,
  trustedAuthorization: false,
  requestId: 'request-1',
}

const limitOrder = {
  mode: 'paper',
  kind: 'limit',
  symbol: 'AAPL',
  side: 'buy',
  qty: 2,
  price: 100,
  clientOrderId: 'client-1',
  idempotencyKey: 'idem-1',
}

describe('server trading order contract', () => {
  it('is locked by default, then admits an explicit paper dry-run through the gateway', async () => {
    const gateway = createExecutionGateway()
    const dryRun = vi.fn((order) => ({
      simulationId: `sim:${order.clientOrderId}`,
      status: 'admitted_for_simulation' as const,
      mode: 'paper' as const,
      clientOrderId: order.clientOrderId,
    }))
    const service = createTradingOrderService({ gateway, paperAdapter: { dryRun } })

    expect((await service.submit(limitOrder, context))).toMatchObject({ status: 'rejected', code: 'TRADING_LOCKED' })
    gateway.unlock()
    const result = await service.submit(limitOrder, context)
    expect(result).toMatchObject({ status: 'dry_run', mode: 'paper', simulation: { status: 'admitted_for_simulation' } })
    expect(dryRun).toHaveBeenCalledTimes(1)
    expect(gateway.getAuditRecords()[0]).toMatchObject({ source: 'server_api', metadata: { clientOrderId: 'client-1', idempotencyKey: 'idem-1' } })
  })

  it('deduplicates the same actor/mode/idempotency key and rejects payload reuse', async () => {
    const gateway = createExecutionGateway()
    gateway.unlock()
    const dryRun = vi.fn((order) => ({ simulationId: 'sim-1', status: 'admitted_for_simulation' as const, mode: 'paper' as const, clientOrderId: order.clientOrderId }))
    const service = createTradingOrderService({ gateway, paperAdapter: { dryRun } })

    const first = await service.submit(limitOrder, context)
    const second = await service.submit(limitOrder, { ...context, requestId: 'request-2' })
    const conflict = await service.submit({ ...limitOrder, qty: 3 }, context)
    expect(first.status).toBe('dry_run')
    expect(second).toMatchObject({ status: 'dry_run', idempotent: true })
    expect(conflict).toMatchObject({ status: 'rejected', code: 'IDEMPOTENCY_CONFLICT' })
    expect(dryRun).toHaveBeenCalledTimes(1)
    expect(gateway.getAuditRecords()).toHaveLength(1)
  })

  it('rejects unknown credential fields, malformed orders, and server quantity/notional limits', async () => {
    const gateway = createExecutionGateway()
    gateway.unlock()
    const service = createTradingOrderService({ gateway, config: { maxQty: 2, maxNotional: 100 } })

    expect(await service.submit({ ...limitOrder, password: 'secret' }, context)).toMatchObject({ status: 'rejected', code: 'INVALID_REQUEST' })
    expect(await service.submit({ ...limitOrder, qty: 3, idempotencyKey: 'idem-2', clientOrderId: 'client-2' }, context)).toMatchObject({ status: 'rejected', code: 'LIMIT_EXCEEDED' })
    expect(await service.submit({ ...limitOrder, price: 101, idempotencyKey: 'idem-3', clientOrderId: 'client-3' }, context)).toMatchObject({ status: 'rejected', code: 'LIMIT_EXCEEDED' })
  })

  it('keeps live fail-closed even when the environment gates and human context are supplied', async () => {
    const gateway = createExecutionGateway()
    const liveAdapter = vi.fn()
    const service = createTradingOrderService({
      gateway,
      liveAdapter: { placeOrder: liveAdapter },
      config: { executionMode: 'live', liveEnabled: true },
      accountAuthority: { accountType: 'live', canTrade: () => true },
    })
    const result = await service.submit({ ...limitOrder, mode: 'live' }, {
      ...context,
      trustedAuthorization: true,
      humanConfirmed: true,
    })
    expect(result).toMatchObject({ status: 'rejected', code: 'TRADING_LOCKED' })
    expect(liveAdapter).not.toHaveBeenCalled()
  })

  it('kill switch takes precedence over paper simulation', async () => {
    const gateway = createExecutionGateway()
    gateway.unlock()
    const service = createTradingOrderService({ gateway, config: { killSwitch: true } })
    expect(await service.submit(limitOrder, context)).toMatchObject({ status: 'rejected', code: 'KILL_SWITCH' })
  })
})
