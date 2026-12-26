// SPDX-License-Identifier: AGPL-3.0-only
import { messageText, type Account, type ReconcileRun, type Trade } from '@katanaview/ledger'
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

const DAY = 24 * 3600_000
const HISTORY = '/api/v5/trade/fills-history'

/** daysAgo：第一次连上（核全）是几天前，之后回到现在。 */
async function start(prepare: (okx: FakeOkx) => void = () => {}, daysAgo = 0) {
  let behind = daysAgo * DAY
  const okx = (fake = await startFakeOkx())
  okx.account.placeOrder({ ordId: 'O-1', instId: 'BTC-USDT-SWAP', sz: '900', px: '59000' }, quiet)
  prepare(okx)
  live = createLiveSources({
    rest: { baseUrl: okx.url, rateLimit: false },
    stream: { wsUrl: okx.wsUrl, reconnectMs: 20, log: () => {} },
    account: { baseUrl: okx.url, wsUrl: okx.wsUrl, now: () => Date.now() - behind },
    vault: createMemoryVault(),
    trading: (scope) => createTrading({ scope, path: ':memory:', replayVenues: ['okx'] }),
  })
  const trading = live.hub.scope(MAIN_PRINCIPAL)!.trading!
  await trading.ready
  const records = {
    accounts: new Map<string, Account>(),
    trades: new Map<string, Trade>(),
    reconcileRuns: new Map<string, ReconcileRun>(),
  }
  trading.host.stream('ledger.watch', {}, {
    role: 'ui',
    signal: new AbortController().signal,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type !== 'record') continue
        const map = (records as Record<string, Map<string, unknown>>)[item.kind]
        map?.set((item.record as { id: string }).id, item.record)
      }
    },
    fail: () => {},
  } as never)
  const runs = () => [...records.reconcileRuns.values()].sort((a, b) => a.at - b.at || a.rev - b.rev)
  await live.account!.configure('c1', { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
  live.account!.connect('c1')
  await until(() => runs().length === 1, '第一次连上核对过')
  behind = 0
  /** 断线重连，等新的一条对账记录。 */
  const reconnect = async () => {
    const before = runs().length
    okx.dropSockets()
    await until(() => runs().length > before, '重连后核对过')
    return runs().at(-1)!
  }
  return { okx, runs, reconnect, trades: () => [...records.trades.values()] }
}

describe('重连后核对成交和手续费', () => {
  it('一笔错费、一笔台账没收下的成交：正好两条差异；补回的、重复推送的不算', async () => {
    const { okx, runs, reconnect, trades } = await start()
    expect(runs()[0]).toMatchObject({ status: 'ok', counts: { ours: 0, theirs: 0, matched: 0 }, diffs: [] })
    // 推送说费用 0.1，成交接口说 0.25
    okx.account.fill('O-1', { tradeId: 'T-FEE', px: '59000', sz: '4', rest: { fee: '-0.25' } })
    okx.account.fill('O-1', { tradeId: 'T-OK', px: '59000', sz: '1' })
    await until(() => trades().length === 2, '推送的成交入账')
    // 断线期间：一笔能补回的，一笔价格不在最小价位上、台账不收的
    okx.account.fill('O-1', { tradeId: 'T-BACK', px: '59000', sz: '2' }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-LOST', px: '59000.05', sz: '3' }, quiet)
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
    expect(missing).toMatchObject({ ourId: null, theirs: '0.03', trade: { price: '59000.05', orderId: 'O-1' } })
    expect(messageText(missing.reason!)).toContain('不是最小价位')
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

  it('翻页没到头：没核全，只说读到的那 500 笔', async () => {
    const { runs } = await start((okx) => {
      for (let index = 0; index < 501; index += 1)
        okx.account.fill('O-1', { tradeId: `T-${index}`, px: '59000', sz: '1' }, quiet)
    })
    expect(runs()[0]).toMatchObject({
      status: 'incomplete',
      gaps: [{ kind: 'truncated', count: 500 }],
      counts: { theirs: 500, matched: 500 },
    })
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

  it('断线期间同一毫秒 501 笔：第一次没核全，再连一次接着读完才算一致', async () => {
    const { okx, reconnect, trades } = await start()
    const ts = String(Date.now())
    for (let index = 0; index < 501; index += 1)
      okx.account.fill('O-1', { tradeId: `T-${index}`, px: '59000', sz: '1', rest: { ts } }, quiet)
    expect(await reconnect()).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'truncated', count: 500 }] })
    expect(await reconnect()).toMatchObject({
      status: 'ok',
      counts: { ours: 501, theirs: 501, matched: 501 },
      added: 1,
    })
    await until(() => trades().length === 501, '漏的那笔补回来')
  })

  it('接着读完的那一次：上一次读到的差异还在，中间新来的也核了', async () => {
    const { okx, reconnect } = await start()
    const ts = String(Date.now())
    for (let index = 0; index < 501; index += 1)
      okx.account.fill(
        'O-1',
        { tradeId: `T-${index}`, px: index === 300 ? '59000.05' : '59000', sz: '1', rest: { ts } },
        quiet,
      )
    expect(await reconnect()).toMatchObject({ status: 'incomplete', diffs: [{ kind: 'missing' }] })
    okx.account.fill('O-1', { tradeId: 'T-NEW', px: '59000', sz: '1', rest: { ts } }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'diff', counts: { ours: 501, theirs: 502, matched: 501 }, added: 2 })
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
    okx.account.fill(
      'O-1',
      { tradeId: 'T-LOST', px: '59000.05', sz: '1', rest: { ts: String(Date.now() - 60_000) } },
      quiet,
    )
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
    expect(messageText(run.diffs.find((diff) => diff.kind === 'missing')!.reason!)).toContain('不是最小价位')
  })
})

describe('离上次核全超过 3 天：接着翻近 3 个月的成交', () => {
  const history = (okx: FakeOkx) => okx.requests.filter((item) => item.path === HISTORY)
  const at = (days: number) => ({ rest: { ts: String(Date.now() - days * DAY) } })

  it('停了 10 天：漏记的补上，读到核全的那一刻才算一致', async () => {
    const { okx, reconnect, trades } = await start((fake) => fake.account.limitFills(), 10)
    okx.account.placeOrder({ ordId: 'O-S', instId: 'BTC-USDT', sz: '9', px: '59000' }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-8', px: '59000', sz: '1', ...at(8) }, quiet)
    okx.account.fill('O-S', { tradeId: 'T-7', px: '59000', sz: '1', ...at(7) }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-1', px: '59000', sz: '1', ...at(1) }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'ok', counts: { ours: 3, theirs: 3, matched: 3 }, added: 3 })
    expect(run.gaps).toBeUndefined()
    expect(run.to - run.from).toBeGreaterThanOrEqual(10 * DAY)
    expect(
      trades()
        .map((item) => item.execId ?? '')
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(['T-1', 'T-7', 'T-8'])
    expect(history(okx).every((item) => item.method === 'GET')).toBe(true)
    // 核全以后不再翻这个接口
    const asked = history(okx).length
    expect((await reconnect()).status).toBe('ok')
    expect(history(okx)).toHaveLength(asked)
  })

  it('一次翻不完：没核全，下次接着翻，中间新来的也核', async () => {
    const { okx, reconnect } = await start((fake) => fake.account.limitFills(), 10)
    for (let index = 0; index < 750; index += 1)
      okx.account.fill('O-1', { tradeId: `T-${index}`, px: '59000', sz: '1', ...at(5) }, quiet)
    const first = await reconnect()
    expect(first).toMatchObject({ status: 'incomplete', diffs: [], gaps: [{ kind: 'window', count: 0 }] })
    expect(first.gaps![0]!.to).toBeUndefined()
    expect(history(okx)).toHaveLength(8)
    okx.account.fill('O-1', { tradeId: 'T-NEW', px: '59000', sz: '1', ...at(0) }, quiet)
    expect(await reconnect()).toMatchObject({ status: 'ok', counts: { ours: 751, theirs: 751, matched: 751 } })
  })

  it('停了 200 天：拉不到的那段写一次几号到几号，之后正常核', async () => {
    const { okx, runs, reconnect } = await start((fake) => fake.account.limitFills(), 200)
    okx.account.fill('O-1', { tradeId: 'T-150', px: '59000', sz: '1', ...at(150) }, quiet)
    okx.account.fill('O-1', { tradeId: 'T-60', px: '59000', sz: '1', ...at(60) }, quiet)
    const run = await reconnect()
    expect(run).toMatchObject({ status: 'incomplete', counts: { theirs: 1, matched: 1 }, gaps: [{ kind: 'window' }] })
    expect(run.gaps![0]!.to).toBe(run.from)
    expect(run.gaps![0]!.to! - run.gaps![0]!.from!).toBeGreaterThan(105 * DAY)
    expect((await reconnect()).status).toBe('ok')
    expect(runs().filter((item) => item.gaps)).toHaveLength(1)
  })

  it('这个接口读失败：账户照样连上，写没核全，下次接着读', async () => {
    const { okx, reconnect } = await start((fake) => fake.account.limitFills(), 10)
    okx.account.fill('O-1', { tradeId: 'T-8', px: '59000', sz: '1', ...at(8) }, quiet)
    okx.failNext(HISTORY)
    expect(await reconnect()).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'window' }], added: 0 })
    expect(await reconnect()).toMatchObject({ status: 'ok', added: 1 })
  })

  it('第一次连的账户不翻 3 个月', async () => {
    const { okx, runs } = await start((fake) => {
      fake.account.limitFills()
      fake.account.fill('O-1', { tradeId: 'T-8', px: '59000', sz: '1', ...at(8) }, quiet)
    })
    expect(runs()[0]).toMatchObject({ status: 'ok', counts: { theirs: 0 } })
    expect(history(okx)).toHaveLength(0)
  })
})
