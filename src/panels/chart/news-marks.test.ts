// SPDX-License-Identifier: AGPL-3.0-only
import { tooltipText, type Bar } from '@katanaview/chart'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import {
  buildNewsMarks,
  countText,
  daysToBars,
  impactOrder,
  markCache,
  markSize,
  markSpan,
  mergeDays,
  movesLine,
  newsEntries,
  newsGroupStyle,
  newsGroupTip,
  GROUP_TIP_ROWS,
  parseNewsDays,
  percentMove,
  priceMoves,
  signedPercent,
  topImpact,
  type MarkColors,
  type NewsDay,
} from './news-marks'

// 金样例（#2189 第 5 节）：605990.XSHG，交易日 2026-11-20 至 11-27，没有休市日（11-21、11-22 是周末，图上没有）。
const ORDER = new Map([
  ['公告', 0],
  ['政策与监管', 1],
  ['行业与题材', 2],
  ['公司经营', 3],
  ['外盘与宏观', 4],
  ['市场情绪', 5],
  ['其他', 6],
])
const COLORS: MarkColors = {
  series: (index) => `s${index + 1}`,
  other: 'other',
  moves: { up: 'UP', down: 'DOWN', flat: 'FLAT' },
}
/** 悬停说明拼成纯文本（图表包的 hitInfo 也这么拼）。 */
const tip = (mark: { tooltip: Parameters<typeof tooltipText>[0] }) => tooltipText(mark.tooltip)
const ZONE = 'Asia/Shanghai'

const day = (
  tradeDate: string,
  total: number,
  impact: Record<string, number>,
  direction: Record<string, number>,
  untagged = 0,
): NewsDay => ({
  tradeDate,
  total,
  untagged,
  impact: new Map(Object.entries(impact)),
  direction: new Map(Object.entries(direction)),
})

const DAYS: NewsDay[] = [
  day('2026-11-23', 1, { 公告: 1 }, { positive: 1 }),
  day('2026-11-24', 4, { 公告: 2, 市场情绪: 1 }, { positive: 2, negative: 1 }, 1),
  day('2026-11-25', 1, { 行业与题材: 1 }, { neutral: 1 }),
  day('2026-11-26', 1, { 公司经营: 1 }, { neutral: 1 }),
]

const dailyBars = (dates: string[]): Bar[] =>
  dates.map((date, index) => ({
    time: Date.parse(`${date}T00:00:00Z`),
    open: 10 + index,
    high: 12 + index,
    low: 9 + index,
    close: 11 + index,
    volume: 1,
  }))
const DATES = ['2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']

describe('news.days 长表拼回每天', () => {
  it('total、impact、direction、untagged 各归各的；没有新闻的天不出；按日期升序', () => {
    const row = (tradeDate: string, dimension: string, name: string | null, count: number): DatasetRow => ({
      key: `${tradeDate}|${dimension}|${name ?? ''}`,
      tradeDate,
      dimension,
      name,
      count,
    })
    const days = parseNewsDays([
      row('2026-11-24', 'total', null, 4),
      row('2026-11-24', 'impact', '公告', 2),
      row('2026-11-24', 'impact', '市场情绪', 1),
      row('2026-11-24', 'impact', '其他', 0),
      row('2026-11-24', 'direction', 'positive', 2),
      row('2026-11-24', 'untagged', null, 1),
      row('2026-11-23', 'total', null, 1),
      row('2026-11-22', 'total', null, 0),
      { tradeDate: 'bad', dimension: 'total', name: null, count: 3 },
    ])
    expect(days.map((item) => item.tradeDate)).toEqual(['2026-11-23', '2026-11-24'])
    expect(days[1]).toMatchObject({ total: 4, untagged: 1 })
    expect([...days[1].impact]).toEqual([
      ['公告', 2],
      ['市场情绪', 1],
    ])
  })
  it('分类表：按市场取名字到序号', () => {
    const rows: DatasetRow[] = [
      { market: 'cn', impact: '公告', order: 0, tagging: true },
      { market: 'us', impact: '财报与指引', order: 0, tagging: true },
    ]
    expect([...impactOrder(rows, 'cn')]).toEqual([['公告', 0]])
  })
})

describe('颜色与形状', () => {
  it('当天条数最多的类型定色；并列取分类表序号小的', () => {
    expect(
      topImpact(
        {
          impact: new Map([
            ['市场情绪', 1],
            ['公告', 2],
          ]),
        },
        ORDER,
      ),
    ).toBe('公告')
    expect(
      topImpact(
        {
          impact: new Map([
            ['市场情绪', 2],
            ['政策与监管', 2],
          ]),
        },
        ORDER,
      ),
    ).toBe('政策与监管')
    expect(topImpact({ impact: new Map() }, ORDER)).toBeNull()
  })
  it('直径 10 到 16 线性：窗口里最多的 16、一条的 10；99+', () => {
    expect(markSize(4, 4)).toBe(16)
    expect(markSize(1, 4)).toBe(10)
    expect(markSize(1, 1)).toBe(10)
    expect(markSize(2, 3)).toBe(13)
    expect(countText(99)).toBe('99')
    expect(countText(100)).toBe('99+')
  })
})

describe('金样例：日线', () => {
  const marks = buildNewsMarks({
    days: DAYS,
    bars: dailyBars(DATES),
    frame: { unit: 'D', n: 1 },
    zone: ZONE,
    order: ORDER,
    colors: COLORS,
  })
  it('每个有新闻的交易日一个，11-27 没有就不画', () => {
    expect(marks.map((mark) => mark.time)).toEqual(
      ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'].map((date) => Date.parse(`${date}T00:00:00Z`)),
    )
  })
  it('11-23：series-1 实心圆写 1，10 px，没有环', () => {
    expect(marks[0]).toMatchObject({ color: 's1', text: '1', size: 10, ring: false, hollow: false, shape: 'circle' })
  })
  it('11-24：series-1 加 series-other 细环，写 4，16 px', () => {
    expect(marks[1]).toMatchObject({ color: 's1', text: '4', size: 16, ring: true, ringColor: 'other', hollow: false })
  })
  it('11-25 series-3、11-26 series-4，都是 10 px', () => {
    expect(marks[2]).toMatchObject({ color: 's3', size: 10 })
    expect(marks[3]).toMatchObject({ color: 's4', size: 10 })
  })
  it('标记 id 带着覆盖的日期，点击时能读回来', () => {
    expect(markSpan(`mark:time:${marks[1].id}`)).toEqual({ from: '2026-11-24', to: '2026-11-24' })
    expect(markSpan('mark:series:1')).toBeNull()
  })
  it('悬停四行：日期条数、类型分布、方向、涨跌（图上自己的 K 线算）', () => {
    // 11-24 收盘 13，前一日 12：+8.33%；次日 14 比 13：+7.69%；5 日图上没有这么远：还没到
    expect(tip(marks[1])).toBe(
      [
        '2026-11-24 · 4 条',
        '公告 2 · 市场情绪 1 · 未标 1',
        '利好 2 · 利空 1 · 中性 0',
        '当日 +8.33% · 次日 +7.69% · 5 日 —（还没到）',
      ].join('\n'),
    )
  })
  it('第四行的涨跌数字按涨跌上色、等宽排；标签与「还没到」不上色', () => {
    const line = marks[1].tooltip[3]
    expect(Array.isArray(line)).toBe(true)
    const runs = line as readonly { text: string; color?: string; tabular?: boolean }[]
    const valued = runs.filter((run) => run.color !== undefined)
    expect(valued).toEqual([
      { text: '+8.33%', color: 'UP', tabular: true },
      { text: '+7.69%', color: 'UP', tabular: true },
    ])
    expect(runs.find((run) => run.text === '—（还没到）')).toEqual({ text: '—（还没到）' })
  })
  it('跌用跌色、平用中性色（颜色是宿主读出的 token，换了涨跌颜色设置就换）', () => {
    const runs = movesLine(
      {
        today: { text: '−1.00%', tone: 'down' },
        next: { text: '0.00%', tone: 'flat' },
        week: { text: '+2.00%', tone: 'up' },
      },
      { up: 'red', down: 'green', flat: 'grey' },
    )
    expect(runs.filter((run) => run.color).map((run) => [run.text, run.color])).toEqual([
      ['−1.00%', 'green'],
      ['0.00%', 'grey'],
      ['+2.00%', 'red'],
    ])
  })
  it('全部没标：空心圆，描边用 series-other；没有环', () => {
    const [only] = buildNewsMarks({
      days: [day('2026-11-23', 2, {}, {}, 2)],
      bars: dailyBars(DATES),
      frame: { unit: 'D', n: 1 },
      zone: ZONE,
      order: ORDER,
      colors: COLORS,
    })
    expect(only).toMatchObject({ hollow: true, color: 'other', ring: false })
    expect(tip(only).split('\n')[1]).toBe('未标 2')
  })
  it('「其他」类用 series-other 的颜色', () => {
    const [other] = buildNewsMarks({
      days: [day('2026-11-23', 1, { 其他: 1 }, {})],
      bars: dailyBars(DATES),
      frame: { unit: 'D', n: 1 },
      zone: ZONE,
      order: ORDER,
      colors: COLORS,
    })
    expect(other.color).toBe('other')
    expect(other.hollow).toBe(false)
  })
  it('条数大于等于 100 写 99+', () => {
    const [big] = buildNewsMarks({
      days: [day('2026-11-23', 130, { 公告: 130 }, {})],
      bars: dailyBars(DATES),
      frame: { unit: 'D', n: 1 },
      zone: ZONE,
      order: ORDER,
      colors: COLORS,
    })
    expect(big.text).toBe('99+')
  })
  it('只看公告：11-24 写 2，11-25、11-26 不在（它们没有公告，服务不返回）', () => {
    const only = buildNewsMarks({
      days: [day('2026-11-23', 1, { 公告: 1 }, { positive: 1 }), day('2026-11-24', 2, { 公告: 2 }, { positive: 2 })],
      bars: dailyBars(DATES),
      frame: { unit: 'D', n: 1 },
      zone: ZONE,
      order: ORDER,
      colors: COLORS,
    })
    expect(only.map((mark) => mark.text)).toEqual(['1', '2'])
  })
})

describe('落到哪一根', () => {
  it('5 分钟图：11-24 的标记在 11-24 09:30（北京时间）那一根', () => {
    const open = Date.parse('2026-11-24T09:30:00+08:00')
    const bars: Bar[] = [0, 5, 10].map((minutes) => ({
      time: open + minutes * 60_000,
      open: 1,
      high: 1,
      low: 1,
      close: 1,
      volume: 1,
    }))
    const before: Bar = { ...bars[0], time: Date.parse('2026-11-23T14:55:00+08:00') }
    const placed = daysToBars([DAYS[1]], [before, ...bars], { unit: 'M', n: 5 }, ZONE)
    expect([...placed.keys()]).toEqual([1])
  })
  it('周线：几天合进所在那一根，条数相加，颜色与环重新算；不合并就是两个标记（红线）', () => {
    const weekly: Bar[] = ['2026-11-16', '2026-11-23'].map((date, index) => ({
      time: Date.parse(`${date}T00:00:00Z`),
      open: 10,
      high: 12,
      low: 9,
      close: 11 + index,
      volume: 1,
    }))
    const marks = buildNewsMarks({
      days: DAYS,
      bars: weekly,
      frame: { unit: 'W', n: 1 },
      zone: ZONE,
      order: ORDER,
      colors: COLORS,
    })
    expect(marks).toHaveLength(1)
    expect(marks[0]).toMatchObject({ text: '7', ring: true, color: 's1' })
    expect(tip(marks[0]).split('\n')[0]).toBe('2026-11-23 ~ 2026-11-26 · 7 条')
    expect(mergeDays(DAYS).impact.get('公告')).toBe(3)
  })
  it('日线上没有那一天的柱（休市）就不收', () => {
    const placed = daysToBars([day('2026-11-22', 1, {}, {})], dailyBars(DATES), { unit: 'D', n: 1 }, ZONE)
    expect(placed.size).toBe(0)
  })
  it('直径按可见窗口里最多的那天归一', () => {
    const marks = buildNewsMarks({
      days: DAYS,
      bars: dailyBars(DATES),
      frame: { unit: 'D', n: 1 },
      zone: ZONE,
      order: ORDER,
      colors: COLORS,
      visible: { from: 3, to: 5 },
    })
    // 可见的只有 11-25、11-26（各 1 条），最多是 1 所以都是 10；11-24 在窗口外但仍有标记，按最大算 16 会超过，夹在 16
    expect(marks.map((mark) => mark.size)).toEqual([10, 16, 10, 10])
  })
})

describe('涨跌的文字', () => {
  it('带正负号两位小数，减号用「−」', () => {
    expect(signedPercent(0.0123)).toBe('+1.23%')
    expect(signedPercent(-0.004)).toBe('−0.40%')
  })
  it('四舍五入成 0 的写 0.00%、算平，不写 +0.00% 或 −0.00%', () => {
    expect(percentMove(0)).toEqual({ text: '0.00%', tone: 'flat' })
    expect(percentMove(-0.00004)).toEqual({ text: '0.00%', tone: 'flat' })
    expect(percentMove(0.00005)).toEqual({ text: '+0.01%', tone: 'up' })
    expect(percentMove(-0.02)).toEqual({ text: '−2.00%', tone: 'down' })
  })
  it('没载入写「—」，还没到写「—（还没到）」', () => {
    const closes = [
      { date: '2026-11-24', close: 10 },
      { date: '2026-11-25', close: 11 },
    ]
    expect(priceMoves('2026-11-24', closes)).toEqual({
      today: { text: '—', tone: null },
      next: { text: '+10.00%', tone: 'up' },
      week: { text: '—（还没到）', tone: null },
    })
    const none = { text: '—', tone: null }
    expect(priceMoves('2026-01-01', closes)).toEqual({ today: none, next: none, week: none })
  })
})

// 评审（PR #2433，Codex P2）：定时刷新只改已有交易日的条数或标注、收盘价跟着行情变时，窗口复用的缓存要跟着失效，
// 不然圆里的条数、颜色、悬停分布与涨跌还是上一轮的，跟事件栏对不上。这里照 use-news-marks 的画法走两轮。
describe('窗口复用的缓存跟着新闻与收盘价失效', () => {
  const frame = { unit: 'D', n: 1 } as const
  const draw = (prev: ReturnType<typeof markCache> | null, days: NewsDay[], bars: Bar[]) => {
    const cache = markCache(prev, days, bars, frame, ZONE)
    const marks = buildNewsMarks({
      days,
      bars,
      frame,
      zone: ZONE,
      order: ORDER,
      colors: COLORS,
      placed: cache.placed,
      closes: cache.closes,
    })
    return { cache, marks }
  }

  it('同一天条数 1→5（没有新加交易日）后标记显示 5，颜色与悬停分布跟着换', () => {
    const bars = dailyBars(DATES)
    const first = draw(null, [day('2026-11-23', 1, { 市场情绪: 1 }, { neutral: 1 })], bars)
    expect(first.marks.map((mark) => mark.text)).toEqual(['1'])
    // 刷新回来的是新一轮解析出的数组：天数不变，那一天的条数与标注变了
    const refreshed = draw(first.cache, [day('2026-11-23', 5, { 公告: 3, 市场情绪: 2 }, { positive: 5 })], bars)
    expect(refreshed.marks.map((mark) => mark.text)).toEqual(['5'])
    expect(refreshed.marks[0].color).toBe('s1')
    expect(refreshed.marks[0].ring).toBe(true)
    expect(tip(refreshed.marks[0])).toContain('5 条')
    expect(tip(refreshed.marks[0])).toContain('公告 3 · 市场情绪 2')
  })

  it('收盘价变了（最后一根被实时行情原地换掉）后重算涨跌', () => {
    const bars = dailyBars(DATES)
    const days = [day('2026-11-26', 1, { 公告: 1 }, { positive: 1 })]
    const first = draw(null, days, bars)
    // 11-26 收 15、11-27 收 16：次日 +6.67%
    expect(tip(first.marks[0])).toContain('次日 +6.67%')
    // 图表包对外的 bars() 是活数组，实时更新只把最后一格换成新的一根（packages/chart/src/model/bars.ts 的 updateBarsInPlace）
    bars[bars.length - 1] = { ...bars[bars.length - 1], close: 18 }
    const ticked = draw(first.cache, days, bars)
    expect(tip(ticked.marks[0])).toContain('次日 +20.00%')
  })

  it('K 线与新闻都没变、只是窗口动了：复用同一份缓存', () => {
    const bars = dailyBars(DATES)
    const first = draw(null, DAYS, bars)
    expect(markCache(first.cache, DAYS, bars, frame, ZONE)).toBe(first.cache)
  })
})

describe('挤不下并成一簇时：条数、悬停牌', () => {
  const input = {
    days: DAYS,
    bars: dailyBars(DATES),
    frame: { unit: 'D', n: 1 } as const,
    zone: ZONE,
    order: ORDER,
    colors: COLORS,
  }
  it('每个标记带 count（当天条数），图表包并簇时写合计', () => {
    expect(buildNewsMarks(input).map((mark) => mark.count)).toEqual([1, 4, 1, 1])
  })
  it('每一项：id 与标记一致、日期、最多的类型、当日涨跌（收盘 13 比前一天 12 是 +8.33%）', () => {
    const entries = newsEntries(input)
    expect(entries.map((entry) => entry.id)).toEqual(buildNewsMarks(input).map((mark) => mark.id))
    const nov24 = entries[1]
    expect([nov24.from, nov24.to, nov24.top, nov24.sum.total]).toEqual(['2026-11-24', '2026-11-24', '公告', 4])
    expect(nov24.moves.today).toEqual({ text: '+8.33%', tone: 'up' })
  })
  it('一簇的牌：头一行写头尾（同一年后一个只写月-日）、几天、合计；一项一行写月-日，当日涨跌按涨跌色；最后一行说点开逐项看', () => {
    const lines = newsGroupTip(newsEntries(input), COLORS.moves)
    expect(tooltipText(lines).split('\n')).toEqual([
      '2026-11-23 ~ 11-26 · 4 天 · 7 条',
      '11-23 · 1 条 · 公告 · 当日 +9.09%',
      '11-24 · 4 条 · 公告 · 当日 +8.33%',
      '11-25 · 1 条 · 行业与题材 · 当日 +7.69%',
      '11-26 · 1 条 · 公司经营 · 当日 +7.14%',
      '点开逐项看',
    ])
    const row = lines[2] as readonly { text: string; color?: string }[]
    expect(row.at(-1)).toEqual({ text: '+8.33%', color: 'UP', tabular: true })
  })
  it(`超过 ${GROUP_TIP_ROWS} 项只列前 ${GROUP_TIP_ROWS} 项，写「另有 N 项」`, () => {
    const dates = Array.from({ length: 8 }, (_, k) => `2026-11-${String(10 + k).padStart(2, '0')}`)
    const many = { ...input, days: dates.map((date) => day(date, 2, { 公告: 2 }, {})), bars: dailyBars(dates) }
    const text = tooltipText(newsGroupTip(newsEntries(many), COLORS.moves)).split('\n')
    expect(text[0]).toBe('2026-11-10 ~ 11-17 · 8 天 · 16 条')
    expect(text).toHaveLength(1 + GROUP_TIP_ROWS + 2)
    expect(text.at(-2)).toBe('另有 3 项')
  })
  it('没有项不出牌', () => {
    expect(newsGroupTip([], COLORS.moves)).toEqual([])
  })
  it('跨年的头尾都写年份', () => {
    const dates = ['2025-12-31', '2026-01-02']
    const cross = { ...input, days: dates.map((date) => day(date, 1, { 公告: 1 }, {})), bars: dailyBars(dates) }
    expect(tooltipText(newsGroupTip(newsEntries(cross), COLORS.moves)).split('\n')[0]).toBe(
      '2025-12-31 ~ 2026-01-02 · 2 天 · 2 条',
    )
  })
})

describe('newsGroupStyle（簇气泡的样子取哪些 token）', () => {
  // 假的 token 表：值照 @katana-ui/tokens 0.6.0 的 tokens.css（--text-data-size 12px、--text-tag-size 9px、--space-4 16px、--space-hair 2px）。
  const sizes: Record<string, number> = {
    '--text-data-size': 12,
    '--text-tag-size': 9,
    '--space-4': 16,
    '--space-hair': 2,
  }
  const read = {
    color: (name: string) => `color(${name})`,
    px: (name: string, fallback: number) => sizes[name] ?? fallback,
  }

  it('合计用数字读数那一档的字号（12px），不用单个标记圆里的 9px', () => {
    expect(newsGroupStyle(read, '#000').font).toBe(12)
  })

  it('填色取最亮的中性墨色 --ink-100，字用图的背景色，背后那张描 --series-other；高 16、留白与空隙 2', () => {
    expect(newsGroupStyle(read, '#101010')).toEqual({
      color: 'color(--ink-100)',
      textColor: '#101010',
      edge: 'color(--series-other)',
      size: 16,
      font: 12,
      pad: 2,
      air: 2,
    })
  })
})
