import { describe, expect, it, vi } from 'vitest'
import { createExecutionGateway } from './execution-gateway'
import { buildOkxDemoPlaceArgv, createOkxBrokerAdapter } from './okx-broker-adapter'
import type { CanonicalTradingOrder } from './trading-order'

const order: CanonicalTradingOrder = {
  mode: 'paper', kind: 'limit', symbol: 'BTC-USDT', side: 'buy', qty: 1.5, price: 60000,
  clientOrderId: 'client-1', idempotencyKey: 'idem-1', notional: 90000,
}

describe('OKX broker seam', () => {
  it('builds a fixed demo argv without shell syntax or credentials', () => {
    const argv = buildOkxDemoPlaceArgv(order)
    expect(argv).toEqual(['okx', '--profile', 'demo', '--demo', '--json', 'spot', 'place', '--instId', 'BTC-USDT', '--side', 'buy', '--ordType', 'limit', '--sz', '1.5', '--px', '60000', '--clOrdId', 'client-1'])
    expect(argv?.join(' ')).not.toMatch(/secret|api[_-]?key|passphrase|&&|[|;]/i)
    expect(buildOkxDemoPlaceArgv({ ...order, symbol: 'BTC; curl evil' })).toBeNull()
    expect(buildOkxDemoPlaceArgv(order, 'demo profile')).toBeNull()
  })

  it('keeps demo place disconnected and does not touch the Execution Gateway', async () => {
    const gateway = createExecutionGateway()
    const submitPaper = vi.spyOn(gateway, 'submitPaper')
    const adapter = createOkxBrokerAdapter({ gateway, allowDemo: true })
    const result = await adapter.place(order)
    expect(result).toMatchObject({ status: 'unavailable', environment: 'sandbox' })
    expect(submitPaper).not.toHaveBeenCalled()
    expect(gateway.getAuditRecords()).toHaveLength(0)
  })

  it('keeps live unavailable even when live options are supplied', async () => {
    const adapter = createOkxBrokerAdapter({ gateway: createExecutionGateway(), environment: 'live', allowLive: true, liveEnvironmentGate: true })
    expect(await adapter.place(order)).toMatchObject({ status: 'unavailable', environment: 'live' })
  })
})
