// SPDX-License-Identifier: AGPL-3.0-only
import { createGateway } from '@katanaview/execution'
import { createFakeReplayPort, rawPrint } from '@katanaview/execution/testing'
import { createLedger } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { openTradingStore } from './store.ts'

const ref = 'BTCUSDT-PERP.OKX'
const start = Date.UTC(2026, 11, 27)
type Source = 'paper' | 'tick' | 'bar'

// 同一张买 3 的单，一批两笔各 1，随后再给足量。失败批不应改变下一笔能成交的量。
async function run(source: Source, failAt?: number, resend = true) {
  const store = openTradingStore({ path: ':memory:' })
  const replay = createFakeReplayPort()
  replay.start(1, start)
  replay.barsOnly(ref, source === 'bar')
  let id = 0
  let writes = 0
  let injecting = false
  const boot = async () => {
    const ledger = createLedger({
      open: async () => ({
        ...store.ledgerPort,
        commitSync(changes) {
          if (injecting && ++writes === failAt) throw new Error('模拟落盘失败')
          return store.ledgerPort.commitSync!(changes)
        },
      }),
      now: () => replay.port.current()!.time,
      newId: () => `l${++id}`,
    })
    await ledger.ready
    const gateway = createGateway({
      ledger,
      transaction: store.transaction,
      storage: store.kv,
      replay: replay.port,
      paper: {
        feed: {
          now: () => replay.port.current()!.time,
          tape: (instrument, push) => replay.port.tape(1, instrument, push, () => {}, start),
        },
        rules: {
          market: () => 'crypto',
          settled: () => null,
          sealed: () => null,
          ashare: () => {
            throw new Error('没有 A 股')
          },
        },
      },
      specFor: () => ({
        ref,
        kind: 'linear',
        base: 'BTC',
        quote: 'USDT',
        tickSize: '0.1',
        contractSize: '1',
        qtyStep: '0.001',
      }),
      newId: () => `g${++id}`,
      riskPollMs: 0,
    })
    return { ledger, gateway }
  }
  let live = await boot()
  try {
    const initialCash = '1000'
    const opened =
      source === 'paper'
        ? live.gateway.openPaperAccount({ name: '模拟', market: 'crypto', initialCash, slippageBps: '0' })
        : live.gateway.openReplayAccount({
            name: '回放',
            currency: 'USDT',
            instrument: ref,
            initialCash,
            commissionRate: '0.0005',
          })
    if (!opened.ok || !opened.id) throw new Error(JSON.stringify(opened))
    const account = opened.id
    const order = live.gateway.place(
      { account, instrument: ref, side: 'buy', type: 'limit', price: '1000', qty: '3' },
      'ui',
    )
    expect(order).toMatchObject({ ok: true })
    const feed = (offset: number, amounts: number[]) => {
      const times = amounts.map((_, i) => start + (offset + i) * 60000)
      if (source === 'bar')
        replay.feedBars(
          ref,
          times.map((time, i) => ({
            time,
            end: time + 60000,
            open: 995,
            high: 995,
            low: 995,
            close: 995,
            volume: amounts[i]!,
          })),
        )
      else
        replay.feed(
          ref,
          times.map((time, i) => rawPrint(time, 995, amounts[i]!)),
        )
    }
    const before = await store.ledgerPort.load()
    injecting = true
    if (failAt === undefined) {
      if (resend) feed(1, [1, 1])
    } else {
      expect(() => feed(1, [1, 1])).toThrow('模拟落盘失败')
      expect(writes).toBe(failAt)
      expect(replay.tapeCount() + replay.barTapeCount()).toBe(0)
      expect(await store.ledgerPort.load()).toEqual(before)
      expect(live.ledger.queryAll({ kind: 'trades' })).toEqual([])
      expect(live.ledger.queryAll({ kind: 'orders' })).toEqual(before.records.orders)
    }
    injecting = false
    if (failAt !== undefined) {
      if (source === 'paper') {
        live.gateway.dispose()
        if (resend) replay.setTime(start)
        live = await boot()
      } else {
        replay.start(1, start)
        expect(live.gateway.resumeReplayAccount(account)).toMatchObject({ ok: false, code: 'venue' })
        replay.stop()
        expect(await store.ledgerPort.load()).toEqual(before)
        replay.start(2, start)
        expect(live.gateway.resumeReplayAccount(account)).toMatchObject({ ok: true })
      }
    }
    if (resend && failAt !== undefined) feed(1, [1, 1])
    const partial = live.ledger.derive().positions(account)[0]?.qty
    feed(4, [10])
    const { records } = await store.ledgerPort.load()
    expect(records.trades).toEqual(live.ledger.queryAll({ kind: 'trades' }))
    expect(records.orders).toEqual(live.ledger.queryAll({ kind: 'orders' }))
    return {
      writes,
      result: {
        partial,
        balance: live.ledger.derive().summary(account)!.balance,
        held: live.ledger.derive().positions(account)[0]?.qty,
        trades: records.trades.map(({ execId, time, price, qty, fees, liquidity }) => ({
          execId,
          time,
          price,
          qty,
          fees,
          liquidity,
        })),
        orders: records.orders.map(({ state, filledQty, avgPrice }) => ({ state, filledQty, avgPrice })),
        matched: records.accounts[0]?.replay?.matchedTo,
        available: live.gateway.margin.account(account)?.available,
      },
    }
  } finally {
    live.gateway.dispose()
    store.close()
  }
}

describe.each(['paper', 'tick', 'bar'] as const)('%s 一批行情全部入账或全部回滚', (source) => {
  describe('故障后重启', () => {
    it('第二次成交写失败后直接送 10 份，仍能成交全部 3 份', async () => {
      const clean = await run(source, undefined, false)
      expect(clean.result.held).toBe('3')
      expect((await run(source, 2, false)).result).toEqual(clean.result)
    })

    it.each(['首笔', '中间', '末笔'])('%s写入失败后，重送与连续成交一致', async (where) => {
      const clean = await run(source)
      expect(clean.result).toMatchObject({ partial: '2', held: '3', orders: [{ state: 'filled', filledQty: '3' }] })
      expect(clean.writes).toBeGreaterThanOrEqual(3)
      const index = where === '首笔' ? 1 : where === '末笔' ? clean.writes : Math.ceil(clean.writes / 2)
      expect((await run(source, index)).result).toEqual(clean.result)
    })
  })
})
