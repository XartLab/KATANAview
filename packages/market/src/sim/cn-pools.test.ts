// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_DERIVED } from '../wire/cn/derived'
import { CN_LIMIT_UP_REASONS, CN_POOLS } from '../wire/cn/pools'
import { CN_THEME_MATRIX, CN_THEMES } from '../wire/cn/themes'
import { WireError } from '../wire/protocol'
import { querySimCnBoards } from './cn-boards'
import { querySimCnPool, simCnPoolSpecs } from './cn-pools'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const clock = { now: () => utc('2026-10-22T12:00:00') }

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? (error.reason?.code ?? error.code) : 'other'),
  )

describe('模拟涨停四池（#627）', () => {
  it('能力声明四个池加连板梯队、市场情绪、涨停原因、题材热点，编号与真实源一样', () => {
    expect(simCnPoolSpecs().map((spec) => spec.id)).toEqual(
      [...CN_POOLS, ...CN_DERIVED, CN_LIMIT_UP_REASONS, CN_THEMES, CN_THEME_MATRIX].map((definition) => definition.id),
    )
  })

  it('每个池的列和标准定义一一对上；同一天取两次逐项相等；品种是模拟 A 股', async () => {
    for (const definition of [...CN_POOLS, ...CN_DERIVED, CN_LIMIT_UP_REASONS, CN_THEMES]) {
      const first = await querySimCnPool(clock, definition.id, { date: '2026-10-22' })
      const again = await querySimCnPool(clock, definition.id, {})
      expect(again).toEqual(first)
      expect(first.rows.length).toBeGreaterThan(0)
      for (const row of first.rows) {
        expect(Object.keys(row).sort()).toEqual(definition.fields.map((field) => field.name).sort())
        if ('symbol' in row) expect(row.symbol).toMatch(/\.(XSHG|XSHE|BJSE)$/)
      }
    }
  })

  it('连板梯队从模拟池算：接着封的、炸板的、没涨停的都在', async () => {
    // 2026-10-21 的连板数是 1 +（距 epoch 的天数 20747 % 3）= 3：沪主板昨天 2 板、今天 3 板。
    const ladder = await querySimCnPool(clock, 'cn.ladder', { date: '2026-10-21' })
    expect(ladder.rows.map((row) => [row.tier, row.symbol, row.status])).toEqual([
      [3, '605990.XSHG', 'sealed'],
      [2, '689990.XSHG', 'broken'],
      [2, '920999.BJSE', 'missed'],
      [1, '309790.XSHE', 'sealed'],
    ])
    const sentiment = await querySimCnPool(clock, 'cn.sentiment', { date: '2026-10-21' })
    expect(sentiment.rows[0]).toMatchObject({
      date: '2026-10-21',
      limitUp: 2,
      broken: 1,
      maxStreak: 3,
      promote2to3: 100,
    })
  })

  it('情绪分：问今天有模拟的全市场行情，六维与总分都有；问往日只有投机一维（跟真实源一样，行情只有当天的）', async () => {
    const today = (await querySimCnPool(clock, 'cn.sentiment', {})).rows[0]
    for (const key of [
      'indexScore',
      'profitScore',
      'moneyScore',
      'speculationScore',
      'resilienceScore',
      'mainlineScore',
    ])
      expect(today[key], key).toEqual(expect.any(Number))
    expect(today.emotionScore).toEqual(expect.any(Number))
    expect(['strong', 'warm', 'neutral', 'cold', 'frozen']).toContain(today.emotionLabel)
    const past = (await querySimCnPool(clock, 'cn.sentiment', { date: '2026-10-21' })).rows[0]
    expect(past.speculationScore).toEqual(expect.any(Number))
    expect([past.indexScore, past.emotionScore, past.emotionLabel]).toEqual([null, null, null])
  })

  it('题材热点从模拟涨停原因算：两只票的原因拆成题材归并', async () => {
    // 2026-10-21 的连板数是 3：605990 带「A+B」3 板，309790 只带「A」首板。
    const themes = await querySimCnPool(clock, 'cn.themes', { date: '2026-10-21' })
    expect(themes.rows.map((row) => [row.rank, row.theme, row.count, row.maxStreak, row.leaderSymbol])).toEqual([
      [1, '模拟题材 A', 2, 3, '605990.XSHG'],
      [2, '模拟题材 B', 1, 3, '605990.XSHG'],
    ])
    expect(themes.source).toEqual({ provider: 'sim', fallback: false })
  })

  it('收盘后的表描述那天 15:00；写了周末是 non_trading_day，明天和当天 09:25 前是 not_ready；不写取最近一个有数据的交易日', async () => {
    expect((await querySimCnPool(clock, 'cn.limitUp', {})).asOf).toBe(utc('2026-10-22T07:00:00'))
    expect(await reasonOf(querySimCnPool(clock, 'cn.limitUp', { date: '2026-10-18' }))).toBe('non_trading_day')
    expect(await reasonOf(querySimCnPool(clock, 'cn.limitUp', { date: '2026-10-23' }))).toBe('not_ready')
    const morning = { now: () => utc('2026-10-22T01:00:00') }
    expect(await reasonOf(querySimCnPool(morning, 'cn.broken', { date: '2026-10-22' }))).toBe('not_ready')
    expect((await querySimCnPool(morning, 'cn.broken', {})).asOf).toBe(utc('2026-10-21T07:00:00'))
    const saturday = { now: () => utc('2026-10-24T04:00:00') }
    expect((await querySimCnPool(saturday, 'cn.limitUp', {})).asOf).toBe(utc('2026-10-23T07:00:00'))
    expect(await reasonOf(querySimCnPool(clock, 'cn.limitUp', { date: 'x' }))).toBe('invalid_request')
  })
})

describe('模拟涨停池按时刻取（产品盘点「时间光标」：回放到盘中只看到那一刻已经发生的）', () => {
  // 2026-10-22 北京时间 09:27：竞价封板的 309790（09:25）已在涨停池，605990（09:30 首封）、炸板（10:00）、跌停（14:05）都还没发生。
  const early = { now: () => utc('2026-10-22T01:27:00') }
  const rows = async (at: { now(): number }, dataset: string) => (await querySimCnPool(at, dataset, {})).rows
  const codes = (list: readonly { symbol?: unknown }[]) => list.map((row) => String(row.symbol).split('.')[0]).sort()

  it('09:27 只有竞价封板的那一只；收盘后是整天的', async () => {
    expect(codes(await rows(early, 'cn.limitUp'))).toEqual(['309790'])
    expect(codes(await rows(early, 'cn.limitUpReasons'))).toEqual(['309790'])
    expect(await rows(early, 'cn.broken')).toEqual([])
    expect(await rows(early, 'cn.limitDown')).toEqual([])
    expect(codes(await rows(clock, 'cn.limitUp'))).toEqual(['309790', '605990'])
    expect(codes(await rows(clock, 'cn.limitDown'))).toEqual(['004997'])
  })

  it('昨日涨停是昨天的事，09:27 也是整张', async () => {
    expect(await rows(early, 'cn.prevLimitUp')).toEqual(await rows(clock, 'cn.prevLimitUp'))
  })

  it('同一时刻，涨跌分布与市场情绪里的涨停、跌停家数等于涨停池、跌停池的行数', async () => {
    const breadth = (await querySimCnBoards(early, 'cn.breadth', {})).rows[0]!
    const sentiment = (await rows(early, 'cn.sentiment'))[0]!
    expect([breadth.limitUp, breadth.limitDown]).toEqual([1, 0])
    expect([sentiment.limitUp, sentiment.limitDown]).toEqual([1, 0])
  })
})
