// SPDX-License-Identifier: AGPL-3.0-only
// 选股公式库（#2733）经连接器取：服务把全市场日线存档摆成矩阵，按规则表给涨跌停价，交给市场包的同一份纯函数；
// 这里核对服务给的命中跟直接拿这只票的日线跑纯函数一样（含回放日截断、新股头几天不算），存档不够时写原因。数是合成的，上游是本机的假上游。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cnFormulaScan, type CnFormulaBar } from '@katanaview/market/cn-formulas'
import { limitPrices } from '@katanaview/market/rules'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { ServedSource } from '@katanaview/market/wire/source'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { createDayBarsStore, latestPackageDay, wantedDays, type DayFile, type DayRow } from './day-bars.ts'
import { ashareAdapter } from './index.ts'

let fake: FakeAshare | undefined
let folder: string | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const NOW = Date.parse('2026-11-20T20:00:00+08:00')
const clock: ServiceClock = { now: () => NOW, every: () => () => {} }
const signal = new AbortController().signal
const dates = wantedDays(latestPackageDay(NOW)).slice(0, 90).reverse()

/** 一只主板票 90 天的日线：确定性的游走，第 70、71 天两连板、72 天断板、73 天再封板（断板反包），隔几天放量。 */
function walk(seed: number, from = 0): (DayRow | null)[] {
  let close = 10
  let state = seed
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  return dates.map((_, at) => {
    const move = (random() - 0.48) * 0.05
    if (at < from) return null
    const prev = close
    const limits = limitPrices({ priceLimitPercent: 10 }, prev, 0.01)!
    const scripted = at === 70 || at === 71 || at === 73 ? limits.up : null
    close = scripted ?? Math.min(limits.up, Math.max(limits.down, Math.round(prev * (1 + move) * 100) / 100))
    const open = Math.round(prev * (1 + move / 3) * 100) / 100
    const volume = (at % 9 === 0 || scripted ? 3e6 : 1e6) * (1 + random())
    return [
      `60000${seed}.XSHG`,
      `S${seed}`,
      open,
      Math.max(open, close),
      Math.min(open, close),
      close,
      prev,
      Math.floor(volume),
      close * volume,
    ] as const
  })
}

const stocks = { 1: walk(1), 2: walk(2), 3: walk(3, 40) }
const files: DayFile[] = dates.map((date, at) => ({
  date,
  rows: Object.values(stocks).flatMap((series) => (series[at] ? [series[at]!] : [])),
}))

/** 同一只票按规则表（主板 10%）给涨跌停价的日 K，直接跑纯函数用。新股头 5 个交易日不设涨跌幅。 */
function barsOf(series: (DayRow | null)[], newFrom?: number): CnFormulaBar[] {
  return series.flatMap((row, at) => {
    if (!row) return []
    const limits =
      newFrom !== undefined && at < newFrom + 5 ? null : limitPrices({ priceLimitPercent: 10 }, row[6], 0.01)
    return [
      {
        date: dates[at],
        open: row[2],
        high: row[3],
        low: row[4],
        close: row[5],
        prevClose: row[6],
        volume: row[7],
        limitUp: limits?.up ?? null,
        limitDown: limits?.down ?? null,
      },
    ]
  })
}

async function connectWith(days: DayFile[]): Promise<ServedSource> {
  folder = await mkdtemp(join(tmpdir(), 'formulas-'))
  const store = createDayBarsStore({ dataDir: folder })
  for (const file of days) await store.write(file)
  fake = await startFakeAshare({ now: () => NOW })
  return ashareAdapter({ endpoints: fake.endpoints, now: () => NOW, dataDir: folder }).open(clock)
}

describe('经连接器取：cn.formulaHits、cn.formulaCounts', () => {
  it('命中跟直接跑纯函数一样；回放日截在那天；新股上市头几天不算', { timeout: 60_000 }, async () => {
    const source = await connectWith(files)
    for (const date of [undefined, dates[73], dates[60]]) {
      const hits = await source.query!('cn.formulaHits', date ? { date } : {}, signal)
      const counts = await source.query!('cn.formulaCounts', date ? { date } : {}, signal)
      expect(counts.rows).toHaveLength(18)
      const expected = Object.entries(stocks).flatMap(([seed, series]) => {
        const [day] = cnFormulaScan(barsOf(series, seed === '3' ? 40 : undefined), date ? { end: date } : {})
        const ids = day.results.filter((result) => result.hit === true).map((result) => result.id)
        return ids.length > 0 ? [[`60000${seed}.XSHG`, ids.join(',')]] : []
      })
      const bySymbol = (a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0]))
      expect(hits.rows.map((row) => [row.symbol, row.hits]).sort(bySymbol)).toEqual(expected.sort(bySymbol))
      expect(counts.rows.reduce((sum, row) => sum + Number(row.hits), 0)).toBe(
        expected.reduce((sum, [, ids]) => sum + ids.split(',').length, 0),
      )
    }
    // 第 73 天：1、2 号够 60 根，判得了断板反包；3 号是次新（第 40 天上市，头 5 天不算），只有 29 根，判不了、不算没命中。
    const back = await source.query!('cn.formulaCounts', { date: dates[73] }, signal)
    expect(back.rows.find((row) => row.formula === 'broken-recovery')!.judged).toBe(2)
    expect(back.rows.find((row) => row.formula === 'first-negative')!.judged).toBe(3)
  })

  it('存档不够（只有几天）：写原因，不回一张全是 0 的表；阈值写坏回请求不对', { timeout: 60_000 }, async () => {
    const short = await connectWith(files.slice(-2))
    await expect(short.query!('cn.formulaCounts', {}, signal)).rejects.toMatchObject({ reason: { code: 'not_ready' } })
    await fake?.close()
    const source = await connectWith(files)
    await expect(source.query!('cn.formulaHits', { settings: '{bad' }, signal)).rejects.toThrow(/settings/)
  })
})
