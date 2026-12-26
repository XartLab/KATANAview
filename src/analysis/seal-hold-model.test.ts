// SPDX-License-Identifier: AGPL-3.0-only
// 「封得牢吗」的纯计算：剩几成、每一回的最薄处、往回拖时后来开没开、薄与不薄各开了几回、封单带断在该断的地方。
import { describe, expect, it } from 'vite-plus/test'
import { sealRowOf, type SealRowView } from './seal-book-model'
import { holdAnswer, holdRow, holdTrack, ribbonPath, sortHold, thinPoints, thinTenths } from './seal-hold-model'

const at = (hhmm: string) => Date.parse(`2026-12-24T${hhmm}+08:00`)
type EventSpec = [time: string, kind: 'seal' | 'drop' | 'open' | 'reseal', amount: number | null, before: number | null]

/** 一行 cn.seals：trail 是 [时刻, 封单额（万）]，事件带那一刻的封单额（万）。 */
function row(
  symbol: string,
  trail: [string, number][],
  events: EventSpec[],
  patch: Record<string, unknown> = {},
): SealRowView {
  const wan = (value: number | null) => (value === null ? null : value * 1e4)
  const last = trail.at(-1)?.[1] ?? 0
  return sealRowOf({
    symbol,
    name: symbol,
    side: 'up',
    status: last > 0 ? 'real' : 'none',
    amount: last > 0 ? last * 1e4 : null,
    opens: events.filter(([, kind]) => kind === 'open').length,
    events: JSON.stringify(events.map(([time, kind, amount, before]) => [at(time), kind, wan(amount), wan(before)])),
    trail: JSON.stringify(trail.map(([time, amount]) => [at(time), amount * 1e4])),
    ...patch,
  })!
}

/** 09:40 封住、最厚 1000 万，10:00 剩 200 万，10:20 开板（开之前 100 万），10:40 回封 500 万，一直到 11:00。 */
const leaky = row(
  'A',
  [
    ['09:40', 800],
    ['09:50', 1000],
    ['10:00', 200],
    ['10:05', 200],
    ['10:20', 0],
    ['10:30', 0],
    ['10:40', 500],
    ['11:00', 500],
  ],
  [
    ['09:40:20', 'seal', 800, null],
    ['10:00:10', 'drop', 200, 900],
    ['10:20:30', 'open', null, 100],
    ['10:40:10', 'reseal', 500, null],
  ],
)
/** 09:31 封住，封单只涨不跌。 */
const solid = row(
  'B',
  [
    ['09:31', 3000],
    ['10:05', 4000],
    ['10:30', 5000],
    ['11:00', 6000],
  ],
  [['09:31:10', 'seal', 3000, null]],
)

describe('一只票的走势', () => {
  it('剩几成是此刻封单除以当天到此刻最厚的，不拿后面才出现的最厚去比', () => {
    const track = holdTrack(leaky)
    expect(track.points.map((point) => [point.m, point.left])).toEqual([
      [10, 1],
      [20, 1],
      [30, 0.2],
      [35, 0.2],
      [50, 0],
      [60, 0],
      [70, 0.5],
      [90, 0.5],
    ])
    expect(holdTrack(solid).points.map((point) => point.left)).toEqual([1, 1, 1, 1])
  })

  it('一回从封住到开板，最薄处算上开板前最后一次的封单', () => {
    const [first, second, ...rest] = holdTrack(leaky).spells
    expect(rest).toEqual([])
    expect(first).toMatchObject({ to: 50.5, low: 0.1 })
    expect(first!.from).toBeCloseTo(10 + 1 / 3)
    expect(second).toMatchObject({ to: null, low: 0.5 })
  })

  it('同一分钟里先增厚再骤减：骤减前的封单额也算最厚', () => {
    const track = holdTrack(
      row(
        'I',
        [['09:40', 200]],
        [
          ['09:40:10', 'seal', 100, null],
          ['09:40:40', 'drop', 200, 1000],
        ],
      ),
    )
    expect(track.points).toEqual([{ m: 10, amount: 2e6, left: 0.2 }])
    expect(track.spells).toMatchObject([{ to: null, low: 0.2 }])
    expect(holdRow(track, null, 0.5)).toMatchObject({ group: 'shaky', left: 0.2 })
  })

  it('分钟走势记的是那一分钟最后一次：封住后只增厚的不算薄过', () => {
    const [spell] = holdTrack(row('J', [['09:40', 1000]], [['09:40:10', 'seal', 100, null]])).spells
    expect(spell).toMatchObject({ to: null, low: 1 })
  })

  it('同一分钟里开了又封回：那一分钟最后的封单算回封这一回的', () => {
    const { spells } = holdTrack(
      row(
        'K',
        [
          ['09:40', 1000],
          ['09:50', 100],
        ],
        [
          ['09:40:10', 'seal', 1000, null],
          ['09:50:10', 'open', null, 1000],
          ['09:50:40', 'reseal', 100, null],
        ],
      ),
    )
    expect(spells).toMatchObject([{ low: 1 }, { to: null, low: 0.1 }])
  })

  it('上午收盘那一分钟排在下午开盘的事前面', () => {
    const { spells } = holdTrack(
      row(
        'L',
        [
          ['11:30', 1000],
          ['13:00', 100],
        ],
        [
          ['11:29:50', 'seal', 1000, null],
          ['13:00:10', 'open', null, 1000],
          ['13:00:40', 'reseal', 100, null],
        ],
      ),
    )
    expect(spells).toMatchObject([{ low: 1 }, { to: null, low: 0.1 }])
  })
})

describe('此刻与往回拖', () => {
  it('看现在：剩五成在六成的门槛下不稳，在五成的门槛上算稳', () => {
    const track = holdTrack(leaky)
    expect(holdRow(track, null, 0.6)).toMatchObject({ group: 'shaky', left: 0.5, opens: 1, later: null })
    expect(holdRow(track, null, 0.5)).toMatchObject({ group: 'firm' })
  })

  it('往回拖到 10:05：那时剩两成、还没开过板，后来开了', () => {
    expect(holdRow(holdTrack(leaky), 35, 0.5)).toMatchObject({ group: 'shaky', left: 0.2, opens: 0, later: true })
    expect(holdRow(holdTrack(solid), 35, 0.5)).toMatchObject({ group: 'firm', later: false })
  })

  it('往回拖到 10:30：开着板；拖到封住之前：不列', () => {
    expect(holdRow(holdTrack(leaky), 60, 0.5)).toMatchObject({ group: 'open', opens: 1, amount: null })
    expect(holdRow(holdTrack(leaky), 5, 0.5)).toBeNull()
  })

  it('开板那一分钟（10:20:30 开）：看的是这一分钟结束时，已经开了，不会从列表里漏掉', () => {
    expect(holdRow(holdTrack(leaky), 50, 0.5)).toMatchObject({ group: 'open', opens: 1 })
  })

  it('服务中途没开、走势断了：不拿断之前的封单当那一刻的', () => {
    expect(holdRow(holdTrack(leaky), 42, 0.5)).toMatchObject({ group: 'unknown', amount: null, left: null })
  })

  it('停牌、没取到盘口的不算稳也不算开了', () => {
    const dark = row('C', [], [], { status: 'pending', reason: 'suspended' })
    expect(holdRow(holdTrack(dark), null, 0.5)).toMatchObject({ group: 'unknown', left: null })
    expect(holdRow(holdTrack(dark), 60, 0.5)).toBeNull()
  })

  it('没有走势的真封票不硬说它剩几成', () => {
    const fresh = row('D', [], [], { status: 'real', amount: 1e6 })
    expect(holdRow(holdTrack(fresh), null, 0.9)).toMatchObject({ group: 'firm', left: null, amount: 1e6 })
  })
})

describe('答案', () => {
  const rowsAt = (time: number | null, thin: number) =>
    [leaky, solid].flatMap((item) => holdRow(holdTrack(item), time, thin) ?? [])

  it('看现在数的是回数：薄过的一回开了，没薄过的两回都没开', () => {
    expect(holdAnswer(rowsAt(null, 0.3), null, 0.3)).toEqual({
      shaky: 0,
      thin: { total: 1, opened: 1 },
      thick: { total: 2, opened: 0 },
    })
  })

  it('往回拖数的是那一刻的票：不稳的一只后来开了，稳的一只没开', () => {
    expect(holdAnswer(rowsAt(35, 0.3), 35, 0.3)).toEqual({
      shaky: 1,
      thin: { total: 1, opened: 1 },
      thick: { total: 1, opened: 0 },
    })
  })

  it('不稳的排最前、剩得少的先，稳的按封单额，开了的靠后', () => {
    const open = row(
      'E',
      [
        ['09:40', 100],
        ['09:50', 0],
      ],
      [
        ['09:40:00', 'seal', 100, null],
        ['09:50:00', 'open', null, 90],
      ],
    )
    const big = row('F', [['09:40', 9000]], [['09:40:00', 'seal', 9000, null]])
    const rows = [solid, open, leaky, big].flatMap((item) => holdRow(holdTrack(item), null, 0.6) ?? [])
    expect(sortHold(rows).map((item) => item.track.row.symbol)).toEqual(['A', 'F', 'B', 'E'])
  })

  it('往回拖时，开着的按那一刻以前最后开的先排，不看后来又开的', () => {
    const early = row(
      'M',
      [
        ['09:40', 100],
        ['10:00', 0],
        ['11:20', 0],
        ['13:30', 100],
        ['14:00', 0],
      ],
      [
        ['09:40:00', 'seal', 100, null],
        ['10:00:00', 'open', null, 100],
        ['13:30:00', 'reseal', 100, null],
        ['14:00:00', 'open', null, 100],
      ],
    )
    const late = row(
      'N',
      [
        ['09:40', 100],
        ['11:00', 0],
        ['11:20', 0],
      ],
      [
        ['09:40:00', 'seal', 100, null],
        ['11:00:00', 'open', null, 100],
      ],
    )
    const order = (time: number | null) =>
      sortHold([early, late].flatMap((item) => holdRow(holdTrack(item), time, 0.5) ?? [])).map(
        (item) => item.track.row.symbol,
      )
    expect(order(110)).toEqual(['N', 'M'])
    expect(order(null)).toEqual(['M', 'N'])
  })
})

describe('封单带', () => {
  it('没封死的分钟、没取到的分钟都断开，午休不断', () => {
    const points = holdTrack(
      row(
        'G',
        [
          ['09:30', 100],
          ['09:31', 100],
          ['09:40', 100],
          ['09:41', 0],
          ['11:29', 100],
          ['11:30', 100],
          ['13:01', 100],
        ],
        [],
      ),
    ).points
    const path = ribbonPath(points)
    expect(path.match(/M/g)).toHaveLength(3)
    // 上午收盘那一格跟下午开盘那一格连着。
    expect(path).toContain('M119 1.00L120 1.00L121 1.00L122 1.00')
  })

  it('只画要的那几格；从没封死过的不画', () => {
    const { points } = holdTrack(leaky)
    // 10:00 与 10:05 两格隔得远，各是一段。
    expect(ribbonPath(points, (point) => point.left < 0.3).match(/M/g)).toHaveLength(2)
    expect(ribbonPath(holdTrack(row('H', [['09:31', 0]], [])).points)).toBe('')
  })
})

it('门槛读不懂时用起始值', () => {
  expect(['3', 2.5, '', '0', 'x', undefined].map(thinTenths)).toEqual([3, 2.5, 5, 5, 5, 5])
})

describe('thinPoints', () => {
  const points = (lefts: number[]) => lefts.map((left, m) => ({ m, amount: left * 100, left }))

  it('在门槛上下来回跳的几分钟连着涂；回升久了断开', () => {
    const jitter = points([1, 0.4, 0.6, 0.4, 0.6, 0.6, 0.4, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.4])
    expect([...thinPoints(jitter, 0.5)].map((point) => point.m)).toEqual([1, 2, 3, 4, 5, 6, 13])
  })

  it('开了板不连过去', () => {
    expect([...thinPoints(points([0.4, 0, 0.6, 0.4]), 0.5)].map((point) => point.m)).toEqual([0, 3])
  })
})

describe('只留了最近的事', () => {
  it('更早的首封丢了，这一回从看得到的第一件事算起', () => {
    const track = holdTrack(
      row(
        'A',
        [
          ['10:00', 100],
          ['10:05', 0],
          ['10:06', 90],
        ],
        [
          ['10:05', 'open', null, 40],
          ['10:06', 'reseal', 90, null],
        ],
      ),
    )
    expect(track.spells.map((spell) => [spell.from, spell.to])).toEqual([
      [35, 35],
      [36, null],
    ])
    expect(track.spells[0]!.low).toBeCloseTo(0.4)
  })
})
