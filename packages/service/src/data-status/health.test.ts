// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { OhlcvSchemaName, RecordOf } from '@katanaview/market/wire/standard/records'
import { isTradingDay } from '@katanaview/market/rules'
import type { BackfillSource } from '../warehouse/backfill.ts'
import { MS, makeBars } from '../warehouse/test-support.ts'
import { openWarehouse, type Warehouse } from '../warehouse/warehouse.ts'
import { readDataHealth } from './health.ts'
import { parseHealthRefetch, refetchHealthIssue } from './health-refetch.ts'
import { parseHealthQuery } from './health-route.ts'
import type { DataStatusScope } from './route.ts'

// A 股数据体检（#2787）：仓库里一只 A 股的日 K（2026-09-21 到 10-15）与分钟 K（10-12 到 10-15），预置几种问题，看体检怎么分组、
// 画像怎么数、批量重取的每一条回什么。现在是 2026-10-16 20:00（北京时间），今天之前的都已定版。

const NOW = Date.UTC(2026, 9, 16, 12)
const INSTRUMENT = '600000.XSHG'
const DAY = 86_400_000
const ms = (date: string) => Date.parse(`${date}T00:00:00Z`)
const ns = (date: string) => BigInt(ms(date)) * MS
type Bar = RecordOf<OhlcvSchemaName>
const P = 10_000_000n // 0.01 元（1e-9 定点）

let root: string
let clock = NOW
let warehouse: Warehouse

beforeEach(async () => {
  clock = NOW
  root = await mkdtemp(join(tmpdir(), 'katana-data-health-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse'), now: () => clock })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

const tradingDays = (from: string, to: string) => {
  const out: string[] = []
  for (let at = ms(from); at < ms(to); at += DAY) {
    const date = new Date(at).toISOString().slice(0, 10)
    if (isTradingDay(date, 'cn')) out.push(date)
  }
  return out
}

const dailyBar = (date: string, seed: number) => makeBars('ohlcv-1d', INSTRUMENT, ms(date), 1, seed)[0]
/** 价格写成分（整数），成交量写成股。 */
const withPrices = (bar: Bar, open: number, high: number, low: number, close: number, volume: number): Bar => ({
  ...bar,
  open: BigInt(open) * P,
  high: BigInt(high) * P,
  low: BigInt(low) * P,
  close: BigInt(close) * P,
  volume: BigInt(volume) * 1_000_000_000n,
})

/** 一天 240 根（09:30–11:29、13:00–14:59，按开盘时刻标）；count 少于 240 就只留前面几根。 */
function minuteBars(date: string, count = 240, zero = false): Bar[] {
  const bars = [
    ...makeBars('ohlcv-1m', INSTRUMENT, ms(date) + 90 * 60_000, 120, 3),
    ...makeBars('ohlcv-1m', INSTRUMENT, ms(date) + 5 * 3_600_000, 120, 4),
  ].slice(0, count)
  return zero ? bars.map((bar) => ({ ...bar, volume: 0n })) : bars
}

async function putDay(schema: OhlcvSchemaName, date: string, records: Bar[], at = NOW) {
  clock = at
  await warehouse.put({
    schema,
    instrument: INSTRUMENT,
    source: 'sim',
    records,
    from: ns(date),
    to: ns(date) + BigInt(DAY) * MS,
  })
  clock = NOW
}

async function seed() {
  for (const [i, date] of tradingDays('2026-09-21', '2026-10-16').entries()) {
    let bar = dailyBar(date, i + 1)
    let at = NOW
    if (date === '2026-09-22') bar = withPrices(bar, 1000, 990, 980, 985, 100) // 高 < 开
    if (date === '2026-09-23') bar = withPrices(bar, 0, 0, 0, 1000, 0) // 停牌零价
    if (date === '2026-09-24') bar = withPrices(bar, 1000, 1000, 1000, 1000, 0) // 零量平价
    if (date === '2026-09-29') at = Date.UTC(2026, 8, 29, 3) // 北京 11:00 写进来的：盘中快照（09-25 是中秋休市）
    if (date === '2026-09-28') {
      bar = withPrices(bar, 1000, 1000, 1000, 1000, 0)
      at = Date.UTC(2026, 8, 28, 1, 15) // 北京 09:15 写进来、零成交：停牌残留（零量平价先认作停牌）
    }
    if (date === '2026-10-15') bar = withPrices(bar, 1000, 1000, 1000, 1000, 0)
    await putDay('ohlcv-1d', date, [bar], at)
  }
  await putDay('ohlcv-1m', '2026-10-12', minuteBars('2026-10-12'))
  await putDay('ohlcv-1m', '2026-10-13', minuteBars('2026-10-13', 200))
  await putDay('ohlcv-1m', '2026-10-14', [])
  await putDay('ohlcv-1m', '2026-10-15', minuteBars('2026-10-15', 60, true))
}

const groupOf = (health: Awaited<ReturnType<typeof readDataHealth>>, kind: string) =>
  health.groups.find((group) => group.kind === kind)!

describe('A 股数据体检', () => {
  it('按类分组：坏行、盘中快照、分钟缺口、停牌（停牌不算坏、单独计），画像照数', async () => {
    await seed()
    const health = await readDataHealth(warehouse, () => NOW)
    expect(health.today).toBe('2026-10-16')
    expect(health.series).toBe(2)
    const bad = groupOf(health, 'bad-row')
    expect(bad.issues.map((i) => [i.date, i.hits])).toEqual([
      ['2026-09-22', [{ check: 'high-below', undetermined: false }]],
    ])
    expect(bad.issues[0].row).toEqual({ open: 10, high: 9.9, low: 9.8, close: 9.85, volume: 100 })
    const snapshot = groupOf(health, 'snapshot')
    expect(snapshot.issues.map((i) => [i.date, i.fetchedAt])).toEqual([['2026-09-29', Date.UTC(2026, 8, 29, 3)]])
    const halted = groupOf(health, 'halted')
    expect(halted.issues.map((i) => [i.date, i.schema, i.halt])).toEqual([
      ['2026-09-23', 'ohlcv-1d', 'zero-price'],
      ['2026-09-24', 'ohlcv-1d', 'flat-no-volume'],
      ['2026-09-28', 'ohlcv-1d', 'flat-no-volume'],
      ['2026-10-15', 'ohlcv-1d', 'flat-no-volume'],
    ])
    // 分钟：10-13 只有 200 根（< 216）是缺口；10-14 覆盖了却一根都没有、日线有量，也是缺口；10-15 整日零成交、日线也停牌，不算缺口
    const minute = groupOf(health, 'minute-gap')
    expect(minute.issues.map((i) => [i.date, i.minute])).toEqual([
      ['2026-10-13', { actual: 200, expected: 240, missing: 40, first: '09:30', last: '14:19' }],
      ['2026-10-14', { actual: 0, expected: 240, missing: 240, first: null, last: null }],
    ])
    expect(health.profile).toEqual({
      coverage: { from: '2026-09-21', to: '2026-10-15' },
      // 9-21 到 10-15 的 A 股交易日：9 月 21–30 七天（9-25 中秋休市），国庆 10-01–10-07 休市，10-08、09、12–15 六天
      tradingDays: 13,
      badRows: 1,
      snapshotRows: 1,
      haltedDays: 4,
      minuteGaps: 2,
    })
  })

  it('零成交的盘中快照行算停牌残留，不算坏；非 A 股序列跳过并照实数', async () => {
    await putDay(
      'ohlcv-1d',
      '2026-10-09',
      [withPrices(dailyBar('2026-10-09', 1), 0, 0, 0, 0, 0)],
      Date.UTC(2026, 9, 9, 2),
    )
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument: 'BTCUSDT.BINANCE',
      source: 'binance',
      records: makeBars('ohlcv-1d', 'BTCUSDT.BINANCE', ms('2026-10-09'), 1),
      from: ns('2026-10-09'),
      to: ns('2026-10-10'),
    })
    const health = await readDataHealth(warehouse, () => NOW)
    expect(health.skipped).toBe(1)
    expect(groupOf(health, 'halted').issues.map((i) => i.halt)).toEqual(['zero-price'])
    expect(groupOf(health, 'snapshot').total).toBe(0)
  })

  it('分钟覆盖停在历史某天的盘中：那天不数（只有今天按已开盘分钟折算），不报少了下午的 120 根', async () => {
    clock = NOW
    // 只存到北京 11:30（UTC 03:30）：上午 120 根都在，下午不在覆盖里
    await warehouse.put({
      schema: 'ohlcv-1m',
      instrument: INSTRUMENT,
      source: 'sim',
      records: minuteBars('2026-10-12', 120),
      from: ns('2026-10-12'),
      to: ns('2026-10-12') + 210n * 60_000n * MS,
    })
    const health = await readDataHealth(warehouse, () => NOW)
    expect(groupOf(health, 'minute-gap').issues).toEqual([])
  })

  it('过滤：只看一个品种、一段日子', async () => {
    await seed()
    const health = await readDataHealth(warehouse, () => NOW, {
      instrument: INSTRUMENT,
      from: '2026-09-23',
      to: '2026-09-24',
    })
    expect(health.groups.flatMap((g) => g.issues.map((i) => `${g.kind} ${i.date}`))).toEqual([
      'halted 2026-09-23',
      'halted 2026-09-24',
    ])
    expect(health.profile.tradingDays).toBe(2)
    expect(parseHealthQuery(new URLSearchParams('from=2026-10-02&to=2026-10-01'))).toBeNull()
    expect(parseHealthQuery(new URLSearchParams('from=yesterday'))).toBeNull()
    expect(parseHealthQuery(new URLSearchParams('instrument=600000.XSHG'))).toEqual({ instrument: INSTRUMENT })
  })
})

describe('批量重取（一条一次）', () => {
  /** 来源：日线回干净的一根，分钟回整 240 根；mode 换成别的回法。 */
  const source = (mode: 'clean' | 'same-bad' | 'empty' | 'fail', calls: string[] = []): BackfillSource => ({
    id: 'sim',
    async fetch(series, from) {
      const date = new Date(Number(from / MS)).toISOString().slice(0, 10)
      calls.push(`${series.schema} ${date}`)
      if (mode === 'fail') throw new Error('上游 502')
      if (mode === 'empty') return []
      if (series.schema === 'ohlcv-1m') return minuteBars(date)
      return [mode === 'same-bad' ? withPrices(dailyBar(date, 9), 1000, 990, 980, 985, 100) : dailyBar(date, 9)]
    },
  })
  const scope = (mode: Parameters<typeof source>[0], calls?: string[]): DataStatusScope & { warehouse: Warehouse } => ({
    warehouse,
    sourceOf: () => source(mode, calls),
    now: () => NOW,
  })
  const signal = new AbortController().signal

  it('坏行重取：源给了好的 → fixed，体检不再报；写的是追加的一帧，旧帧还在', async () => {
    await seed()
    const before = (await warehouse.frames({ schema: 'ohlcv-1d', instrument: INSTRUMENT })).length
    const done = await refetchHealthIssue(
      scope('clean'),
      { kind: 'bad-row', instrument: INSTRUMENT, date: '2026-09-22' },
      signal,
    )
    expect(done).toEqual({ ok: true, value: { result: 'fixed', rows: 1 } })
    expect((await warehouse.frames({ schema: 'ohlcv-1d', instrument: INSTRUMENT })).length).toBe(before + 1)
    expect(groupOf(await readDataHealth(warehouse, () => NOW), 'bad-row').total).toBe(0)
    const outcomes = await warehouse.fetchOutcomes({ schema: 'ohlcv-1d', instrument: INSTRUMENT })
    expect(outcomes.at(-1)?.outcome).toMatchObject({ result: 'rows', rows: 1, source: 'sim' })
  })

  it('源给的还是坏的 → still（带重取后的那一行）；源回空 → empty；取不到 → failed 并记进取数记录', async () => {
    await seed()
    const request = { kind: 'bad-row' as const, instrument: INSTRUMENT, date: '2026-09-22' }
    const still = await refetchHealthIssue(scope('same-bad'), request, signal)
    expect(still.ok && still.value.result).toBe('still')
    expect(await refetchHealthIssue(scope('empty'), request, signal)).toEqual({ ok: true, value: { result: 'empty' } })
    expect(await refetchHealthIssue(scope('fail'), request, signal)).toEqual({
      ok: true,
      value: { result: 'failed', reason: '上游 502' },
    })
    const outcomes = await warehouse.fetchOutcomes({ schema: 'ohlcv-1d', instrument: INSTRUMENT })
    expect(outcomes.at(-1)?.outcome).toMatchObject({ result: 'failed', reason: '上游 502' })
  })

  it('分钟缺口重取：补齐 240 根 → fixed；盘中快照重取 → fixed', async () => {
    await seed()
    const calls: string[] = []
    const minute = await refetchHealthIssue(
      scope('clean', calls),
      { kind: 'minute-gap', instrument: INSTRUMENT, date: '2026-10-13' },
      signal,
    )
    expect(minute).toEqual({ ok: true, value: { result: 'fixed', rows: 240 } })
    const snap = await refetchHealthIssue(
      scope('clean', calls),
      { kind: 'snapshot', instrument: INSTRUMENT, date: '2026-09-29' },
      signal,
    )
    expect(snap).toEqual({ ok: true, value: { result: 'fixed', rows: 1 } })
    expect(calls).toEqual(['ohlcv-1m 2026-10-13', 'ohlcv-1d 2026-09-29'])
  })

  it('只认现在还报着的问题：好的那天回 no_issue、不去问源；停牌不能重取；只读仓库不取', async () => {
    await seed()
    const calls: string[] = []
    expect(
      await refetchHealthIssue(
        scope('clean', calls),
        { kind: 'bad-row', instrument: INSTRUMENT, date: '2026-09-21' },
        signal,
      ),
    ).toEqual({ ok: false, status: 409, error: 'no_issue' })
    expect(calls).toEqual([])
    expect(parseHealthRefetch({ kind: 'halted', instrument: INSTRUMENT, date: '2026-09-23' })).toBeNull()
    expect(parseHealthRefetch({ kind: 'bad-row', instrument: INSTRUMENT, date: '2026/09/23' })).toBeNull()
    const readOnly = await openWarehouse({ dir: join(root, 'warehouse'), readOnly: true, now: () => NOW })
    expect(
      await refetchHealthIssue(
        { ...scope('clean'), warehouse: readOnly },
        { kind: 'bad-row', instrument: INSTRUMENT, date: '2026-09-22' },
        signal,
      ),
    ).toEqual({ ok: false, status: 409, error: 'read_only' })
    await readOnly.close()
  })

  it('平常的 put 对已覆盖的一段什么也不写（灌两次不变），只有 refresh 才追加', async () => {
    await seed()
    const series = { schema: 'ohlcv-1d' as const, instrument: INSTRUMENT }
    const input = {
      ...series,
      source: 'sim',
      records: [dailyBar('2026-09-21', 5)],
      from: ns('2026-09-21'),
      to: ns('2026-09-22'),
    }
    expect(await warehouse.put(input)).toEqual({ written: false })
    expect(await warehouse.put({ ...input, refresh: true })).toEqual({ written: true })
  })
})
