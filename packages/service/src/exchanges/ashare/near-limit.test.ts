// SPDX-License-Identifier: AGPL-3.0-only
// 快要封板的票 cn.nearLimit（#2453）：挑哪些票、分钟怎么接、断了怎么补、往日怎么说。上游用写死的替身，不连外网。
import { readNearTrail } from '@katanaview/market/cn-near-limit'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { createArchive } from './archive.ts'
import { startDailyArchive } from './daily.ts'
import { createNearLimit, type NearSnapshot, type NearStock } from './near-limit.ts'
import type { TencentDays, TencentQuote } from './tencent.ts'

const beijing = (text: string) => Date.parse(`${text}+08:00`)
const DAY = '2026-10-22'

const quote = (stamp: string, last: number, more: Partial<TencentQuote> = {}): TencentQuote =>
  ({ last, prevClose: 10, limitUp: 11, high: last, quoteVolume: 9e6, volumeRatio: 2, stamp, ...more }) as TencentQuote
const stock = (code: string, q: TencentQuote): NearStock => ({ symbol: { venue: 'XSHE', code }, name: code, quote: q })
const pool = (rows: DatasetTable['rows']): DatasetTable => ({
  dataset: 'cn.prevLimitUp',
  asOf: 0,
  availableAt: 0,
  source: { provider: 'eastmoney', fallback: false },
  rows,
})

function setup() {
  const at = { now: beijing(`${DAY}T10:00:30`) }
  const market: { stocks: NearStock[]; asOf: number } = { stocks: [], asOf: at.now }
  const minutes = [
    { clock: '09:30', price: 10.2, cumAmount: 1e6 },
    { clock: '09:59', price: 10.8, cumAmount: 5e6 },
  ]
  const days = vi.fn(async (_symbol: NearStock['symbol']): Promise<TencentDays> => ({
    name: null,
    days: [
      { date: DAY, prevClose: 10, points: minutes },
      { date: '2026-10-21', prevClose: 9, points: [{ clock: '09:31', price: 9.9, cumAmount: 1 }] },
    ],
  }))
  const prevLimitUp = vi.fn(async () => pool([{ symbol: '000001.XSHE', prevStreak: 2 }]))
  const archive = createArchive({ now: () => at.now })
  const near = createNearLimit({
    tencent: { days },
    near: async (): Promise<NearSnapshot> => ({ ...market, availableAt: at.now }),
    prevLimitUp,
    archive,
    now: () => at.now,
  })
  return { at, market, days, prevLimitUp, near, minutes, archive }
}

describe('快要封板的票 cn.nearLimit', () => {
  it('只留最高价到过 3% 以内的；没有涨跌停的、停牌留着昨天行情的不算；带昨天几板', async () => {
    const { market, near } = setup()
    market.stocks = [
      stock('000001', quote('20261022100000', 10.9)),
      stock('000002', quote('20261022100000', 10.2, { high: 11 })),
      stock('000003', quote('20261022100000', 10.5)),
      stock('000004', quote('20261022100000', 10.9, { limitUp: null })),
      stock('000005', quote('20261022100000', 10.9, { limitUp: 14.4, high: 14.4 })),
      stock('000006', quote('20261021150000', 11)),
    ]
    const { rows } = await near.query(undefined)
    expect(rows.map((row) => row.symbol)).toEqual(['000001.XSHE', '000002.XSHE'])
    expect(rows[0]).toMatchObject({ gap: 0.92, limitPercent: 10, limitPrice: 11, prevStreak: 2, volumeRatio: 2 })
    expect(rows[1]).toMatchObject({ prevStreak: 0 })
  })

  it('第一次取分时，之后接行情里的点；断了几分钟再取一次', async () => {
    const { at, market, days, near } = setup()
    const tick = async (time: string, last: number) => {
      at.now = market.asOf = beijing(`${DAY}T${time}`)
      market.stocks = [stock('000001', quote(`20261022${time.replaceAll(':', '')}`, last, { high: 11 }))]
      return readNearTrail((await near.query(undefined)).rows[0]!.trail)
    }
    expect(await tick('10:00:30', 10.9)).toEqual([
      [0, 7.84, 1e6],
      [29, 1.85, 5e6],
      [30, 0.92, 9e6],
    ])
    expect((await tick('10:01:40', 11)).at(-1)).toEqual([31, 0, 9e6])
    expect(days).toHaveBeenCalledTimes(1)
    await tick('10:10:00', 10.9)
    expect(days).toHaveBeenCalledTimes(2)
  })

  it('收盘后换成定了的分钟价，存一份；第二天读得回来，没存过的日子写原因', async () => {
    const { at, market, days, near, minutes } = setup()
    minutes.push({ clock: '15:00', price: 11, cumAmount: 8e6 })
    at.now = beijing(`${DAY}T15:06:00`)
    market.asOf = beijing(`${DAY}T15:00:03`)
    market.stocks = [stock('000001', quote('20261022150003', 11))]
    const closed = await near.query(undefined)
    expect(readNearTrail(closed.rows[0]!.trail).at(-1)).toEqual([240, 0, 8e6])
    at.now = beijing('2026-10-23T10:00:00')
    market.asOf = at.now
    expect((await near.query(DAY)).rows).toEqual(closed.rows)
    expect(days).toHaveBeenCalledTimes(1)
    await expect(near.query('2026-10-21')).rejects.toMatchObject({ message: expect.stringContaining('没有存过') })
  })

  it('昨日涨停池没取到：昨天几板整列空着；分时一只都没取到：整张失败', async () => {
    const { market, days, prevLimitUp, near } = setup()
    prevLimitUp.mockRejectedValueOnce(new Error('pool down'))
    market.stocks = [stock('000001', quote('20261022100000', 10.9))]
    expect((await near.query(undefined)).rows[0]!.prevStreak).toBeNull()
    const broken = setup()
    broken.market.stocks = market.stocks
    broken.days.mockRejectedValue(new Error('days down'))
    await expect(broken.near.query(undefined)).rejects.toThrow('days down')
    expect(days).toHaveBeenCalledTimes(1)
  })

  it('昨天几板：涨停池不收 ST，查不到的 ST 是不知道，不是 0', async () => {
    const { market, near } = setup()
    const q = quote('20261022100000', 10.9)
    market.stocks = [
      { ...stock('000007', q), name: 'ST海王' },
      { ...stock('000008', q), name: '*ST景谷' },
      stock('000009', q),
    ]
    expect((await near.query(undefined)).rows.map((row) => row.prevStreak)).toEqual([null, null, 0])
  })

  it('收盘后大半没取到：先存着、写缺几只；上游恢复后只补没取到的，存成全的，不再取', async () => {
    const { at, market, days, near, archive } = setup()
    const codes = Array.from({ length: 20 }, (_, index) => String(index + 1).padStart(6, '0'))
    at.now = market.asOf = beijing(`${DAY}T15:06:00`)
    market.stocks = codes.map((code) => stock(code, quote('20261022150003', 10.9)))
    const good = days.getMockImplementation()!
    let down = true
    days.mockImplementation(async (symbol) => {
      if (down && Number(symbol.code) > 2) throw new Error('403')
      return good(symbol)
    })
    // 页面开着，一分多钟来一次，断了十分钟。
    for (let i = 0; i < 8; i++) {
      expect((await near.query(undefined)).source.incomplete).toContain('18 只')
      at.now += 75_000
    }
    expect((await archive.read(DAY, 'cn.nearLimit'))?.rows).toHaveLength(2)
    down = false
    days.mockClear()
    expect((await near.query(undefined)).source.incomplete).toBeUndefined()
    expect(days).toHaveBeenCalledTimes(18)
    expect((await archive.read(DAY, 'cn.nearLimit'))?.rows).toHaveLength(20)
    at.now += 75_000
    await near.query(undefined)
    expect(days).toHaveBeenCalledTimes(18)
  })

  it('没人看时定时任务也会把不全的存档补全；补来的更少就留着原来的', async () => {
    const { at, market, days, near, archive } = setup()
    at.now = market.asOf = beijing(`${DAY}T15:06:00`)
    market.stocks = ['000001', '000002', '000003'].map((code) => stock(code, quote('20261022150003', 10.9)))
    const full = await near.query(undefined)
    const kept = { ...full, source: { ...full.source, incomplete: '有 1 只的分时没取到' }, rows: full.rows.slice(0, 2) }
    await archive.write(DAY, 'cn.nearLimit', kept)
    const good = days.getMockImplementation()!
    const again = setup()
    const fresh = createNearLimit({
      tencent: { days },
      near: async () => ({ ...market, availableAt: at.now }),
      prevLimitUp: again.prevLimitUp,
      archive,
      now: () => at.now,
    })
    days.mockImplementation(async (symbol) => {
      if (symbol.code !== '000001') throw new Error('403')
      return good(symbol)
    })
    let tick = () => {}
    startDailyArchive({
      clock: { now: () => at.now, every: (_ms, run) => ((tick = run), () => {}) },
      archive,
      jobs: [
        {
          key: 'cn.nearLimit',
          load: (date) => fresh.query(date),
          latestOnly: true,
          urgent: true,
          lack: (table) => table.source.incomplete,
        },
      ],
    })
    await vi.waitFor(() => expect(days.mock.calls.length).toBeGreaterThanOrEqual(6))
    expect((await archive.read(DAY, 'cn.nearLimit'))?.rows).toHaveLength(2)
    days.mockImplementation(good)
    at.now += 31 * 60_000
    await vi.waitFor(async () => {
      tick()
      expect((await archive.read(DAY, 'cn.nearLimit'))?.rows).toHaveLength(3)
    })
  })

  it('收盘前一刻页面取过一次：收盘存档不用那一份，真的存下', async () => {
    const { at, market, near, archive } = setup()
    market.stocks = [stock('000001', quote('20261022150003', 10.9))]
    at.now = market.asOf = beijing(`${DAY}T15:04:40`)
    await near.query(undefined)
    at.now = beijing(`${DAY}T15:05:10`)
    const clock: ServiceClock = { now: () => at.now, every: () => () => {} }
    startDailyArchive({
      clock,
      archive,
      jobs: [
        {
          key: 'cn.nearLimit',
          load: (date) => near.query(date),
          latestOnly: true,
          urgent: true,
          lack: (table) => table.source.incomplete,
        },
      ],
    })
    await vi.waitFor(async () => expect((await archive.read(DAY, 'cn.nearLimit'))?.rows).toHaveLength(1))
  })

  it('分时里没有今天：当没取到，不画一条只有一个点的路；刚开盘那一分钟除外', async () => {
    const { at, market, days, near } = setup()
    days.mockResolvedValue({ name: null, days: [{ date: '2026-10-21', prevClose: 9, points: [] }] })
    market.stocks = [stock('000001', quote('20261022100000', 10.9))]
    await expect(near.query(undefined)).rejects.toThrow('分时里没有')
    at.now = market.asOf = beijing(`${DAY}T09:30:20`)
    market.stocks = [stock('000001', quote('20261022093015', 10.9))]
    expect((await near.query(undefined)).rows).toHaveLength(1)
  })

  it('跳过了一分钟、又离涨停近的票：隔几分钟重取一次补上，不是每一轮都取', async () => {
    const { at, market, days, near } = setup()
    for (let minute = 0; minute <= 12; minute += 2) {
      const time = `10:${String(minute).padStart(2, '0')}`
      at.now = market.asOf = beijing(`${DAY}T${time}:30`)
      market.stocks = [
        stock('000001', quote(`20261022${time.replace(':', '')}30`, 10.9, { high: 11 })),
        stock('000002', quote(`20261022${time.replace(':', '')}30`, 10.1, { high: 11 })),
      ]
      await near.query(undefined)
    }
    const asked = days.mock.calls.map(([symbol]) => symbol.code)
    expect(asked.filter((code) => code === '000001')).toHaveLength(3)
    expect(asked.filter((code) => code === '000002')).toHaveLength(1)
  })

  it('新一天 9 点起不再补昨天的，也不去拉全市场行情', async () => {
    const { at, market, near, days } = setup()
    market.stocks = [stock('000001', quote('20261022150003', 10.9))]
    market.asOf = beijing(`${DAY}T15:00:03`)
    at.now = beijing('2026-10-23T09:05:00')
    await expect(near.query(DAY)).rejects.toMatchObject({ reason: { code: 'source_unsupported' } })
    expect(days).not.toHaveBeenCalled()
    at.now = beijing('2026-10-23T08:00:00')
    expect((await near.query(DAY)).rows).toHaveLength(1)
  })
})
