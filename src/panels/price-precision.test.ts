// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import type { Instrument } from '@katanaview/market/instruments'
import { pricePrecision } from '@katanaview/market/rules'
import { formatLevel } from './alerts/alerts-view'
import { axisPrecision, priceStep } from './chart/shared'
import { alertPrecision } from './kit/alerts'
import { formatPrice, limitOf, watchRow } from './kit/watchlist-model'
import { cellView } from './multi-minute/multi-minute-model'

// 价格精度只有一个来源（#2693，TSP W20）：市场包 rules.ts 的 pricePrecision，A 股按交易规则的最小变动价位推（ETF 0.001 → 3 位、股票 0.01 → 2 位）。
// 两道闸：
// 1. 出口逐个过一只 ETF、一只股票：自选（含涨跌停价）、分时、日 K 与价格轴（图表选项的 precision、价位步长）、点位提醒。
//    个股详情的现价与五档在浏览器测试里看（e2e/ashare-watch.spec.ts 的「ETF 三位、股票两位」）。数据源目录故意写反
//    （ETF 写 2 位、股票写 3 位，自定义源与通达信目录真会这样给），出口照规则显示才算接上了。
// 2. 扫 src 里直接读品种 precision 的写法（instrument.precision、byRef.get(…).precision 这类）：新加的出口不走 pricePrecision 就红。

const AT = Date.parse('2026-12-04T03:00:00Z')

const ETF: Instrument = {
  ref: '510300.XSHG',
  code: '510300',
  symbol: '510300',
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: '510300',
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  kind: 'fund',
}
const STOCK: Instrument = {
  ...ETF,
  ref: '600519.XSHG',
  code: '600519',
  symbol: '600519',
  base: '600519',
  precision: 3,
  tickSize: 0.001,
  kind: undefined,
  board: 'main',
}

const decimalsOf = (text: string) => text.split('.')[1]?.length ?? 0
const quote = (last: number, prevClose: number) => ({ last, prevClose, changePercent: (last / prevClose - 1) * 100 })

describe.each([
  ['ETF', ETF, 3, 4.738, 4.859],
  ['股票', STOCK, 2, 1468.5, 1452.1],
] as const)('%s 的价格出口都是同一个精度', (_, instrument, places, last, prevClose) => {
  it('唯一来源按交易规则推，不信目录写的 precision', () => {
    expect(pricePrecision(instrument, AT)).toBe(places)
  })

  it('自选：现价与涨跌停价', () => {
    const data = { ...quote(last, prevClose), volume: 0, quoteVolume: 0, high: last, low: last, open: last }
    const row = watchRow(instrument.ref, instrument, data as never, AT)
    expect(decimalsOf(formatPrice(last, row.precision))).toBe(places)
    const limit = limitOf(instrument, data as never, AT)!
    expect(decimalsOf(formatPrice(limit.up, row.precision))).toBe(places)
    // 涨跌停价本身按同一个最小价位取整：ETF 是 0.001 的整数倍，不是 0.01 的。
    expect(Number(limit.up.toFixed(places))).toBe(limit.up)
  })

  it('分时：现价与涨跌额', () => {
    const view = cellView(instrument.ref, instrument, quote(last, prevClose) as never, null)
    expect(decimalsOf(view.price)).toBe(places)
    expect(decimalsOf(view.change!)).toBe(places)
  })

  it('点位提醒：告警面板与新建告警对话框的价格', () => {
    expect(alertPrecision(instrument, AT)).toBe(places)
    expect(decimalsOf(formatLevel(last, alertPrecision(instrument, AT)))).toBe(places)
  })

  it('日 K 与价格轴：图表选项的小数位、价位步长', () => {
    expect(axisPrecision({}, instrument)).toBe(places)
    expect(priceStep({}, instrument)).toBe(10 ** -places)
  })
})

/** 直接读品种目录 precision 的写法；出口一律经 pricePrecision。 */
const DIRECT_READ = /\b(?:\w*[iI]nstrument|grid|listed|byRef\.get\([^)]*\))\??\.precision\b/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

describe('新出口忘了接就红', () => {
  it('src 里没有直接读品种 precision 的地方', () => {
    const root = join(import.meta.dirname, '..')
    const hits = sourceFiles(root).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          DIRECT_READ.test(line) ? [`${relative(root, file)}:${index + 1}: ${line.trim()}`] : [],
        ),
    )
    expect(hits).toEqual([])
  })

  it('扫描认得旧写法（扫描本身没失效）', () => {
    for (const line of [
      'precision: instrument?.precision ?? null',
      'formatPrice(x, row.instrument.precision)',
      'directory?.byRef.get(ref)?.precision ?? null',
      '(grid?.precision ?? null)',
    ])
      expect(DIRECT_READ.test(line)).toBe(true)
  })
})
