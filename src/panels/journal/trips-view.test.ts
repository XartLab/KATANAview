// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  buildTrips,
  statsByCurrency,
  utcClock,
  type Account,
  type JournalFilter,
  type Tag,
  type TripFill,
  type TripReview,
} from '@katanaview/ledger'
import { activateLocale } from '../../i18n/i18n'
import { TRIPS_SORT, tripsColumnSpecs, tripsColumnSpecsFor } from '../ledger-tables/journal-columns'
import { tripsColumns } from './trips-columns'
import { tripMistakeNames, tripRows, tripStatusText } from './trips-view'

const SPEC = {
  ref: 'BTCUSDT.BINANCE',
  kind: 'linear' as const,
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.01',
  contractSize: '1',
  qtyStep: '0.001',
}
const spec = { ...SPEC, allowShort: true } as unknown as Parameters<typeof buildTrips>[1]
const T = (day: number, hour: number) => Date.UTC(2026, 9, day, hour)
let seq = 0
const fill = (id: string, side: 'buy' | 'sell', qty: string, price: string, time: number, fee = '0'): TripFill => ({
  id,
  kind: 'fill',
  side,
  qty,
  price,
  time,
  seq: seq++,
  fees: fee === '0' ? [] : [{ kind: 'commission', amount: fee, currency: 'USDT' }],
})
const account = (id: string, over: Partial<Account> = {}) =>
  ({ id, name: id, source: 'manual', currency: 'USDT', archivedAt: null, ...over }) as Account
const all: JournalFilter = {
  period: 'all',
  from: '',
  to: '',
  account: '',
  source: '',
  instrument: '',
  playbook: '',
  fills: '',
}
const scope = (accountId: string, instrument = SPEC.ref) => ({ accountId, instrument })

// a1：一笔已平的多头（含加仓）、一笔进行中的空头；a2：只卖出的现货式缺开仓
const trips = [
  ...buildTrips(
    [
      fill('f1', 'buy', '1', '100', T(5, 10)),
      fill('f2', 'buy', '1', '110', T(5, 11)),
      fill('f3', 'sell', '2', '120', T(5, 12), '0.5'),
      fill('f4', 'sell', '1', '200', T(7, 9)),
    ],
    spec,
    scope('a1'),
  ),
  ...buildTrips(
    [fill('g1', 'buy', '1', '9', T(6, 9)), fill('g2', 'sell', '3', '10', T(6, 10))],
    { ...spec, allowShort: false } as unknown as Parameters<typeof buildTrips>[1],
    scope('a2', 'ETH@x'),
  ),
]
const rows = (filter = all, reviews: TripReview[] = [], accounts = [account('a1'), account('a2')]) =>
  tripRows({ trips, reviews, accounts, filter, now: T(8, 0), clock: utcClock })

describe('交易页的行', () => {
  it('行数等于台账派生的笔数（不过滤时）', () => {
    expect(trips.length).toBeGreaterThan(1)
    expect(rows()).toHaveLength(trips.length)
  })
  it('进行中的标「进行中」，盈亏只含已平的部分；已平的标「已平」', () => {
    const open = rows().filter((row) => row.status === 'open')
    const closed = rows().filter((row) => row.status === 'closed')
    expect(open).toHaveLength(1)
    expect(tripStatusText(open[0])).toBe('进行中')
    expect(open[0].closeTime).toBeNull()
    expect(open[0].holdMs).toBeNull()
    expect(closed.length).toBeGreaterThan(0)
    expect(tripStatusText(closed[0])).toMatch(/^已平/)
  })
  it('缺开仓的标出来', () => {
    const missing = rows().filter((row) => row.missingOpen)
    expect(missing).toHaveLength(1)
    expect(missing[0].accountId).toBe('a2')
    expect(tripStatusText(missing[0])).toBe('已平（缺开仓）')
  })
  it('按过滤行筛：账户、品种、时段（开仓时间）', () => {
    expect(rows({ ...all, account: 'a2' })).toHaveLength(1)
    expect(rows({ ...all, instrument: 'ETH@x' })).toHaveLength(1)
    expect(rows({ ...all, period: 'custom', from: '2026-10-06', to: '2026-10-06' }).map((r) => r.accountId)).toEqual([
      'a2',
    ])
  })
  it('归档账户的不列；回放估算账户默认被成交精度筛掉', () => {
    expect(rows(all, [], [account('a1', { archivedAt: 1 }), account('a2')]).map((r) => r.accountId)).toEqual(['a2'])
    const bar = account('a2', { source: 'replay', replay: { fidelity: 'bar' } } as Partial<Account>)
    expect(rows({ ...all, fills: 'real' }, [], [account('a1'), bar]).every((r) => r.accountId === 'a1')).toBe(true)
  })
  it('复盘：有复盘的标有，剧本过滤看复盘里的剧本，错误类型取标签名', () => {
    const first = trips[0]
    const review = { id: first.id, accountId: 'a1', note: '', playbookId: 'p1', tagIds: ['t1', 'gone'] } as TripReview
    const tags = [{ id: 't1', name: '追高' }] as Tag[]
    const reviewed = rows(all, [review]).find((row) => row.id === first.id)!
    expect(reviewed.reviewed).toBe(true)
    expect(rows().find((row) => row.id === first.id)!.reviewed).toBe(false)
    expect(tripMistakeNames(reviewed, tags)).toBe('追高')
    expect(rows({ ...all, playbook: 'p1' }, [review]).map((r) => r.id)).toEqual([first.id])
  })
})

describe('给统计用的行（forStats，#579）', () => {
  const stat = (filter = all, reviews: TripReview[] = [], closePlaybook?: (id: string) => string | null) =>
    tripRows({
      trips,
      reviews,
      accounts: [account('a1'), account('a2')],
      filter,
      now: T(8, 0),
      clock: utcClock,
      forStats: true,
      closePlaybook,
    })
  it('时段按平仓时间算（交易页按开仓时间）：10-04 夜里开仓、10-05 凌晨平仓的一笔在 10-05 里', () => {
    const overnight = buildTrips(
      [fill('h1', 'buy', '1', '100', T(4, 23)), fill('h2', 'sell', '1', '101', T(5, 1))],
      spec,
      scope('a3'),
    )
    const input = (filter: JournalFilter, forStats: boolean) =>
      tripRows({
        trips: overnight,
        reviews: [],
        accounts: [account('a3')],
        filter,
        now: T(8, 0),
        clock: utcClock,
        forStats,
      })
    const day = (d: number) => ({ ...all, period: 'custom' as const, from: `2026-10-0${d}`, to: `2026-10-0${d}` })
    expect(input(day(5), true)).toHaveLength(1)
    expect(input(day(4), true)).toHaveLength(0)
    // 交易页仍按开仓时间
    expect(input(day(5), false)).toHaveLength(0)
    expect(input(day(4), false)).toHaveLength(1)
    // 进行中的那笔 10-07 开仓、没有平仓时间：退回按开仓时间，不凭空消失
    const day7 = { ...all, period: 'custom' as const, from: '2026-10-07', to: '2026-10-07' }
    expect(stat(day7).map((r) => r.status)).toEqual(['open'])
  })
  it('剧本：复盘里挂的优先，没挂用最后一次平仓成交上挂的；交易页只看复盘', () => {
    const first = trips[0]
    const review = { id: first.id, accountId: 'a1', note: '', playbookId: 'p1', tagIds: [] } as unknown as TripReview
    const onClose = (fillId: string) => (fillId === 'f3' ? 'p2' : null)
    expect(stat(all, [], onClose).find((r) => r.id === first.id)!.playbookId).toBe('p2')
    expect(stat(all, [review], onClose).find((r) => r.id === first.id)!.playbookId).toBe('p1')
    expect(rows(all, []).find((r) => r.id === first.id)!.playbookId).toBeNull()
    expect(stat({ ...all, playbook: 'p2' }, [], onClose).map((r) => r.id)).toEqual([first.id])
  })
  it('行直接喂统计：已平的笔进，进行中的不进；分批平的一笔只算一笔', () => {
    const [stats] = statsByCurrency(stat(), { clock: utcClock })
    // a1 的多头：买 1@100、买 1@110、卖 2@120（费 0.5）一笔，净 29.5；a2 缺开仓的那笔：毛 (10−9)×1 = 1
    expect(stats).toMatchObject({ currency: 'USDT', trades: 2, wins: 2, incomplete: 1 })
    expect(stats.netPnl.toFixed()).toBe('30.5')
  })
})

describe('交易表的列', () => {
  const columns = tripsColumns({
    accountName: (id) => `账户 ${id}`,
    playbooks: [{ id: 'p1', icon: '', name: '突破' }] as never,
    tags: [{ id: 't1', name: '追高' }] as Tag[],
    places: () => ({ price: 2, qty: 3 }),
    excursion: { trips: new Map(), specs: new Map(), peek: () => undefined },
  })
  const col = (id: string) => columns.find((c) => c.id === id)!
  it('每一列都有列配置里的定义，默认排序指着存在的列', () => {
    expect(columns.map((c) => c.id)).toEqual(tripsColumnSpecs.map((s) => s.id))
    expect(columns.some((c) => c.id === TRIPS_SORT.split(':')[0])).toBe(true)
  })
  it('列序先看钱：品种、方向、数量、净盈亏在前，进出场时间、价格接着，手续费、复盘与账户靠后', () => {
    const ids = tripsColumnSpecs.map((s) => s.id)
    expect(ids.slice(0, 9)).toEqual([
      'trips-instrument',
      'trips-direction',
      'trips-qty',
      'trips-net',
      'trips-open',
      'trips-close',
      'trips-entry',
      'trips-exit',
      'trips-hold',
    ])
    expect(ids.indexOf('trips-gross')).toBeGreaterThan(ids.indexOf('trips-hold'))
    expect(ids.indexOf('trips-fees')).toBeGreaterThan(ids.indexOf('trips-gross'))
    expect(ids.at(-1)).toBe('trips-account')
    // 前四列（品种、方向、数量、净盈亏）加起来不到 400px：宽 1120 的面板里净盈亏一定在第一屏
    const width = tripsColumnSpecs.slice(0, 4).reduce((sum, spec) => sum + spec.width, 0)
    expect(width).toBeLessThan(400)
  })
  it('只有一个账户时账户列默认不显示，两个以上才显示', () => {
    const visible = (count: number) =>
      tripsColumnSpecsFor(count).find((spec) => spec.id === 'trips-account')?.visible ?? true
    expect(visible(0)).toBe(false)
    expect(visible(1)).toBe(false)
    expect(visible(2)).toBe(true)
  })
  it('已平的一笔：方向、进出场、时长、净盈亏、手续费', () => {
    const row = rows().find((r) => r.accountId === 'a1' && r.status === 'closed')!
    expect(col('trips-account').text(row)).toBe('账户 a1')
    expect(col('trips-direction').text(row)).toBe('多')
    // 加仓两次共 2 个：数量写这一笔最大的持仓量，不是第一张单的 1
    expect(col('trips-qty').text(row)).toBe('2.000')
    expect(col('trips-entry').text(row)).toBe('105.00')
    expect(col('trips-exit').text(row)).toBe('120.00')
    expect(col('trips-hold').text(row)).toBe('2 小时')
    // 毛 (120−100)+(120−110)=30，手续费 0.5
    expect(col('trips-net').text(row)).toBe('+29.50')
    expect(col('trips-fees').text(row)).toBe('0.50 USDT')
    expect(col('trips-status').text(row)).toBe('已平')
  })
  it('进行中的一笔：出场写进行中、没有均价和时长，排序时排在最后', () => {
    const row = rows().find((r) => r.status === 'open')!
    expect(col('trips-close').text(row)).toBe('进行中')
    expect(col('trips-close').sort?.(row)).toBeUndefined()
    expect(col('trips-exit').text(row)).toBe('—')
    expect(col('trips-hold').text(row)).toBe('—')
    expect(col('trips-net').text(row)).toBe('0.00')
  })
})

describe('英文界面', () => {
  it('状态列、方向列切到英文后写英文', async () => {
    await activateLocale('en')
    try {
      const open = rows().find((r) => r.status === 'open')!
      const missing = rows().find((r) => r.missingOpen)!
      expect(tripStatusText(open)).toBe('Open')
      expect(tripStatusText(missing)).toBe('Closed (entry missing)')
      expect(tripsColumnSpecs.find((spec) => spec.id === 'trips-qty')?.label).toBeDefined()
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
