// SPDX-License-Identifier: AGPL-3.0-only
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { readUtaSnapshot } from './uta.ts'

// 仅模拟 UTA 的进程边界，测试不启动程序，不访问账户。
const run = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFile: run }))

type Reply = (error: Error | null, stdout: string, stderr?: string) => void
const keys = { accessKey: 'test-only-access', secretKey: 'test-only-secret' }
const at = Date.UTC(2026, 11, 22, 16)
const cash = [{ asset: 'USD', cash: '50.01', available: '30.02' }]
const positions = [{ asset: 'AAPL.US', unit: 'shares', quantity: '0.00000000000000012345', available: null }]
const order = (symbol: string, state: string) => ({
  reference: { symbol, id: '9876543210987654321' },
  side: 'buy',
  state,
  native_state: 'NewStatus',
  native_order_type: 'LO',
  quantity: '4',
  unit: 'shares',
  price: '9.9',
  filled_quantity: '2',
  filled_unit: 'shares',
  average_fill_price: null,
})
function replies(data: (args: string[]) => unknown) {
  run.mockImplementation((_bin: string, args: string[], _options: unknown, done: Reply) => {
    done(null, JSON.stringify({ ok: true, profile: 'bit', data: data(args) }))
  })
}

describe('UTA 的 BIT 账户只读入口', () => {
  beforeEach(() => {
    vi.stubEnv('KATANA_UTA_BIN', undefined)
    vi.stubEnv('BITSTOCK_ALLOW_LIVE_TRADING', 'true')
    vi.stubEnv('BITSTOCK_MAX_QTY', '100')
    vi.stubEnv('UNRELATED_TEST_TOKEN', 'not-for-uta')
    vi.spyOn(Date, 'now').mockReturnValue(at)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    run.mockReset()
  })

  it('只发四类读命令，密钥只在子进程环境中，按持仓、委托和指定品种去重查历史', async () => {
    const bin = resolve('tools', 'uta test.exe')
    vi.stubEnv('KATANA_UTA_BIN', bin)
    replies((args) => {
      switch (args[2]) {
        case 'balance':
          return cash
        case 'holdings':
          return positions
        case 'open-orders':
          return { orders: [order('MSFT.US', 'open')], next_after_id: null }
        case 'order-history':
          return [order(args[4], 'filled')]
      }
    })
    const data = await readUtaSnapshot(keys, { history: { symbols: ['AAPL.BIT', 'BRK.B', 'BRK.B.US'] } })
    expect(data).toMatchObject({
      at,
      cash: '50.01',
      available: '30.02',
      positions: [{ symbol: 'AAPL.US', qty: '0.00000000000000012345', available: null, avgPrice: null }],
    })
    expect(data.orders).toHaveLength(3)
    expect(data.orders.find((item) => item.symbol === 'MSFT.US')).toMatchObject({
      id: '9876543210987654321',
      state: 'filled',
      type: 'limit',
      filledQty: '2',
      avgPrice: null,
    })
    expect(data.orders[0].createdAt).toBeNull()
    expect(data.equityUsd).toBeNull()
    expect(data.fills).toBeUndefined()
    expect(run).toHaveBeenCalledTimes(6)
    for (const [program, args, options] of run.mock.calls) {
      expect(program).toBe(bin)
      expect(args.slice(0, 2)).toEqual(['--profile', 'bit'])
      expect(['balance', 'holdings', 'open-orders', 'order-history']).toContain(args[2])
      expect(options).toMatchObject({ shell: false, windowsHide: true })
      expect(options.env).toMatchObject({ BITSTOCK_ACCESS_KEY: keys.accessKey, BITSTOCK_SECRET_KEY: keys.secretKey })
      expect(options.env).not.toHaveProperty('BITSTOCK_ALLOW_LIVE_TRADING')
      expect(options.env).not.toHaveProperty('BITSTOCK_MAX_QTY')
      expect(options.env).not.toHaveProperty('UNRELATED_TEST_TOKEN')
      expect(args.join(' ')).not.toContain(keys.accessKey)
      expect(args.join(' ')).not.toContain(keys.secretKey)
    }
    const history = run.mock.calls.filter(([, args]) => args[2] === 'order-history').map(([, args]) => args.slice(3))
    expect(history).toEqual(
      expect.arrayContaining(
        ['AAPL.US', 'BRK.B.US', 'MSFT.US'].map((symbol) => [
          '--symbol',
          symbol,
          '--start-at',
          String(at / 1000 - 86400),
          '--end-at',
          String(at / 1000),
        ]),
      ),
    )
  })

  it('空仓与无挂单时保留空快照，不猜品种或权益', async () => {
    replies((args) =>
      args[2] === 'balance' ? cash : args[2] === 'holdings' ? [] : { orders: [], next_after_id: null },
    )
    const data = await readUtaSnapshot(keys, { history: { symbols: [] } })
    expect(data).toMatchObject({ cash: '50.01', orders: [], positions: [], equityUsd: null })
    expect(run).toHaveBeenCalledTimes(3)
    expect(run.mock.calls[0][0]).toBe('uta')
  })

  it('拒绝相对程序路径、非法品种、反向时间区间或已取消的请求', async () => {
    await expect(readUtaSnapshot(keys, { bin: 'relative/uta' })).rejects.toThrow()
    await expect(readUtaSnapshot(keys, { history: { symbols: ['--submit'] } })).rejects.toThrow()
    await expect(readUtaSnapshot(keys, { history: { symbols: [], startAt: 10, endAt: 9 } })).rejects.toThrow()
    await expect(readUtaSnapshot(keys, { signal: AbortSignal.abort() })).rejects.toThrow()
    expect(run).not.toHaveBeenCalled()
  })

  it('拒绝非 BIT、格式损坏或进程失败的回复，不回显上游文本、密钥和持仓', async () => {
    for (const [error, stdout] of [
      [null, JSON.stringify({ ok: true, profile: 'okx_live', data: cash })],
      [null, JSON.stringify({ ok: false, error: { message: keys.secretKey } })],
      [null, 'not JSON ' + keys.accessKey],
      [new Error(keys.secretKey), ''],
    ] as const) {
      run.mockImplementation((_bin: string, _args: string[], _opts: unknown, done: Reply) =>
        done(error, stdout, keys.accessKey),
      )
      await expect(readUtaSnapshot(keys)).rejects.toThrow(/^UTA BIT [a-z ]+$/)
    }
  })
})
