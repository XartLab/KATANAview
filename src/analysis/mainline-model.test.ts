// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { expect, test } from 'vite-plus/test'
import { cellAt, type ReplayStock } from './ladder-replay-model'
import { HEAD, mainLanes, noonLists, OPEN, ROW, stageAt, stageLanes, trailOf } from './mainline-model'

const stock = (code: string, topics: string[], over: Partial<ReplayStock> = {}): ReplayStock => ({
  code,
  name: code,
  tier: 1,
  sealed: true,
  down: false,
  change: 0.1,
  topics,
  industry: null,
  sealAmount: 1,
  span: null,
  marks: [{ m: 5, sealed: true }],
  auction: false,
  vague: null,
  ...over,
})

test('票几乎相同的两个题材只占一条线，强的那个拿走票', () => {
  const lanes = mainLanes([stock('1', ['甲', '乙']), stock('2', ['甲', '乙']), stock('3', ['甲']), stock('4', ['丙'])])
  expect(lanes.map((lane) => [lane.name, lane.stocks.length])).toEqual([['甲', 3]])
})

test('一条线里封住的在前，再按板数、先封后封', () => {
  const [lane] = mainLanes([
    stock('晚', ['甲'], { marks: [{ m: 90, sealed: true }] }),
    stock('炸', ['甲'], { tier: 5, sealed: false }),
    stock('高', ['甲'], { tier: 3, marks: [{ m: 200, sealed: true }] }),
    stock('早', ['甲']),
  ])
  expect(lane!.stocks.map((item) => item.code)).toEqual(['高', '早', '晚', '炸'])
})

test('拖到中间只画到那一刻，炸板之后是开着的一段', () => {
  const broken = stock('1', ['甲'], {
    marks: [
      { m: 10, sealed: true },
      { m: 60, sealed: false },
      { m: 100, sealed: true },
    ],
  })
  expect(trailOf(broken, 80)).toEqual([
    { from: 10, to: 60, sealed: true },
    { from: 60, to: 80, sealed: false },
  ])
  expect(trailOf(broken, 5)).toEqual([])
})

const topic = fc.constantFrom('甲', '乙', '丙', '丁')
const pool = fc
  .array(
    fc.record({
      topics: fc.array(topic, { maxLength: 3 }),
      sealed: fc.boolean(),
      tier: fc.integer({ min: 1, max: 9 }),
    }),
    { maxLength: 60 },
  )
  .map((items) => items.map((item, index) => stock(String(index), item.topics, item)))

test('任何一刻：每只票最多一行，行不重叠，碰过板的都在', () => {
  fc.assert(
    fc.property(pool, fc.integer({ min: 0, max: 240 }), fc.boolean(), (stocks, m, opened) => {
      const open = opened ? (stocks[0]?.code ?? null) : null
      const stage = stageAt(stageLanes(stocks), m, 240, { open })
      const seen = stocks.filter((stock) => cellAt(stock, m, 240).state !== 'wait' && stock.marks.length > 0)
      expect([...stage.rows.keys()].sort()).toEqual([...new Set(seen.map((stock) => stock.code))].sort())
      const spans = [
        ...[...stage.heads.values()].map(({ top }) => [top, top + HEAD] as const),
        ...[...stage.rows].map(([code, top]) => [top, top + (code === open ? OPEN : ROW)] as const),
      ].sort((a, b) => a[0] - b[0])
      spans.forEach(([, bottom], index) => {
        expect(bottom).toBeLessThanOrEqual(spans[index + 1]?.[0] ?? stage.height)
      })
    }),
  )
})

test('午休的两组：炸开没回封的涨得多在前，封着的封单薄在前，各最多五只', () => {
  const broken = [0.02, 0.09, null].map((change, i) => stock(`b${i}`, [], { sealed: false, change }))
  const thin = [9, 3, 7, 1, 8, 2, 6].map((sealAmount) => stock(`s${sealAmount}`, [], { sealAmount }))
  const lists = noonLists([...broken, ...thin, stock('空', [], { sealAmount: null })])
  expect(lists.broken.map((item) => item.code)).toEqual(['b1', 'b0', 'b2'])
  expect(lists.thin.map((item) => item.code)).toEqual(['s1', 's2', 's3', 's6', 's7'])
})
