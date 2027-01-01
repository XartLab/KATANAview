// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { type Bar, type DepthUpdate, type Trade } from '@katanaview/market/wire/datafeed'
import type { Quote24h } from '@katanaview/market/instruments'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { FAKE_NOW, fakeBarTime, fakeTrade } from '../../dev/fake-okx-data.ts'
import { BTC, BTC_INVERSE_PERP, BTC_PERP, collect, createRig, signal, until, type Rig } from '../../dev/okx-rig.ts'

// 用真的 okx-api（OkxRest / OkxStream）连本地的假 OKX，走适配器的每一条路径。假 OKX 的数据是构造的（见 dev/fake-okx-data.ts）。

let rig: Rig
beforeEach(async () => {
  rig = await createRig()
})
afterEach(async () => {
  await rig.close()
})

const MINUTE = 60_000
const request = { signal: signal() }

describe('能力声明', () => {
  it('公开行情都开，做不到的写原因', () => {
    const info = rig.adapter.info()
    expect(info).toMatchObject({ id: 'okx', venues: ['OKX'], state: 'ready' })
    expect(textOf(info.scope)).toBe('现货 + 永续')
    for (const id of ['directory', 'bars', 'quotes', 'trades', 'depth', 'liquidations', 'replay'] as const)
      expect(info.capabilities[id]?.ok).toBe(true)
    for (const id of ['tradeQuotes', 'depthHistory', 'volumeAtPrice'] as const) {
      expect(info.capabilities[id]).toMatchObject({ ok: false, reason: { code: 'source_unsupported' } })
      expect(textOf(info.capabilities[id]?.reason?.text ?? '').length).toBeGreaterThan(0)
    }
    const intervals = info.capabilities.bars?.intervals
    expect(intervals).toMatchObject({ list: expect.arrayContaining(['M1', 'H1', 'D', 'W', 'MN']) })
  })
})

describe('品种目录与 24 小时行情', () => {
  it('现货、正向永续、反向永续各自换算；暂停的、面值币种对不上的不出现', async () => {
    const { instruments, quotes } = await rig.source.directory!()
    const byRef = new Map(instruments.map((item) => [item.ref, item]))
    expect([...byRef.keys()].sort()).toEqual(
      ['BTCUSDT.OKX', 'BTCUSDT-PERP.OKX', 'BTCUSD-PERP.OKX', 'ETHUSDT.OKX', 'ETHUSDT-PERP.OKX'].sort(),
    )
    expect(byRef.get(BTC)).toMatchObject({
      code: 'BTCUSDT',
      symbol: 'BTCUSDT',
      venue: 'OKX',
      category: 'crypto',
      product: 'spot',
      base: 'BTC',
      quote: 'USDT',
      precision: 1,
      tickSize: 0.1,
      qtyStep: 0.00000001,
      minQty: 0.00001,
    })
    // 永续的数量步长是张数 × 面值（一张 0.01 个 BTC）。
    expect(byRef.get(BTC_PERP)).toMatchObject({
      code: 'BTCUSDT.P',
      product: 'perp',
      quote: 'USDT',
      qtyStep: 0.01,
      minQty: 0.01,
    })
    // 反向合约一张的基础币数随价格变：不知道就不填。
    const inverse = byRef.get(BTC_INVERSE_PERP)!
    expect(inverse).toMatchObject({ product: 'perp', quote: 'USD' })
    expect(inverse.qtyStep).toBeUndefined()
    expect(byRef.get('ETHUSDT.OKX')?.precision).toBe(2)

    const spot = quotes.get(BTC)!
    expect(spot.last).toBe(60000)
    expect(spot.changePercent).toBeCloseTo(((60000 - 58000) / 58000) * 100, 10)
    expect(spot.quoteVolume).toBe(90_000_000)
    expect(spot.openInterest).toBeUndefined()
    // 正向永续：成交额 = 基础币成交量 × 最新价；持仓量取美元计。
    expect(quotes.get(BTC_PERP)).toMatchObject({ last: 60010, quoteVolume: 3000 * 60010, openInterest: 600_100_000 })
    // 反向永续：成交额 = 张数 × 面值（美元）。
    expect(quotes.get(BTC_INVERSE_PERP)).toMatchObject({ quoteVolume: 2_000_000 * 100 })
  })

  it('接口出错就抛带 OKX 错误码的错，下一次能重试', async () => {
    rig.fake.failNext('/api/v5/public/instruments', 1)
    await expect(rig.source.directory!()).rejects.toThrow(/50011/)
    const { instruments } = await rig.source.directory!()
    expect(instruments.length).toBeGreaterThan(0)
  })

  it('持仓量接口失败不拖垮目录（只是少一列）', async () => {
    rig.fake.failNext('/api/v5/public/open-interest', 1)
    const { quotes } = await rig.source.directory!()
    expect(quotes.get(BTC_PERP)?.openInterest).toBeUndefined()
    expect(quotes.get(BTC_PERP)?.last).toBe(60010)
    expect(rig.logs.some((entry) => entry.message.includes('持仓量'))).toBe(true)
  })

  it('不认识的品种：getBars 报没有这个品种', async () => {
    await expect(
      rig.source.feed!.getBars({ ...request, symbol: 'NOPE.OKX', interval: 'M1', limit: 5 }),
    ).rejects.toThrow(/没有这个品种/)
  })
})

describe('K 线', () => {
  it('最近 50 根：升序、最新一根是现在的那根、成交量取基础币数量', async () => {
    const bars = await rig.source.feed!.getBars({ ...request, symbol: BTC, interval: 'M1', limit: 50 })
    expect(bars).toHaveLength(50)
    expect(bars.at(-1)!.time).toBe(fakeBarTime(0, MINUTE))
    expect(bars[0].time).toBe(fakeBarTime(49, MINUTE))
    for (let i = 1; i < bars.length; i++) expect(bars[i].time - bars[i - 1].time).toBe(MINUTE)
    expect(bars[0].volume).toBe(3.5)
    expect(bars[0].high).toBeGreaterThanOrEqual(Math.max(bars[0].open, bars[0].close))
    const sent = rig.fake.requests.filter((item) => item.path.includes('candles'))
    expect(sent).toHaveLength(1)
    expect(sent[0].query).toMatchObject({ instId: 'BTC-USDT', bar: '1m', limit: '50' })
  })

  it('翻过近期窗口：近期接口翻完换 history-candles，不重不漏', async () => {
    const bars = await rig.source.feed!.getBars({ ...request, symbol: BTC, interval: 'M1', limit: 600 })
    expect(bars).toHaveLength(600)
    for (let i = 1; i < bars.length; i++) expect(bars[i].time - bars[i - 1].time).toBe(MINUTE)
    expect(bars[0].time).toBe(fakeBarTime(599, MINUTE))
    const paths = rig.fake.requests.map((item) => item.path.split('/').pop())
    expect(paths).toContain('candles')
    expect(paths).toContain('history-candles')
  })

  it('按时间段：start、end 都含', async () => {
    const end = fakeBarTime(10, MINUTE)
    const start = fakeBarTime(20, MINUTE)
    const bars = await rig.source.feed!.getBars({
      ...request,
      symbol: BTC,
      interval: 'M1',
      start,
      end,
      limit: Infinity,
    })
    expect(bars.map((bar) => bar.time)).toEqual(Array.from({ length: 11 }, (_, i) => start + i * MINUTE))
  })

  it('周期换成 OKX 的 bar：日线用 UTC 版，1 小时用 1H', async () => {
    await rig.source.feed!.getBars({ ...request, symbol: BTC, interval: 'D', limit: 3 })
    await rig.source.feed!.getBars({ ...request, symbol: BTC, interval: 'H1', limit: 3 })
    const bars = rig.fake.requests.filter((item) => item.path.endsWith('/candles')).map((item) => item.query.bar)
    expect(bars).toEqual(['1Dutc', '1H'])
  })

  it('OKX 不原生的周期从更小的原生周期合成（10 分钟从 5 分钟合）', async () => {
    const bars = await rig.source.feed!.getBars({ ...request, symbol: BTC, interval: 'M10', limit: 5 })
    expect(bars).toHaveLength(5)
    for (const bar of bars) expect(bar.time % (10 * MINUTE)).toBe(0)
    expect(
      rig.fake.requests.filter((item) => item.path.includes('candles')).every((item) => item.query.bar === '5m'),
    ).toBe(true)
  })

  it('实时：推来的 K 线逐根发出，连上以后状态是在线', async () => {
    const got = collect<Bar>()
    const stop = rig.source.feed!.subscribeBars({ symbol: BTC, interval: 'M1' }, got.push, got.status)
    await until(() => rig.fake.subscriptions.some((item) => item.channel === 'candle1m'), '订阅 candle1m')
    await until(() => got.last()?.live === true, '状态在线')
    const time = fakeBarTime(0, MINUTE)
    rig.fake.push('candle1m', 'BTC-USDT', {
      data: [[String(time), '100', '110', '95', '105', '2.5', '260', '260', '0']],
    })
    await until(() => got.items.length === 1, '收到 K 线')
    expect(got.items[0]).toEqual({ time, open: 100, high: 110, low: 95, close: 105, volume: 2.5, confirmed: false })
    stop()
    await until(
      () => rig.fake.subscriptions.some((item) => item.op === 'unsubscribe' && item.channel === 'candle1m'),
      '退订',
    )
  })

  it('断线重连：状态先掉线再恢复，并补上断线期间的 K 线', async () => {
    const got = collect<Bar>()
    const backfills: boolean[] = []
    const receive = (bar: Bar, backfill = false) => {
      got.push(bar)
      backfills.push(backfill)
    }
    const stop = rig.source.feed!.subscribeBars({ symbol: BTC, interval: 'M1' }, receive, got.status)
    // 假 OKX 收到订阅之后再推：先推的话，订阅还没登记，这根会丢（机器忙时偶发）
    await until(() => rig.fake.subscriptions.some((item) => item.channel === 'candle1m'), '订阅 candle1m')
    await until(() => got.last()?.live === true, '状态在线')
    const time = fakeBarTime(5, MINUTE)
    rig.fake.push('candle1m', 'BTC-USDT', { data: [[String(time), '1', '2', '0.5', '1.5', '2.5', '4', '4', '1']] })
    await until(() => got.items.length === 1, '收到那根')
    rig.fake.dropSockets()
    await until(() => got.statuses.some((item) => !item.live), '掉线')
    await until(() => got.last()?.live === true, '恢复在线')
    // 补回来的是从最后一根起到现在的（假 OKX 的近期接口里这些根都在）。
    await until(() => got.items.length >= 6, '补上断线期间的 K 线')
    const times = got.items.map((bar) => bar.time)
    expect(times.at(-1)).toBe(fakeBarTime(0, MINUTE))
    expect(new Set(times).size).toBeGreaterThanOrEqual(6)
    // 补来的标明是补的，直播的不标。
    expect(backfills.slice(0, 6)).toEqual([false, true, true, true, true, true])
    stop()
  })
})

describe('逐笔', () => {
  it('最近 150 笔：升序、编号连续；同一毫秒的两笔都在；现货数量是基础币', async () => {
    const trades = await rig.source.feed!.getTrades!({ ...request, symbol: BTC, limit: 150 })
    expect(trades).toHaveLength(150)
    const ids = trades.map((trade) => Number(trade.id))
    expect(ids[0]).toBe(1_000_000 + 1200 - 149)
    for (let i = 1; i < ids.length; i++) expect(ids[i]).toBe(ids[i - 1] + 1)
    expect(trades.at(-1)).toMatchObject({ id: fakeTrade('', 0).tradeId, time: FAKE_NOW, amount: 0.5, side: 'buy' })
    // 最新两笔（index 0 和 1）在同一毫秒。
    expect(trades.at(-2)!.time).toBe(FAKE_NOW)
    for (let i = 1; i < trades.length; i++) expect(trades[i].time).toBeGreaterThanOrEqual(trades[i - 1].time)
  })

  it('翻过第一页：用成交编号往更早翻，不重不漏', async () => {
    const trades = await rig.source.feed!.getTrades!({ ...request, symbol: BTC, limit: 720 })
    expect(trades).toHaveLength(720)
    const ids = trades.map((trade) => Number(trade.id))
    for (let i = 1; i < ids.length; i++) expect(ids[i]).toBe(ids[i - 1] + 1)
    const history = rig.fake.requests.filter((item) => item.path.endsWith('/history-trades'))
    expect(history.length).toBeGreaterThan(0)
    expect(history.every((item) => item.query.type === '1')).toBe(true)
  })

  it('指定结束时间：按时间定位，只给 [start, end] 里的', async () => {
    const end = Number(fakeTrade('', 50).ts)
    const start = Number(fakeTrade('', 80).ts)
    const trades = await rig.source.feed!.getTrades!({ ...request, symbol: BTC, start, end, limit: Infinity })
    expect(trades.length).toBeGreaterThan(0)
    expect(trades.every((trade) => trade.time >= start && trade.time <= end)).toBe(true)
    expect(rig.fake.requests.some((item) => item.path.endsWith('/history-trades') && item.query.type === '2')).toBe(
      true,
    )
  })

  it('永续的数量按张数 × 面值换成基础币（一张 0.01 个 BTC）；反向合约按 张数 × 面值 ÷ 价格', async () => {
    const [perp] = await rig.source.feed!.getTrades!({ ...request, symbol: BTC_PERP, limit: 1 })
    expect(perp.amount).toBeCloseTo(0.5 * 0.01, 12)
    const [inverse] = await rig.source.feed!.getTrades!({ ...request, symbol: BTC_INVERSE_PERP, limit: 1 })
    expect(inverse.amount).toBeCloseTo((0.5 * 100) / inverse.price, 12)
  })

  it('实时：推来的逐笔按批发出；重复的不重发', async () => {
    const got = collect<Trade>()
    const stop = rig.source.feed!.subscribeTrades!({ symbol: BTC }, got.push, got.status)
    // 「在线」是连接开了，假服务登记订阅还要一个来回：先等订阅到了再推，否则推送会落空。
    await until(() => rig.fake.subscriptions.some((item) => item.channel === 'trades'), '订阅 trades')
    await until(() => got.last()?.live === true, '状态在线')
    const raw = (n: number, ts: number) => ({
      instId: 'BTC-USDT',
      tradeId: String(n),
      px: '60000',
      sz: '1',
      side: n % 2 ? 'buy' : 'sell',
      ts: String(ts),
    })
    rig.fake.push('trades', 'BTC-USDT', { data: [raw(2, 2000), raw(1, 1000)] })
    await until(() => got.items.length === 2, '第一批')
    expect(got.items.map((trade) => trade.id)).toEqual(['1', '2'])
    rig.fake.push('trades', 'BTC-USDT', { data: [raw(2, 2000), raw(3, 3000)] })
    await until(() => got.items.length === 3, '第二批')
    expect(got.items.map((trade) => trade.id)).toEqual(['1', '2', '3'])
    stop()
  })

  it('断线重连：补上断线期间的成交，已发的不重发', async () => {
    const got = collect<Trade>()
    const stop = rig.source.feed!.subscribeTrades!({ symbol: BTC }, got.push, got.status)
    // 「在线」是连接开了，假服务登记订阅还要一个来回：先等订阅到了再推，否则推送会落空。
    await until(() => rig.fake.subscriptions.some((item) => item.channel === 'trades'), '订阅 trades')
    await until(() => got.last()?.live === true, '状态在线')
    // 先收到第 7 新的一笔（它的毫秒时间没有别的笔共用）。
    rig.fake.push('trades', 'BTC-USDT', { data: [fakeTrade('BTC-USDT', 7)] })
    await until(() => got.items.length === 1, '收到那一笔')
    rig.fake.dropSockets()
    await until(() => got.statuses.some((item) => !item.live), '掉线')
    await until(() => got.last()?.live === true, '恢复在线')
    await until(() => got.items.length === 8, '补上更新的 7 笔')
    expect(got.items.map((trade) => trade.id)).toEqual(
      [7, 6, 5, 4, 3, 2, 1, 0].map((index) => fakeTrade('', index).tradeId),
    )
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(got.items).toHaveLength(8)
    stop()
  })
})

describe('24 小时行情订阅', () => {
  it('行情连接断了要报给订阅者，连回来再报一次：不然最后那个价一直被当现价', async () => {
    const statuses: boolean[] = []
    const stop = rig.source.subscribeQuotes!(
      [BTC_PERP],
      () => {},
      (live) => statuses.push(live),
    )
    await until(() => statuses.at(-1) === true, '在线')
    rig.fake.dropSockets()
    await until(() => statuses.includes(false), '掉线')
    await until(() => statuses.at(-1) === true, '恢复')
    stop()
  })

  it('订阅时先推一次；之后推来的只带变了的品种，持仓量沿用目录里的', async () => {
    await rig.source.directory!()
    const batches: ReadonlyMap<string, Quote24h>[] = []
    const stop = rig.source.subscribeQuotes!([BTC, BTC_PERP], (quotes) => batches.push(quotes))
    await until(() => batches.length === 1, '订阅时的快照')
    expect([...batches[0].keys()].sort()).toEqual([BTC, BTC_PERP].sort())
    await until(() => rig.fake.subscriptions.filter((item) => item.channel === 'tickers').length === 2, '订阅 tickers')
    const row = (last: string) => ({
      instId: 'BTC-USDT-SWAP',
      last,
      open24h: '58010.0',
      vol24h: '300000',
      volCcy24h: '3000',
      ts: String(FAKE_NOW),
    })
    rig.fake.push('tickers', 'BTC-USDT-SWAP', { data: [row('61000.0')] })
    await until(() => batches.length === 2, '推来的行情')
    expect([...batches[1].keys()]).toEqual([BTC_PERP])
    expect(batches[1].get(BTC_PERP)).toMatchObject({ last: 61000, openInterest: 600_100_000 })
    stop()
    await until(
      () =>
        rig.fake.subscriptions.filter((item) => item.op === 'unsubscribe' && item.channel === 'tickers').length === 2,
      '退订',
    )
  })
})

describe('订单簿', () => {
  const bids = [
    ['60000.0', '1.5'],
    ['59999.9', '2'],
  ] as const
  const asks = [
    ['60000.1', '0.5'],
    ['60000.2', '3'],
  ] as const

  async function subscribe(symbol = BTC, instId = 'BTC-USDT') {
    rig.fake.setBook(instId, bids, asks)
    const got = collect<DepthUpdate>()
    const stop = rig.source.feed!.subscribeDepth!({ symbol }, got.push, got.status)
    await until(() => got.items.length === 1, '第一本整本')
    return { got, stop }
  }

  it('先整本再增量；数量 0 是这一档没了', async () => {
    const { got, stop } = await subscribe()
    expect(got.items[0]).toMatchObject({
      snapshot: true,
      bids: [
        { price: 60000, amount: 1.5 },
        { price: 59999.9, amount: 2 },
      ],
      asks: [
        { price: 60000.1, amount: 0.5 },
        { price: 60000.2, amount: 3 },
      ],
    })
    expect(got.last()).toEqual({ live: true })
    rig.fake.updateBook('BTC-USDT', { bids: [['60000.0', '0']], asks: [['60000.3', '4']] })
    await until(() => got.items.length === 2, '增量')
    expect(got.items[1]).toMatchObject({
      snapshot: false,
      bids: [{ price: 60000, amount: 0 }],
      asks: [{ price: 60000.3, amount: 4 }],
    })
    stop()
  })

  it('永续的档位数量按张数 × 面值换成基础币', async () => {
    const { got, stop } = await subscribe(BTC_PERP, 'BTC-USDT-SWAP')
    expect(got.items[0].bids[0]).toEqual({ price: 60000, amount: 1.5 * 0.01 })
    stop()
  })

  it('坏校验和：丢掉这本订单簿，退订再订，拿到新的整本，之后的增量照常', async () => {
    const { got, stop } = await subscribe()
    rig.fake.updateBook('BTC-USDT', { bids: [['59999.8', '9']] }, { badChecksum: true })
    await until(() => got.statuses.some((item) => item.message?.includes('校验和不符')), '报校验和不符')
    await until(() => got.items.filter((item) => item.snapshot).length === 2, '新的整本')
    // 新整本是假 OKX 的真实状态（包含那条被拒的更新），而不是我们手里那本对不上的。
    expect(got.items.at(-1)!.bids.map((level) => level.price)).toEqual([60000, 59999.9, 59999.8])
    const ops = rig.fake.subscriptions.filter((item) => item.channel === 'books').map((item) => item.op)
    expect(ops).toEqual(['subscribe', 'unsubscribe', 'subscribe'])
    expect(got.last()).toEqual({ live: true })
    rig.fake.updateBook('BTC-USDT', { asks: [['60000.1', '7']] })
    await until(() => got.items.length === 3, '之后的增量')
    expect(got.items.at(-1)).toMatchObject({ snapshot: false, asks: [{ price: 60000.1, amount: 7 }] })
    stop()
  })

  it('seqId 断档：丢了一条推送，下一条接不上，整本重订', async () => {
    const { got, stop } = await subscribe()
    rig.fake.updateBook('BTC-USDT', { bids: [['59999.0', '1']] }, { lose: true })
    rig.fake.updateBook('BTC-USDT', { bids: [['59998.0', '1']] })
    await until(() => got.statuses.some((item) => item.message?.includes('序号断档')), '报序号断档')
    await until(() => got.items.filter((item) => item.snapshot).length === 2, '新的整本')
    // 断档那条增量没有发出去；新整本里两条更新都在。
    expect(got.items.filter((item) => !item.snapshot)).toHaveLength(0)
    expect(got.items.at(-1)!.bids.map((level) => level.price)).toEqual([60000, 59999.9, 59999, 59998])
    expect(rig.fake.subscriptions.filter((item) => item.channel === 'books').map((item) => item.op)).toEqual([
      'subscribe',
      'unsubscribe',
      'subscribe',
    ])
    stop()
  })

  it('断线重连：状态掉线，重连后拿新的整本，订单簿不乱', async () => {
    const { got, stop } = await subscribe()
    rig.fake.dropSockets()
    await until(() => got.statuses.some((item) => !item.live), '掉线')
    // 掉线期间假 OKX 的盘口变了。
    rig.fake.updateBook('BTC-USDT', { asks: [['60000.1', '0']] }, { lose: true })
    await until(() => got.items.filter((item) => item.snapshot).length === 2, '重连后的整本')
    expect(got.items.at(-1)!.asks.map((level) => level.price)).toEqual([60000.2])
    expect(got.last()).toEqual({ live: true })
    stop()
  })

  it('后来者订同一本订单簿：重订一次，两边都拿到新的整本（OKX 的整本只发给订阅那一刻的订阅）', async () => {
    const first = await subscribe()
    const second = collect<DepthUpdate>()
    const stop = rig.source.feed!.subscribeDepth!({ symbol: BTC }, second.push, second.status)
    await until(() => second.items.length === 1, '后来者拿到整本')
    expect(second.items[0].snapshot).toBe(true)
    await until(() => first.got.items.length === 2, '先来的也拿到新的整本')
    expect(first.got.items[1]).toEqual(second.items[0])
    rig.fake.updateBook('BTC-USDT', { asks: [['60000.1', '9']] })
    await until(() => first.got.items.length === 3 && second.items.length === 2, '两边都收到增量')
    stop()
    first.stop()
  })

  it('取消订阅：不再收到，也不留重订的定时器', async () => {
    const { got, stop } = await subscribe()
    stop()
    await until(
      () => rig.fake.subscriptions.some((item) => item.op === 'unsubscribe' && item.channel === 'books'),
      '退订',
    )
    const before = got.items.length
    rig.fake.push('books', 'BTC-USDT', { action: 'update', data: [] })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(got.items).toHaveLength(before)
  })
})

describe('断线时的能力声明', () => {
  it('底层 WebSocket 断了，依赖实时推送的能力显示 disconnected 并通知；重连上恢复', async () => {
    const seen: string[] = []
    const stopWatch = rig.adapter.watch!(() => {
      const caps = rig.adapter.info().capabilities
      seen.push(caps.trades?.ok ? 'up' : (caps.trades?.reason?.code ?? '?'))
    })
    const got = collect<Bar>()
    const stop = rig.source.feed!.subscribeBars({ symbol: BTC, interval: 'M1' }, got.push, got.status)
    await until(() => got.last()?.live === true, '连上')
    expect(rig.adapter.info().capabilities.trades?.ok).toBe(true)

    rig.fake.dropSockets()
    await until(() => !rig.adapter.info().capabilities.trades?.ok, '能力掉线')
    const caps = rig.adapter.info().capabilities
    for (const id of ['bars', 'quotes', 'trades', 'depth'] as const)
      expect(caps[id]).toMatchObject({ ok: false, reason: { code: 'disconnected' } })
    // 品种目录走 REST，不跟着掉。
    expect(caps.directory?.ok).toBe(true)

    await until(() => rig.adapter.info().capabilities.trades?.ok === true, '能力恢复')
    // 第一次连上（空闲 → 在线）也算一次变化。
    expect(seen).toEqual(['up', 'disconnected', 'up'])
    stopWatch()
    stop()
  })
})

describe('回放（#394）', () => {
  const pausedAt = (time: number) => ({ now: () => time, every: () => () => {} })

  it('K 线截在回放时刻：正在走的那一分钟只露开盘价；目录照给、24 小时行情不给；订单簿没有', async () => {
    const replay = rig.adapter.replay!(pausedAt(fakeBarTime(10, MINUTE) + 30_000))
    const bars = await replay.feed!.getBars({ ...request, symbol: BTC, interval: 'M1', limit: 3 })
    expect(bars.map((bar) => bar.time)).toEqual([12, 11, 10].map((index) => fakeBarTime(index, MINUTE)))
    expect(bars[2]).toMatchObject({ high: bars[2].open, low: bars[2].open, close: bars[2].open, volume: 0 })
    const directory = await replay.directory!()
    expect(directory.instruments.length).toBeGreaterThan(0)
    expect(directory.quotes.size).toBe(0)
    expect(replay.feed!.subscribeDepth).toBeUndefined()
  })
})
