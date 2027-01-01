// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { messageText, type Account, type Cashflow, type ReconcileRun, type Trade } from '@katanaview/ledger'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { FAKE_CREDENTIALS } from '../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { until } from '../dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { createTrading } from './ops.ts'

// 重连后核对成交和手续费（#1992）：假 OKX 断线、改费、多出成交，走真的账户管理器和台账，看写下的对账记录。

let fake: FakeOkx | null = null
let live: LiveSources | null = null
afterEach(async () => {
  live?.close()
  await fake?.close()
  fake = live = null
})

const quiet = { push: false }
/** 一次没读完、还会接着往回读的。 */
const isEndless = (gap: { kind: string; to?: number }) => gap.kind === 'truncated' && gap.to === undefined

const DAY = 24 * 3600_000
const FILLS = '/api/v5/trade/fills'

/** daysAgo：第一次连上（核全）是几天前，之后回到现在。 */
async function start(prepare: (okx: FakeOkx) => void = () => {}, daysAgo = 0) {
  let behind = daysAgo * DAY
  const now = () => Date.now() - behind
  const okx = (fake = await startFakeOkx())
  okx.account.placeOrder({ ordId: 'O-1', instId: 'BTC-USDT-SWAP', sz: '900', px: '59000' }, quiet)
  if (daysAgo > 0) okx.account.limitFills(now)
  prepare(okx)
  live = createLiveSources({
    rest: { baseUrl: okx.url },
    stream: { wsUrl: okx.wsUrl, reconnectMs: 20, log: () => {} },
    account: { baseUrl: okx.url, wsUrl: okx.wsUrl, now },
    vault: createMemoryVault(),
    trading: (scope) => createTrading({ scope, path: ':memory:', replayVenues: ['okx'] }),
  })
  const trading = live.hub.scope(MAIN_PRINCIPAL)!.trading!
  await trading.ready
  const records = {
    accounts: new Map<string, Account>(),
    trades: new Map<string, Trade>(),
    cashflows: new Map<string, Cashflow>(),
    reconcileRuns: new Map<string, ReconcileRun>(),
  }
  trading.host.stream('ledger.watch', {}, {
    role: 'ui',
    signal: new AbortController().signal,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type !== 'record') continue
        const map = (records as Record<string, Map<string, unknown>>)[item.kind]
        const { id, deletedAt } = item.record as { id: string; deletedAt?: number | null }
        if (deletedAt) map?.delete(id)
        else map?.set(id, item.record)
      }
    },
    fail: () => {},
  } as never)
  const runs = () => [...records.reconcileRuns.values()].sort((a, b) => a.at - b.at || a.rev - b.rev)
  /** 成交在后面接着读，还没读完的那条不算；读完的才是核对过的。 */
  const settled = () => runs().filter((run) => !run.gaps?.some((gap) => gap.kind === 'unread' || isEndless(gap)))
  await live.account!.configure('c1', { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
  live.account!.connect('c1')
  await until(() => settled().length === 1, '第一次连上核对过')
  behind = 0
  /** 断线重连，等新的一条对账记录。 */
  const reconnect = async () => {
    const before = runs().at(-1)!.at
    okx.dropSockets()
    await until(() => runs().at(-1)!.at > before && settled().at(-1) === runs().at(-1), '重连后核对过')
    return runs().at(-1)!
  }
  return {
    okx,
    runs,
    settled,
    account: live.account!,
    accounts: () => [...records.accounts.values()],
    reconnect,
    trades: () => [...records.trades.values()],
    cashflows: () => [...records.cashflows.values()].sort((a, b) => a.time - b.time),
  }
}

describe('重连后核对成交和手续费', () => {
  it('一笔错费、一笔台账没收下的成交：正好两条差异；补回的、重复推送的不算', async () => {
    const { okx, runs, reconnect, trades } = await start()
    expect(runs()[0]).toMatchObject({ status: 'ok', counts: { ours: 0, theirs: 0, matched: 0 }, diffs: [] })
    // 推送说费用 0.1，成交接口说 0.25
    okx.account.fill('O-1', { tradeId: 'T-FEE', px: '59000', sz: '4', rest: { fee: '-0.25' } })
    okx.account.fill('O-1', { tradeId: 'T-OK', px: '59000', sz: '1' })
    await until(() => trades().length === 2, '推送的成交入账')
    // 断线期间：一笔能补回的，一笔价格是 0、台账不收的
    okx.account.fill('O-1', { tradeId: 'T-BACK', px: '59000', sz: '2' }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-LOST', px: '0', sz: '3' }, quiet)
    const run = await reconnect()

    expect(run.status).toBe('diff')
    expect(run.counts).toEqual({ ours: 3, theirs: 4, matched: 2 })
    expect(run.added).toBe(1)
    expect(run.diffs).toHaveLength(2)
    const tradeOf = (execId: string) => trades().find((item) => item.execId === execId)
    expect(run.diffs.find((diff) => diff.kind === 'fee')).toMatchObject({
      ourId: tradeOf('T-FEE')!.id,
      ours: '0.1',
      theirs: '0.25',
      currency: { ours: 'USDT', theirs: 'USDT' },
      trade: { instrument: 'BTCUSDT-PERP.OKX', qty: '0.04', orderId: 'O-1' },
    })
    const missing = run.diffs.find((diff) => diff.kind === 'missing')!
    expect(missing).toMatchObject({ ourId: null, theirs: '0.03', trade: { price: '0', orderId: 'O-1' } })
    expect(messageText(missing.reason!)).toContain('price 要是大于 0')
    // 只核对，不改台账：错的费用原样留着，缺的没有硬塞进去
    expect(tradeOf('T-FEE')!.fees).toMatchObject([{ amount: '0.1' }])
    expect(tradeOf('T-LOST')).toBeUndefined()

    // 再断一次：同样两条，不越攒越多，也没有重复入账
    const again = await reconnect()
    expect(again.diffs).toHaveLength(2)
    expect(again.added).toBe(0)
    expect(trades()).toHaveLength(3)
  })

  it('都对得上：一致，写明补回几笔和核对的时段', async () => {
    const { okx, reconnect } = await start()
    okx.account.fill('O-1', { tradeId: 'T-1', px: '59000', sz: '4' }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-0', px: '59000', sz: '1', rest: { fee: '0' } }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'ok', counts: { ours: 2, theirs: 2, matched: 2 }, added: 2, diffs: [] })
    expect(run.gaps).toBeUndefined()
    expect(run.to - run.from).toBeGreaterThanOrEqual(3 * 24 * 3600_000)
  })

  it('交易所没给手续费：没核全，不当成零、也不算差异', async () => {
    const { okx, reconnect, trades } = await start()
    okx.account.fill('O-1', { tradeId: 'T-1', px: '59000', sz: '4' })
    await until(() => trades().length === 1, '推送的成交入账')
    okx.account.fill('O-1', { tradeId: 'T-2', px: '59000', sz: '1', rest: { fee: '' } }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-3', px: '59000', sz: '1', rest: { feeCcy: '' } }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({
      status: 'incomplete',
      diffs: [],
      gaps: [{ kind: 'no_fee', count: 2 }],
      counts: { ours: 3, theirs: 3, matched: 1 },
    })
  })

  it('第一次连上就没读完：没读到的那段写成没核，不当漏记，也不说一致', async () => {
    const ts = Date.now() - 3600_000
    const { runs, reconnect, trades } = await start((okx) => {
      for (let index = 0; index < 501; index += 1)
        okx.account.fill(
          'O-1',
          { tradeId: `T-${index}`, px: '59000', sz: '1', rest: { ts: String(ts + index) } },
          quiet,
        )
    })
    // 期初仓位推断在读到的最早那一毫秒，那一毫秒和更早的都算在期初里
    expect(runs()[0]).toMatchObject({ status: 'incomplete', diffs: [], counts: { theirs: 499, matched: 499 } })
    expect(runs()[0]!.gaps).toMatchObject([{ kind: 'truncated', to: ts + 2 }])
    expect(runs()[0]!.from).toBe(ts + 2)
    // 之后照常核读到过的时段，早的那两笔既不入账也不算漏记
    const next = await reconnect()
    expect(next).toMatchObject({ status: 'ok', added: 0 })
    expect(next.from).toBeGreaterThanOrEqual(ts + 2)
    expect(trades().filter((item) => item.kind === 'fill')).toHaveLength(499)
  })

  it('第一次没读完，买入在读到的外面：再连不重复入账，仓位还是零', async () => {
    const ts = Date.now() - 3600_000
    const { reconnect, trades } = await start((okx) => {
      const fill = (ordId: string, index: number, px: string, sz: string) =>
        okx.account.fill(ordId, { tradeId: `T-${index}`, px, sz, rest: { ts: String(ts + index) } }, quiet)
      okx.account.placeOrder({ ordId: 'O-2', instId: 'BTC-USDT-SWAP', side: 'sell', sz: '500' }, quiet)
      fill('O-1', 0, '59000', '500')
      for (let index = 1; index <= 500; index += 1) fill('O-2', index, '61000', '1')
      okx.account.setPosition({ posId: 'P-1', instId: 'BTC-USDT-SWAP', pos: '0', avgPx: '' }, quiet)
    })
    const net = () => trades().reduce((sum, item) => sum + (item.side === 'buy' ? 1 : -1) * Number(item.qty), 0)
    expect(net()).toBeCloseTo(0)
    await reconnect()
    await reconnect()
    expect(trades().some((item) => item.execId === 'T-0')).toBe(false)
    expect(net()).toBeCloseTo(0)
  })

  it('读成交的时候断线：旧请求回来不能变回可交易，重新连上再读一遍', async () => {
    const { okx, runs, settled, account, accounts } = await start()
    const release = okx.holdPath(FILLS)
    okx.dropSockets()
    const asked = okx.requests.filter((item) => item.path === FILLS).length
    await until(() => okx.requests.filter((item) => item.path === FILLS).length > asked, '重连后在读成交')
    okx.refuseConnections(1000)
    okx.dropSockets()
    // 等服务看到断开（这时本来就还写着没连上，没有别的可等）
    await new Promise((resolve) => setTimeout(resolve, 100))
    release()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(account.status().link).toBe('down')
    expect(account.tradeSession()).toBeNull()
    // 断线时没读完的那一轮不算核过：只写着从哪一刻起没读全
    expect(runs().at(-1)).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'unread' }] })
    expect(settled()).toHaveLength(1)
    expect(accounts()[0]!.venue!.link).toBe('disconnected')
    okx.refuseConnections(0)
    await until(() => settled().length === 2 && settled().at(-1) === runs().at(-1), '重新连上再读')
    expect(account.tradeSession()).not.toBeNull()
  })

  it('手动断开再连，也接着上次停下的地方读', async () => {
    const { okx, runs, settled, account, trades } = await start()
    const ts = String(Date.now())
    for (let index = 0; index < 801; index += 1)
      okx.account.fill('O-1', { tradeId: `T-${index}`, px: '59000', sz: '1', rest: { ts } }, quiet)
    const release = okx.holdPath(FILLS)
    okx.dropSockets()
    await until(() => runs().at(-1)!.gaps?.[0]?.kind === 'unread', '连上了，成交还在读')
    account.disconnect('c1')
    release()
    account.connect('c1')
    await until(() => settled().length === 2 && settled().at(-1) === runs().at(-1), '手动重连后核对过')
    expect(runs().at(-1)).toMatchObject({ status: 'ok', counts: { ours: 801, theirs: 801, matched: 801 } })
    await until(() => trades().length === 801, '都补回来')
  })

  it('同一毫秒的两笔分在两页：第二页那笔错费这一次就报出来', async () => {
    const { okx, reconnect, trades } = await start()
    const ts = Date.now()
    for (let index = 0; index < 101; index += 1)
      okx.account.fill('O-1', {
        tradeId: `T-${index}`,
        px: '59000',
        sz: '1',
        rest: { ts: String(ts + Math.max(0, index - 1)), ...(index === 0 ? { fee: '-0.25' } : {}) },
      })
    await until(() => trades().length === 101, '推送的成交入账')
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'diff', counts: { ours: 101, theirs: 101, matched: 100 } })
    expect(run.diffs).toMatchObject([{ kind: 'fee', ours: '0.1', theirs: '0.25' }])
  })

  it('只翻到上次核全的那一刻：写的时段就是读到的时段', async () => {
    const old = Date.now() - 3600_000
    const { okx, runs, reconnect } = await start((fake) => {
      for (let index = 0; index < 250; index += 1)
        fake.account.fill('O-1', { tradeId: `OLD-${index}`, px: '59000', sz: '1', rest: { ts: String(old) } }, quiet)
    })
    expect(runs()[0]).toMatchObject({ status: 'ok', counts: { theirs: 250 } })
    const pages = () => okx.requests.filter((item) => item.path === '/api/v5/trade/fills').length
    const before = pages()
    for (let index = 0; index < 101; index += 1)
      okx.account.fill('O-1', { tradeId: `T-${index}`, px: '59000', sz: '1', rest: { ts: String(Date.now()) } }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'ok', counts: { theirs: 200, matched: 200 }, added: 101 })
    expect(pages() - before).toBe(2)
    // 一小时前那一毫秒只读到了一部分，不算进核对过的时段
    expect(run.from).toBe(old + 1)
  })

  it('断线期间同一毫秒 501 笔：一次读不完，接着读完才算一致', async () => {
    const { okx, reconnect, trades } = await start()
    const ts = String(Date.now())
    for (let index = 0; index < 501; index += 1)
      okx.account.fill('O-1', { tradeId: `T-${index}`, px: '59000', sz: '1', rest: { ts } }, quiet)
    expect(await reconnect()).toMatchObject({ status: 'ok', counts: { ours: 501, theirs: 501, matched: 501 } })
    await until(() => trades().length === 501, '漏的那笔补回来')
  })

  it('接着读完的那一次：前面几轮读到的差异还在', async () => {
    const { okx, reconnect } = await start()
    const ts = String(Date.now())
    for (let index = 0; index < 501; index += 1)
      okx.account.fill(
        'O-1',
        { tradeId: `T-${index}`, px: index === 300 ? '0' : '59000', sz: '1', rest: { ts } },
        quiet,
      )
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'diff', counts: { ours: 500, theirs: 501, matched: 500 } })
    expect(run.diffs).toHaveLength(1)
  })

  it('读成交时被拒：不写核对记录，重试读完整才写', async () => {
    const { okx, runs, reconnect } = await start()
    const ts = String(Date.now())
    for (let index = 0; index < 101; index += 1)
      okx.account.fill('O-1', { tradeId: `T-${index}`, px: '59000', sz: '1', rest: { ts } }, quiet)
    okx.failNext('/api/v5/trade/fills')
    expect(await reconnect()).toMatchObject({ status: 'ok', counts: { theirs: 101, matched: 101 } })
    expect(runs()).toHaveLength(2)
  })

  it('缺合约规格：没核全并写明是哪个合约', async () => {
    const { okx, reconnect } = await start()
    okx.account.placeOrder({ ordId: 'O-X', instId: 'NOPE-USDT-SWAP', sz: '5' }, quiet)
    okx.account.fill('O-X', { tradeId: 'T-X', px: '1', sz: '5' }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-1', px: '59000', sz: '4' }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'incomplete', diffs: [], counts: { ours: 1, theirs: 2, matched: 1 } })
    expect(run.gaps).toEqual([{ kind: 'no_spec', count: 1, instruments: ['NOPEUSDT-PERP.OKX'] }])
  })

  it('双向持仓模式：没核全，不说一致', async () => {
    const { runs } = await start((okx) => {
      okx.account.setConfig({ posMode: 'long_short_mode' })
      okx.account.fill('O-1', { tradeId: 'T-1', px: '59000', sz: '4' }, quiet)
    })
    expect(runs()[0]).toMatchObject({ status: 'incomplete', diffs: [], gaps: [{ kind: 'hedge', count: 1 }] })
  })

  it('上次的差异没解决就一直带着，哪怕这次没再读到那一笔', async () => {
    const { okx, reconnect, trades } = await start(undefined, 0.01)
    okx.account.fill('O-1', {
      tradeId: 'T-FEE',
      px: '59000',
      sz: '1',
      rest: { fee: '-0.25', ts: String(Date.now() - 60_000) },
    })
    await until(() => trades().length === 1, '推送的成交入账')
    okx.account.fill('O-1', { tradeId: 'T-LOST', px: '0', sz: '1', rest: { ts: String(Date.now() - 60_000) } }, quiet)
    expect((await reconnect()).diffs).toHaveLength(2)
    for (let index = 0; index < 250; index += 1)
      okx.account.fill(
        'O-1',
        { tradeId: `T-${index}`, px: '59000', sz: '1', rest: { ts: String(Date.now() - 60_000) } },
        quiet,
      )
    await reconnect()
    // 这一次只翻到上次核全的那一刻，第一页里没有那两笔
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'diff', counts: { theirs: 100, matched: 100 } })
    expect(run.diffs.map((diff) => diff.kind).sort()).toEqual(['fee', 'missing'])
    expect(messageText(run.diffs.find((diff) => diff.kind === 'missing')!.reason!)).toContain('price 要是大于 0')
  })
})

describe('离上次核全超过 3 天', () => {
  const at = (days: number) => ({ rest: { ts: String(Date.now() - days * DAY) } })

  it('停了 10 天：拉不到的那段写一次几号到几号，之后从 3 天的边界往后照常核', async () => {
    const { okx, runs, reconnect, trades } = await start(undefined, 10)
    okx.account.fill('O-1', { tradeId: 'T-8', px: '59000', sz: '1', ...at(8) }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-1', px: '59000', sz: '1', ...at(1) }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'incomplete', counts: { theirs: 1, matched: 1 }, gaps: [{ kind: 'window' }] })
    expect(run.gaps![0]!.to).toBe(run.from)
    expect(run.to - run.from).toBe(3 * DAY)
    expect(run.to - run.gaps![0]!.from!).toBeGreaterThan(10 * DAY)
    expect((await reconnect()).status).toBe('ok')
    expect(runs().filter((item) => item.gaps)).toHaveLength(1)
    expect(trades().map((item) => item.execId)).toEqual(['T-1'])
  })

  it('第一次没读完、四天后再连：两段都写着没核，不说一致', async () => {
    const { runs, reconnect } = await start((okx) => {
      for (let index = 0; index < 501; index += 1)
        okx.account.fill(
          'O-1',
          { tradeId: `T-${index}`, px: '59000', sz: '1', rest: { ts: String(Date.now() - 4.5 * DAY + index) } },
          quiet,
        )
    }, 4)
    expect(runs()[0]).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'truncated' }] })
    expect(await reconnect()).toMatchObject({ status: 'incomplete', counts: { theirs: 0 }, gaps: [{ kind: 'window' }] })
  })

  it('第一次有一笔没给手续费、四天后再连：中间那段写没核，不说一致', async () => {
    const { okx, runs, reconnect } = await start((fake) => {
      const rest = { ts: String(Date.now() - 4.1 * DAY), fee: '' }
      fake.account.fill('O-1', { tradeId: 'T-0', px: '59000', sz: '1', rest }, quiet)
    }, 4)
    expect(runs()[0]).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'no_fee' }] })
    okx.account.fill('O-1', { tradeId: 'T-1', px: '59000', sz: '1', ...at(3.8) }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-2', px: '59000', sz: '1', ...at(1) }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'incomplete', counts: { theirs: 1 }, gaps: [{ kind: 'window', to: run.from }] })
    expect(run.gaps![0]!.from).toBeLessThan(Date.now() - 3.8 * DAY)
  })

  it('第一次有一笔永续成交读不出成交号：期初仓位先不补，读得出再定，不重复算', async () => {
    const { okx, runs, accounts, reconnect, trades } = await start((fake) => {
      fake.account.setPosition({ posId: 'P-1', instId: 'BTC-USDT-SWAP', pos: '1', avgPx: '59000' }, quiet)
      const rest = { ts: String(Date.now() - 1000), tradeId: '' }
      fake.account.fill('O-1', { tradeId: 'T-1', px: '59000', sz: '1', rest }, quiet)
    })
    expect(runs()[0]).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'unreadable', count: 1 }] })
    expect(trades()).toHaveLength(0)
    expect(accounts()[0]!.venue).toMatchObject({ baselined: false, mismatch: [{ ours: '0', theirs: '0.01' }] })
    ;(okx.account.allFills()[0] as { tradeId: string }).tradeId = 'T-1'
    expect(await reconnect()).toMatchObject({ status: 'ok', counts: { ours: 1, theirs: 1, matched: 1 } })
    expect(trades().map((item) => [item.execId, item.qty])).toEqual([['T-1', '0.01']])
    expect(accounts()[0]!.venue).toMatchObject({ baselined: true, mismatch: [] })
  })

  it('OKX 资金费账单写入台账，重连复读同一笔 billId 不重复记账（#2030）', async () => {
    const t1 = Date.now() - 10_000
    const t2 = Date.now() - 2_000
    const { okx, reconnect, cashflows } = await start((fake) => {
      fake.account.addFundingBill({ billId: '500001', instId: 'BTC-USDT-SWAP', balChg: '-3.25', ts: t1 })
    })
    await until(() => cashflows().length === 1, '首次同步写入资金费')
    expect(cashflows().map((item) => [item.dedupeKey, item.kind, item.instrument, item.currency, item.amount])).toEqual(
      [['okx:bill:500001', 'funding', 'BTCUSDT-PERP.OKX', 'USDT', '-3.25']],
    )
    await reconnect()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(cashflows()).toHaveLength(1)
    okx.account.addFundingBill({ billId: '500002', instId: 'BTC-USDT-SWAP', balChg: '1.1', ts: t2 })
    await reconnect()
    await until(() => cashflows().length === 2, '重连补齐新增资金费')
    expect(cashflows().map((item) => [item.dedupeKey, item.amount])).toEqual([
      ['okx:bill:500001', '-3.25'],
      ['okx:bill:500002', '1.1'],
    ])
  })

  it('OKX 不断线收到 balance_and_position(funding_fee) 推送即补读入账，账单失败时退避重试（#2030）', async () => {
    const { okx, account, cashflows } = await start()
    const loginsBefore = okx.logins()
    okx.failNext('/api/v5/account/bills-archive', 1)
    okx.account.addFundingBill({
      billId: '700001',
      instId: 'BTC-USDT-SWAP',
      balChg: '-1.5',
      ts: Date.now() - 1_000,
      push: true,
    })
    await until(() => cashflows().length === 1, '不断线收到推送并重试拉取资金费入账', 10_000)
    expect(cashflows().map((item) => [item.dedupeKey, item.amount])).toEqual([['okx:bill:700001', '-1.5']])
    expect(okx.logins()).toBe(loginsBefore)
    expect(account.status().link).toBe('live')
  })

  it('OKX 资金费账单接口失败不拖住账户连接与成交 / 仓位同步，恢复后自动补齐（#2030）', async () => {
    const { okx, account, trades, cashflows } = await start((fake) => {
      fake.account.refuse('/api/v5/account/bills-archive', true)
      fake.account.setPosition({ posId: 'P-F1', instId: 'BTC-USDT-SWAP', pos: '1', avgPx: '59000' }, quiet)
      fake.account.fill('O-1', { tradeId: 'T-F1', px: '59000', sz: '1' }, quiet)
      fake.account.addFundingBill({
        billId: '710001',
        instId: 'BTC-USDT-SWAP',
        balChg: '-2.25',
        ts: Date.now() - 1_000,
      })
    })
    expect(account.status().link).toBe('live')
    expect(trades().map((item) => item.execId)).toContain('T-F1')
    expect(cashflows()).toHaveLength(0)

    okx.account.refuse('/api/v5/account/bills-archive', false)
    await until(() => cashflows().length === 1, '账单接口恢复后自动补齐资金费', 10_000)
    expect(cashflows().map((item) => [item.dedupeKey, item.amount])).toEqual([['okx:bill:710001', '-2.25']])
  })

  it('OKX 超过 500 笔资金费账单会续翻分页全部写入台账，不静默截断（#2030）', async () => {
    const total = 550
    const base = Date.now() - (total + 10) * 1_000
    const { cashflows, settled } = await start((fake) => {
      for (let index = 0; index < total; index += 1)
        fake.account.addFundingBill({
          billId: String(600001 + index),
          instId: 'BTC-USDT-SWAP',
          balChg: '-0.1',
          ts: base + index * 1_000,
        })
    })
    await until(() => cashflows().length === total, '超过 500 笔资金费账单全部写入台账', 15_000)
    expect(cashflows()[0]?.dedupeKey).toBe('okx:bill:600001')
    expect(cashflows().at(-1)?.dedupeKey).toBe(`okx:bill:${600000 + total}`)
    expect(settled().at(-1)?.status).toBe('ok')
  })

  it('OKX 1620 笔资金费账单续翻途中经历一次断线和一次重启，最终全部写入台账且不漏不重（#2030）', async () => {
    const total = 1620
    const base = Date.now() - (total + 60) * 1_000
    const dir = mkdtempSync(join(tmpdir(), 'katana-okx-funding-'))
    const dbPath = join(dir, 'ledger.sqlite')
    const okx = await startFakeOkx()
    for (let index = 0; index < total; index += 1)
      okx.account.addFundingBill({
        billId: String(800001 + index),
        instId: 'BTC-USDT-SWAP',
        balChg: '-0.05',
        ts: base + index * 1_000,
      })

    const openInstance = async () => {
      const instance = createLiveSources({
        rest: { baseUrl: okx.url },
        stream: { wsUrl: okx.wsUrl, reconnectMs: 20, log: () => {} },
        account: { baseUrl: okx.url, wsUrl: okx.wsUrl },
        vault: createMemoryVault(),
        trading: (scope) => createTrading({ scope, path: dbPath, replayVenues: ['okx'] }),
      })
      const trading = instance.hub.scope(MAIN_PRINCIPAL)!.trading!
      await trading.ready
      const records = {
        accounts: new Map<string, Account>(),
        cashflows: new Map<string, Cashflow>(),
      }
      trading.host.stream('ledger.watch', {}, {
        role: 'ui',
        signal: new AbortController().signal,
        data: (body: unknown) => {
          for (const item of body as LedgerWatchItem[]) {
            if (item.type !== 'record') continue
            const map = (records as Record<string, Map<string, unknown>>)[item.kind]
            const { id, deletedAt } = item.record as { id: string; deletedAt?: number | null }
            if (deletedAt) map?.delete(id)
            else map?.set(id, item.record)
          }
        },
        fail: () => {},
      } as never)
      await instance.account!.configure('c1', { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
      instance.account!.connect('c1')
      return {
        accounts: () => [...records.accounts.values()],
        cashflows: () => [...records.cashflows.values()].sort((a, b) => a.time - b.time),
        close: () => {
          trading.close()
          instance.close()
        },
      }
    }

    let s1: Awaited<ReturnType<typeof openInstance>> | null = null
    let s2: Awaited<ReturnType<typeof openInstance>> | null = null
    try {
      s1 = await openInstance()
      await until(() => s1!.cashflows().length >= 500, '第一轮 500 笔落盘', 20_000)
      expect(s1.cashflows().length).toBeLessThan(total)
      // 续翻未结束时已持久化游标，但 fundingCheckedTo 不得提前推进
      expect(s1.accounts()[0]?.venue?.fundingCursor?.after).toBeTruthy()
      expect(s1.accounts()[0]?.venue?.fundingCheckedTo ?? 0).toBe(0)

      // 中途断线一次：重连后从已落盘断点续翻，不丢失中断那段
      okx.dropSockets()
      await until(() => s1!.cashflows().length >= 1000, '断线重连后续翻至 1000 笔', 25_000)
      expect(s1.cashflows().length).toBeLessThan(total)
      expect(s1.accounts()[0]?.venue?.fundingCursor?.after).toBeTruthy()
      expect(s1.accounts()[0]?.venue?.fundingCheckedTo ?? 0).toBe(0)

      // 中途重启程序一次：关闭旧实例与台账连接，稍等建连窗口清空后再用同一 SQLite 库起新实例
      s1.close()
      s1 = null
      await new Promise((resolve) => setTimeout(resolve, 1_100))

      s2 = await openInstance()
      await until(() => s2!.cashflows().length === total, '重启后续翻补齐全部 1620 笔', 30_000)
      await until(
        () =>
          s2!.accounts()[0]?.venue?.fundingCursor === undefined &&
          (s2!.accounts()[0]?.venue?.fundingCheckedTo ?? 0) > 0,
        '整轮翻完后清空游标并推进水位',
        10_000,
      )
      const keys = new Set(s2.cashflows().map((item) => item.dedupeKey))
      expect(keys.size).toBe(total)
      expect(keys.has('okx:bill:800001')).toBe(true)
      expect(keys.has(`okx:bill:${800000 + total}`)).toBe(true)
    } finally {
      s1?.close()
      s2?.close()
      await okx.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('OKX 划转与充提账单（type=1）入账并跳过全仓逐仓内部互转，重连按 billId 去重', async () => {
    const t1 = Date.now() - 30_000
    const t2 = Date.now() - 20_000
    const t3 = Date.now() - 10_000
    const { okx, cashflows, accounts, reconnect } = await start((fake) => {
      fake.account.addTransferBill({ billId: '900001', balChg: '1000', ts: t1 })
      // 交易账户内部全仓 <-> 逐仓保证金划转：balChg + posBalChg === 0，不算外部转入转出
      fake.account.addTransferBill({ billId: '900002', balChg: '-300', posBalChg: '300', ts: t2 })
      fake.account.addTransferBill({ billId: '900003', balChg: '-250.5', ts: t3 })
    })
    await until(() => cashflows().length === 2, '首次同步写入 OKX 转入转出流水')
    await until(() => (accounts()[0]?.venue?.transferCheckedTo ?? 0) > 0, '推进 transferCheckedTo')
    expect(cashflows().map((item) => [item.dedupeKey, item.kind, item.instrument, item.currency, item.amount])).toEqual(
      [
        ['okx:bill:900001', 'deposit', null, 'USDT', '1000'],
        ['okx:bill:900003', 'withdraw', null, 'USDT', '-250.5'],
      ],
    )
    okx.account.addTransferBill({ billId: '900004', balChg: '500', ts: Date.now() - 1_000 })
    await reconnect()
    await until(() => cashflows().length === 3, '重连补齐新增转账流水且旧单不重复')
    expect(cashflows().map((item) => [item.dedupeKey, item.kind, item.amount])).toEqual([
      ['okx:bill:900001', 'deposit', '1000'],
      ['okx:bill:900003', 'withdraw', '-250.5'],
      ['okx:bill:900004', 'deposit', '500'],
    ])
  })

  it('OKX 不断线收到 balance_and_position(transfer) 推送即补读转账账单入账，失败时退避重试', async () => {
    const { okx, account, cashflows, accounts } = await start()
    await until(() => (accounts()[0]?.venue?.transferCheckedTo ?? 0) > 0, '初始转账同步完成')
    const loginsBefore = okx.logins()
    okx.failNext('/api/v5/account/bills-archive', 1)
    okx.account.addTransferBill({
      billId: '910001',
      balChg: '800',
      ts: Date.now() - 1_000,
      push: 'transfer',
    })
    await until(() => cashflows().length === 1, '不断线收到推送并重试拉取转账流水入账', 10_000)
    expect(cashflows().map((item) => [item.dedupeKey, item.kind, item.amount])).toEqual([
      ['okx:bill:910001', 'deposit', '800'],
    ])
    expect(okx.logins()).toBe(loginsBefore)
    expect(account.status().link).toBe('live')
  })

  it('OKX 转账账单接口失败不阻塞账户连接与成交同步，恢复后自动补齐', async () => {
    const { okx, account, trades, cashflows } = await start((fake) => {
      fake.account.refuse('/api/v5/account/bills-archive', true)
      fake.account.setPosition({ posId: 'P-T1', instId: 'BTC-USDT-SWAP', pos: '1', avgPx: '59000' }, quiet)
      fake.account.fill('O-1', { tradeId: 'T-T1', px: '59000', sz: '1' }, quiet)
      fake.account.addTransferBill({ billId: '920001', balChg: '-400', ts: Date.now() - 1_000 })
    })
    expect(account.status().link).toBe('live')
    expect(trades().map((item) => item.execId)).toContain('T-T1')
    expect(cashflows()).toHaveLength(0)

    okx.account.refuse('/api/v5/account/bills-archive', false)
    await until(() => cashflows().length === 1, '账单接口恢复后自动补齐转账流水', 10_000)
    expect(cashflows().map((item) => [item.dedupeKey, item.kind, item.amount])).toEqual([
      ['okx:bill:920001', 'withdraw', '-400'],
    ])
  })

  it('OKX 1620 笔转账账单续翻途中经历一次断线和一次重启，最终全部写入台账且不漏不重', async () => {
    const total = 1620
    const base = Date.now() - (total + 60) * 1_000
    const dir = mkdtempSync(join(tmpdir(), 'katana-okx-transfer-'))
    const dbPath = join(dir, 'ledger.sqlite')
    const okx = await startFakeOkx()
    for (let index = 0; index < total; index += 1)
      okx.account.addTransferBill({
        billId: String(950001 + index),
        balChg: index % 2 === 0 ? '10' : '-5',
        ts: base + index * 1_000,
      })

    const openInstance = async () => {
      const instance = createLiveSources({
        rest: { baseUrl: okx.url },
        stream: { wsUrl: okx.wsUrl, reconnectMs: 20, log: () => {} },
        account: { baseUrl: okx.url, wsUrl: okx.wsUrl },
        vault: createMemoryVault(),
        trading: (scope) => createTrading({ scope, path: dbPath, replayVenues: ['okx'] }),
      })
      const trading = instance.hub.scope(MAIN_PRINCIPAL)!.trading!
      await trading.ready
      const records = {
        accounts: new Map<string, Account>(),
        cashflows: new Map<string, Cashflow>(),
      }
      trading.host.stream('ledger.watch', {}, {
        role: 'ui',
        signal: new AbortController().signal,
        data: (body: unknown) => {
          for (const item of body as LedgerWatchItem[]) {
            if (item.type !== 'record') continue
            const map = (records as Record<string, Map<string, unknown>>)[item.kind]
            const { id, deletedAt } = item.record as { id: string; deletedAt?: number | null }
            if (deletedAt) map?.delete(id)
            else map?.set(id, item.record)
          }
        },
        fail: () => {},
      } as never)
      await instance.account!.configure('c1', { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
      instance.account!.connect('c1')
      return {
        accounts: () => [...records.accounts.values()],
        cashflows: () => [...records.cashflows.values()].sort((a, b) => a.time - b.time),
        close: () => {
          trading.close()
          instance.close()
        },
      }
    }

    let s1: Awaited<ReturnType<typeof openInstance>> | null = null
    let s2: Awaited<ReturnType<typeof openInstance>> | null = null
    try {
      s1 = await openInstance()
      await until(() => s1!.cashflows().length >= 500, '第一轮 500 笔转账落盘', 20_000)
      expect(s1.cashflows().length).toBeLessThan(total)
      expect(s1.accounts()[0]?.venue?.transferCursor?.after).toBeTruthy()
      expect(s1.accounts()[0]?.venue?.transferCheckedTo ?? 0).toBe(0)

      okx.dropSockets()
      await until(() => s1!.cashflows().length >= 1000, '断线重连后续翻至 1000 笔转账', 25_000)
      expect(s1.cashflows().length).toBeLessThan(total)
      expect(s1.accounts()[0]?.venue?.transferCursor?.after).toBeTruthy()
      expect(s1.accounts()[0]?.venue?.transferCheckedTo ?? 0).toBe(0)

      s1.close()
      s1 = null
      await new Promise((resolve) => setTimeout(resolve, 1_100))

      s2 = await openInstance()
      await until(() => s2!.cashflows().length === total, '重启后续翻补齐全部 1620 笔转账', 30_000)
      await until(
        () =>
          s2!.accounts()[0]?.venue?.transferCursor === undefined &&
          (s2!.accounts()[0]?.venue?.transferCheckedTo ?? 0) > 0,
        '整轮翻完后清空转账游标并推进水位',
        10_000,
      )
      const keys = new Set(s2.cashflows().map((item) => item.dedupeKey))
      expect(keys.size).toBe(total)
      expect(keys.has('okx:bill:950001')).toBe(true)
      expect(keys.has(`okx:bill:${950000 + total}`)).toBe(true)
    } finally {
      s1?.close()
      s2?.close()
      await okx.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('OKX 不断线收到 funding_fee 推送但 bills-archive 延迟可见时按退避重试直至入账', async () => {
    const { okx, account, cashflows, accounts } = await start()
    await until(() => (accounts()[0]?.venue?.fundingCheckedTo ?? 0) > 0, '初始资金费同步完成')
    const loginsBefore = okx.logins()
    okx.account.addFundingBill({
      billId: '930001',
      instId: 'BTC-USDT-SWAP',
      balChg: '-1.5',
      ts: Date.now() - 500,
      push: true,
      hideForCalls: 2,
    })
    await until(
      () => cashflows().some((item) => item.dedupeKey === 'okx:bill:930001'),
      '延迟可见的 OKX 资金费经退避重试入账',
      10_000,
    )
    expect(cashflows().map((item) => [item.dedupeKey, item.kind, item.instrument, item.amount])).toEqual([
      ['okx:bill:930001', 'funding', 'BTCUSDT-PERP.OKX', '-1.5'],
    ])
    expect(okx.logins()).toBe(loginsBefore)
    expect(account.status().link).toBe('live')
  })

  it('OKX 不断线收到 transfer 推送但 bills-archive 延迟可见时按退避重试直至入账', async () => {
    const { okx, account, cashflows, accounts } = await start()
    await until(() => (accounts()[0]?.venue?.transferCheckedTo ?? 0) > 0, '初始转账同步完成')
    const loginsBefore = okx.logins()
    okx.account.addTransferBill({
      billId: '930002',
      balChg: '450',
      ts: Date.now() - 500,
      push: 'transfer',
      hideForCalls: 2,
    })
    await until(
      () => cashflows().some((item) => item.dedupeKey === 'okx:bill:930002'),
      '延迟可见的 OKX 转账经退避重试入账',
      10_000,
    )
    expect(cashflows().map((item) => [item.dedupeKey, item.kind, item.amount])).toEqual([
      ['okx:bill:930002', 'deposit', '450'],
    ])
    expect(okx.logins()).toBe(loginsBefore)
    expect(account.status().link).toBe('live')
  })

  it('OKX 已下架品种（本地目录无规格）的资金费账单照常写入台账', async () => {
    const { cashflows } = await start((fake) => {
      fake.account.addFundingBill({
        billId: '930003',
        instId: 'LUNA-USDT-SWAP',
        balChg: '-0.85',
        ts: Date.now() - 10_000,
      })
    })
    await until(
      () => cashflows().some((item) => item.dedupeKey === 'okx:bill:930003'),
      '已下架品种资金费照常入账',
      10_000,
    )
    expect(cashflows().map((item) => [item.dedupeKey, item.kind, item.instrument, item.currency, item.amount])).toEqual(
      [['okx:bill:930003', 'funding', 'LUNAUSDT-PERP.OKX', 'USDT', '-0.85']],
    )
  })
})
