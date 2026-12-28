// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnContinuousLive, createCnDetector, inCnWatchHours } from './cn-watch'
import type { DatasetRow } from './wire/dataset'

/** 北京时间的一刻。 */
const at = (clock: string, date = '2026-10-21') => Date.parse(`${date}T${clock}+08:00`)

const change = (type: string, symbol: string, clock: string, changePercent = 10, date?: string): DatasetRow => ({
  time: at(clock, date),
  symbol: `${symbol}.XSHG`,
  name: `票${symbol}`,
  type,
  group: 'price',
  price: 12.34,
  changePercent,
  volume: null,
  amount: null,
  detail: '',
})

/** 上游的顺序：最新的在前。 */
const newestFirst = (rows: DatasetRow[]) => [...rows].sort((a, b) => (b.time as number) - (a.time as number))

describe('A 股异动探测（#2236）', () => {
  it('涨停 → 炸板 → 回封：一段一段喂进来，按发生的次序各出一条，回封认得出是同一只打开过又封回', () => {
    const detector = createCnDetector()
    const now = at('10:00')
    expect(detector.poll({ changes: [], now })).toEqual([])

    const seal = change('limit_up_seal', '600519', '10:15')
    const first = detector.poll({ changes: [seal], now: at('10:16') })
    expect(first.map((event) => [event.kind, event.code, event.subject])).toEqual([
      ['limit_up', 'cn.limit_up', '600519.XSHG'],
    ])
    expect(first[0]).toMatchObject({ name: '票600519', at: at('10:15'), price: 12.34, changePercent: 10 })

    const open = change('limit_up_open', '600519', '10:30', 8.6)
    const second = detector.poll({ changes: newestFirst([seal, open]), now: at('10:31') })
    expect(second.map((event) => event.kind)).toEqual(['limit_broken'])

    const reseal = change('limit_up_seal', '600519', '10:45')
    const third = detector.poll({ changes: newestFirst([seal, open, reseal]), now: at('10:46') })
    expect(third.map((event) => event.kind)).toEqual(['resealed'])
    expect(third[0].code).toBe('cn.resealed')
  })

  it('一次取到整段（涨停、炸板、回封都在这一轮里）：按时间先后出三条', () => {
    const detector = createCnDetector()
    detector.poll({ changes: [], now: at('10:00') })
    const rows = newestFirst([
      change('limit_up_seal', '600519', '10:15'),
      change('limit_up_open', '600519', '10:30'),
      change('limit_up_seal', '600519', '10:45'),
    ])
    expect(detector.poll({ changes: rows, now: at('10:46') }).map((event) => event.kind)).toEqual([
      'limit_up',
      'limit_broken',
      'resealed',
    ])
  })

  it('同一条异动再取到不重复出；第一次取到的只记下、不出（服务晚开，早上的涨停不当新消息）', () => {
    const detector = createCnDetector()
    const rows = [change('limit_up_seal', '600519', '09:40'), change('limit_up_open', '000001', '09:50', 7)]
    expect(detector.poll({ changes: rows, now: at('10:00') })).toEqual([])
    expect(detector.poll({ changes: rows, now: at('10:01') })).toEqual([])
    // 基线里的炸板记着：之后这只封回来，认得是回封。
    const reseal = change('limit_up_seal', '000001', '10:20')
    expect(detector.poll({ changes: [...rows, reseal], now: at('10:21') }).map((e) => e.kind)).toEqual(['resealed'])
  })

  it('封回来要在打开的同一天：昨天炸了板、今天封涨停是涨停，不是回封', () => {
    const detector = createCnDetector()
    const yesterday = change('limit_up_open', '600519', '14:30', 8, '2026-10-20')
    detector.poll({ changes: [yesterday], now: at('09:00') })
    const today = change('limit_up_seal', '600519', '09:40')
    expect(detector.poll({ changes: [yesterday, today], now: at('09:41') }).map((e) => e.kind)).toEqual(['limit_up'])
  })

  it('快速拉升、快速下跌：上游「火箭发射」「高台跳水」「加速下跌」原样带出涨跌幅（下限由规则筛）；别的类型（大单、跳空……）不认', () => {
    const detector = createCnDetector()
    detector.poll({ changes: [], now: at('09:30') })
    const rows = [
      change('rocket_launch', '300750', '09:45', 5),
      change('rocket_launch', '300751', '09:46', 1.2),
      change('large_buy', '300752', '09:47', 6),
      change('gap_up', '300753', '09:48', 6),
      change('high_dive', '300754', '09:48', -6),
      change('accelerate_down', '300755', '09:48', -3),
    ]
    const events = detector.poll({ changes: newestFirst(rows), now: at('09:49') })
    expect(events.map((event) => [event.kind, event.subject, event.changePercent])).toEqual([
      ['rocket', '300750.XSHG', 5],
      ['rocket', '300751.XSHG', 1.2],
      ['dive', '300754.XSHG', -6],
      ['dive', '300755.XSHG', -3],
    ])
  })

  it('跌停、跌停翘板：封跌停与打开跌停各出一条', () => {
    const detector = createCnDetector()
    detector.poll({ changes: [], now: at('09:30') })
    const rows = [change('limit_down_seal', '600001', '10:00', -10), change('limit_down_open', '600001', '10:20', -8)]
    expect(detector.poll({ changes: newestFirst(rows), now: at('10:21') }).map((event) => event.code)).toEqual([
      'cn.limit_down',
      'cn.limit_down_open',
    ])
  })

  it('连续竞价时段：09:30–11:30、13:00–15:00 是，集合竞价、午休、收盘后、周末不是', () => {
    expect(cnContinuousLive(at('09:25'))).toBe(false)
    expect(cnContinuousLive(at('09:30'))).toBe(true)
    expect(cnContinuousLive(at('11:31'))).toBe(false)
    // 收午盘前几秒的事当场取、当场推：11:30 后也多留一个宽限。
    expect(cnContinuousLive(at('11:30'), 60_000)).toBe(true)
    expect(inCnWatchHours(at('11:30'), 60_000)).toBe(true)
    expect(inCnWatchHours(at('11:31'), 60_000)).toBe(false)
    expect(cnContinuousLive(at('13:00'))).toBe(true)
    expect(cnContinuousLive(at('15:00'))).toBe(false)
    expect(cnContinuousLive(at('15:00'), 60_000)).toBe(true)
    expect(cnContinuousLive(at('10:00', '2026-10-24'))).toBe(false)
  })

  it('一张表取不到（null）不影响另一张；取到之前不算基线：后来第一次取到才只记下', () => {
    const detector = createCnDetector()
    expect(detector.poll({ changes: null, now: at('09:35') })).toEqual([])
    const seal = change('limit_up_seal', '600519', '09:40')
    // 个股异动这是第一次取到：记下、不出。
    expect(detector.poll({ changes: [seal], now: at('09:41') })).toEqual([])
    const next = change('limit_up_seal', '000001', '09:50')
    expect(detector.poll({ changes: [seal, next], now: at('09:51') }).map((e) => e.subject)).toEqual(['000001.XSHG'])
  })

  it('认不得的行（没有时间或品种）跳过，不抛', () => {
    const detector = createCnDetector()
    detector.poll({ changes: [], now: at('09:30') })
    const junk: DatasetRow = { time: null, symbol: '', name: '', type: 'limit_up_seal' }
    expect(detector.poll({ changes: [junk], now: at('09:31') })).toEqual([])
  })

  // 审阅（PR #2247）：周末、节假日、09:15 前上游回的是上一交易日的整张表，不能当成新事再报；去重按交易日、保留到上游不再给这一行为止。
  describe('跨周末、节假日、隔夜', () => {
    const FRI = '2026-11-20'
    const SAT = '2026-11-21'
    const SUN = '2026-11-22'
    const MON = '2026-11-23'

    it('周五 10:15 涨停：周六、周日、周一 08:00 上游还给周五那张表，一条也不再出；周一开盘后的新涨停才出', () => {
      const detector = createCnDetector()
      const friday = [change('limit_up_seal', '600519', '10:15', 10, FRI)]
      expect(detector.poll({ changes: friday, now: at('11:00', FRI) })).toEqual([])
      for (const [date, clock] of [
        [FRI, '15:30'],
        [SAT, '12:00'],
        [SUN, '09:00'],
        [SUN, '10:16'],
        [SUN, '10:17'],
        [MON, '08:00'],
        [MON, '09:10'],
      ] as const)
        expect(detector.poll({ changes: friday, now: at(clock, date) }), `${date} ${clock}`).toEqual([])
      // 周一 09:20 上游换成周一的表：周五的行不在了，周一的新涨停是新事。
      const monday = [change('limit_up_seal', '000001', '09:18', 10, MON)]
      expect(detector.poll({ changes: monday, now: at('09:20', MON) }).map((e) => e.subject)).toEqual(['000001.XSHG'])
    })

    it('盘外（非交易日、09:15 前）上游给的表只记下、不出事件：周日服务才起来，周五的涨停也不报', () => {
      const detector = createCnDetector()
      const friday = [
        change('limit_up_seal', '600519', '10:15', 10, FRI),
        change('limit_up_open', '600519', '11:00', 8, FRI),
      ]
      expect(detector.poll({ changes: friday, now: at('10:00', SUN) })).toEqual([])
      const later = [...friday, change('limit_up_seal', '000001', '14:00', 10, FRI)]
      expect(detector.poll({ changes: later, now: at('10:01', SUN) })).toEqual([])
      expect(detector.poll({ changes: later, now: at('08:00', MON) })).toEqual([])
    })

    it('国庆长假（休市九天）：节前最后一个交易日的表一直给到节后开盘，也不重报', () => {
      const detector = createCnDetector()
      const before = [change('limit_up_seal', '600519', '10:15', 10, '2026-09-30')]
      detector.poll({ changes: before, now: at('11:00', '2026-09-30') })
      for (const date of ['2026-10-01', '2026-10-04', '2026-10-07'])
        expect(detector.poll({ changes: before, now: at('10:20', date) }), date).toEqual([])
      expect(detector.poll({ changes: before, now: at('08:00', '2026-10-08') })).toEqual([])
    })

    it('盘中上游某一轮回空表：键不清，下一轮同一张表回来不重报（审阅 #2247 复审）', () => {
      const detector = createCnDetector()
      const row = change('limit_up_seal', '600519', '09:40', 10, MON)
      detector.poll({ changes: [], now: at('09:30', MON) })
      expect(detector.poll({ changes: [row], now: at('09:42', MON) }).map((e) => e.kind)).toEqual(['limit_up'])
      expect(detector.poll({ changes: [], now: at('09:43', MON) })).toEqual([])
      expect(detector.poll({ changes: [row], now: at('09:44', MON) })).toEqual([])
      // 取数失败（null）同样不清。
      detector.poll({ changes: null, now: at('09:45', MON) })
      expect(detector.poll({ changes: [row], now: at('09:46', MON) })).toEqual([])
    })

    it('个股异动的去重键留到上游不再给这一行：隔了很多天上游还给着，就一直不重报；上游不再给了，键才清掉', () => {
      const detector = createCnDetector()
      const row = change('limit_up_seal', '600519', '10:15', 10, FRI)
      detector.poll({ changes: [row], now: at('11:00', FRI) })
      for (const clock of ['10:30', '10:31', '10:32'])
        expect(detector.poll({ changes: [row], now: at(clock, '2026-11-30') }), clock).toEqual([])
      // 上游换了一张新表（不含这一行）后，同样的行（同类型、品种、时间）才被当作新事。
      detector.poll({ changes: [], now: at('10:33', '2026-11-30') })
      expect(detector.poll({ changes: [row], now: at('10:34', '2026-11-30') }).map((e) => e.kind)).toEqual(['limit_up'])
    })
  })
})
