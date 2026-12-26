// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  redDays,
  rpsAllRows,
  rpsMoodRows,
  rpsParams,
  rpsSheet,
  rpsStockRows,
  sheetCsv,
  sheetTsv,
  type RpsParams,
} from './rps-model'
import { cardPlace, loadCardBars } from './adapters/RpsHoverCard'
import { barsUpTo, beijingDate, dayEnd, intradayShape, sessionMinute } from './rps-card'

// RPS 强度的界面模型（#2674）：池回溯、连续在池、情绪表、复制与导出。行是 cn.rps 的样子，redHistory 写短一点（5 天）好读。

const base: RpsParams = rpsParams({ need: '2', days: '30' })
const row = (symbol: string, redHistory: unknown, extra: Record<string, unknown> = {}) => ({
  symbol,
  name: symbol,
  board: 'main',
  st: false,
  rps50: 90,
  rps120: 90,
  rps250: 90,
  pricePosition: 0.9,
  endDate: '2026-12-04',
  listed365: 'yes',
  redHistory,
  ...extra,
})

describe('RPS 池回溯', () => {
  it('一串字 → 每天的红线数；「-」与认不出的字是 null，不是 0；不是字符串是没有回溯（空）', () => {
    expect(redDays('30-2x')).toEqual([3, 0, null, 2, null])
    expect(redDays(undefined)).toEqual([])
  })

  it('在池 = 红线数 ≥ 档位；连续在池数到不在池的那天停，数到缺数的那天写「+」', () => {
    const [a, b, c] = rpsAllRows(
      [row('A', '00323', { rps50: 99 }), row('B', '3-332', { rps50: 98 }), row('C', '33333', { rps50: 97 })],
      base,
    )
    expect(a).toMatchObject({
      symbol: 'A',
      red: 3,
      inPool: true,
      wasIn: true,
      streak: 3,
      streakMark: '',
      strip: '00111',
    })
    // 中间缺一天：连续数到它停下，写 3+（再往前可能还在池）；缺的那天在格子里是「-」，近 N 日在池不算它。
    expect(b).toMatchObject({ streak: 3, streakMark: '+', strip: '1-111', daysIn: 4, daysMissing: 1 })
    // 整串都在池：数到回溯的头，也写「+」。
    expect(c).toMatchObject({ streak: 5, streakMark: '+', daysIn: 5 })
  })

  it('近 N 日只看最后 N 个字；档位换了，格子跟着换', () => {
    const history = `${'0'.repeat(20)}2222233333`
    const ten = rpsAllRows([row('A', history)], { ...base, days: 10 })[0]!
    expect(ten.strip).toBe('1111111111')
    expect(ten.daysIn).toBe(10)
    const strict = rpsAllRows([row('A', history)], { ...base, need: 3, days: 10 })[0]!
    expect(strict.strip).toBe('0000011111')
    expect(strict).toMatchObject({ daysIn: 5, streak: 5, streakMark: '' })
  })

  it('今日新入池 / 出池和前一天比；前一天判不了的两种都不算', () => {
    const rows = [row('NEW', '0012'), row('OUT', '0021'), row('GAP', '00-3'), row('STAY', '0033')]
    const names = (show: RpsParams['show']) => rpsStockRows(rows, { ...base, show }).map((r) => r.symbol)
    expect(names('new')).toEqual(['NEW'])
    expect(names('out')).toEqual(['OUT'])
    expect(names('pool').sort((a, b) => String(a).localeCompare(String(b)))).toEqual(['GAP', 'NEW', 'STAY'])
  })

  it('范围、价格位置、上市满 365 日照筛；不可判定单列，不并进满或不满', () => {
    const rows = [
      row('ST', '3', { st: true }),
      row('BSE', '3', { board: 'bse' }),
      row('LOW', '3', { pricePosition: 0.5 }),
      row('NOPOS', '3', { pricePosition: null }),
      row('YOUNG', '3', { listed365: 'no' }),
      row('UNK', '3', { listed365: 'unknown' }),
      row('OK', '3'),
    ]
    const names = (params: Partial<RpsParams>) =>
      rpsStockRows(rows, { ...base, ...params })
        .map((r) => r.symbol)
        .sort((a, b) => String(a).localeCompare(String(b)))
    expect(names({})).toEqual(['LOW', 'NOPOS', 'OK', 'UNK', 'YOUNG'])
    expect(names({ position: 85 })).toEqual(['OK', 'UNK', 'YOUNG'])
    expect(names({ listed: 'yes' })).toEqual(['LOW', 'NOPOS', 'OK'])
    expect(names({ listed: 'unknown' })).toEqual(['UNK'])
    expect(names({ scope: 'all', listed: 'no' })).toEqual(['YOUNG'])
  })

  it('参数认不出回默认：三线红、在池、30 天、个股视图', () => {
    expect(rpsParams({ need: '7', days: '45', show: 'x', view: 'y', position: '-3' })).toEqual({
      need: 3,
      show: 'pool',
      position: 0,
      scope: 'filtered',
      listed: 'any',
      days: 30,
      view: 'stocks',
    })
  })
})

describe('RPS 情绪数据表', () => {
  it('逐日按「≥ k 条线红」数家数、按档位数新入与出池，新的在前；整天缺数的那天是 null，不是 0', () => {
    // 4 天（2026-12-01 到 12-04），第 3 天（12-03）整天没存档。
    const rows = [row('A', '13-3'), row('B', '22-1'), row('C', '01-2'), row('ST', '33-3', { st: true })]
    const mood = rpsMoodRows(rows, base)
    expect(mood.map((day) => day.date)).toEqual(['2026-12-04', '2026-12-03', '2026-12-02'])
    expect(mood[0]).toMatchObject({ red3: 1, red2: 2, red1: 3, pool: 2, known: 3 })
    // 前一天缺数：新入与出池都不数（不知道前一天在不在）。
    expect(mood[0]).toMatchObject({ enter: 0, exit: 0 })
    expect(mood[1]).toMatchObject({ red3: null, red2: null, red1: null, enter: null, exit: null, known: null })
    // 12-02：A 0→3 新入池（档位 2），B 2→2 留着，C 0→1。ST 被范围排除。
    expect(mood[2]).toMatchObject({ red3: 1, red2: 2, red1: 3, enter: 1, exit: 0 })
    // 最早那一天只当「前一天」，不出行。
    expect(mood).toHaveLength(3)
  })

  it('出池按档位数：三线红的档位里 3→2 是出池、2→3 是新入池；双线红的档位里两只都留着', () => {
    const rows = [row('X', '32'), row('Y', '23')]
    expect(rpsMoodRows(rows, { ...base, need: 3 })[0]).toMatchObject({ enter: 1, exit: 1, pool: 1 })
    expect(rpsMoodRows(rows, base)[0]).toMatchObject({ enter: 0, exit: 0, pool: 2 })
  })

  it('今天停牌的票不进今天的个股列表，但往日照样数进情绪表（#2678 评审：不漏算、家数不随终点变）', () => {
    const rows = [
      row('HALT', '01-', { last: null, rps50: null, rps120: null, rps250: null }),
      row('B', '000'),
      row('C', '000'),
    ]
    expect(rpsStockRows(rows, { ...base, need: 1 }).map((r) => r.symbol)).toEqual([])
    expect(rpsStockRows(rows, { ...base, need: 1, show: 'out' })).toEqual([])
    const [today, yesterday] = rpsMoodRows(rows, { ...base, need: 1 })
    // 昨天：HALT 一线红（0→1 新入池）；今天它判不了，不算出池。
    expect(yesterday).toMatchObject({ red1: 1, enter: 1, known: 3 })
    expect(today).toMatchObject({ red1: 0, exit: 0, known: 2 })
  })

  it('近 N 日只出 N 行；不够两天排不出', () => {
    expect(rpsMoodRows([row('A', '0123')], { ...base, days: 10 })).toHaveLength(3)
    expect(rpsMoodRows([row('A', '0123')], { ...base, days: 2 } as RpsParams)).toHaveLength(2)
    expect(rpsMoodRows([row('A', '3')], base)).toEqual([])
  })
})

describe('复制与导出', () => {
  const sheet = rpsSheet(
    [
      { label: '名称', value: (r: { name: string; v: unknown }) => r.name },
      { label: '值', value: (r: { name: string; v: unknown }) => r.v },
    ],
    [
      { name: '*ST\t长名,带"引号"', v: -3.2 },
      { name: '=HYPERLINK("x")', v: null },
    ],
  )
  it('复制是制表符分列，格子里的制表符换成空格；没有数是空格子，不写 0', () => {
    expect(sheetTsv(sheet)).toBe('名称\t值\n*ST 长名,带"引号"\t-3.2\n=HYPERLINK("x")\t')
  })
  it('CSV 带 BOM、引号转义；= 开头的文字前加单引号（不当公式），负数照写', () => {
    expect(sheetCsv(sheet)).toBe('﻿名称,值\r\n"*ST\t长名,带""引号"""' + ',-3.2\r\n' + `"'=HYPERLINK(""x"")",\r\n`)
  })
})

describe('悬停卡', () => {
  it('先贴在格子右侧、右边放不下贴左侧，纵向对着这一行；两侧都放不下才放到行的下面，都不压着表格', () => {
    const viewport = { width: 1600, height: 900 }
    const row = { left: 100, top: 300, bottom: 320 }
    // 格子在左半边：贴右侧，卡顶对着行（上移 8）。
    expect(cardPlace({ ...row, tile: { left: 0, right: 560 } }, viewport)).toEqual({ left: 568, top: 292 })
    // 格子在右边：贴左侧。
    expect(cardPlace({ ...row, tile: { left: 1100, right: 1600 } }, viewport)).toEqual({
      left: 1100 - 8 - 304,
      top: 292,
    })
    // 行靠窗口底：卡往上收进窗口。
    expect(cardPlace({ left: 100, top: 880, bottom: 900, tile: { left: 0, right: 560 } }, viewport).top).toBe(
      900 - 230 - 8,
    )
    // 格子占满窗口宽：回到行的下面；下面放不下放上面。
    expect(cardPlace({ ...row, tile: { left: 0, right: 1600 } }, viewport)).toEqual({ left: 100, top: 324 })
    const up = cardPlace({ left: 100, top: 700, bottom: 724, tile: { left: 0, right: 1600 } }, viewport)
    expect(up.top + 230).toBeLessThanOrEqual(700)
  })

  it('复盘往日：卡的 K 线请求带那天收盘后的 end，交易日进缓存键；数据源没截也只画那天及以前', async () => {
    const requests: { interval: string; end?: number }[] = []
    const bar = (time: number) => ({ time, open: 10, high: 10, low: 10, close: 10, volume: 1 })
    const source = {
      id: 'probe',
      feed: () => ({
        getBars: async (request: { interval: string; end?: number }) => {
          requests.push({ interval: request.interval, end: request.end })
          // 故意不照 end 截：连之后的日子一起给。
          return [Date.parse('2026-11-20T00:00:00+08:00'), Date.parse('2026-11-23T00:00:00+08:00')].map(bar)
        },
      }),
    } as unknown as Parameters<typeof loadCardBars>[0]
    const { daily } = await loadCardBars(source, '600000.XSHG', '2026-11-20')
    expect(requests.map((r) => r.end)).toEqual([dayEnd('2026-11-20'), dayEnd('2026-11-20')])
    expect(dayEnd('2026-11-20')).toBe(Date.parse('2026-11-20T23:59:59.999+08:00'))
    expect(barsUpTo(daily, '2026-11-20').map((b) => beijingDate(b.time))).toEqual(['2026-11-20'])
    // 换一个交易日：缓存键不同，重新取。
    await loadCardBars(source, '600000.XSHG', '2026-11-23')
    expect(requests).toHaveLength(4)
    // 那天没有 1 分钟线：分时是空的，不拿别的日子顶。
    const minutes = [bar(Date.parse('2026-11-23T10:00:00+08:00'))]
    expect(intradayShape(minutes, daily, 240, 40, '2026-11-20')).toMatchObject({ line: '', date: null })
  })

  it('往日没有 1 分钟线：日 K 照给，分时是空的；下次只补分时；日 K 没取到才算失败', async () => {
    const asked: string[] = []
    const lost = new Set(['M1'])
    const source = {
      id: 'no-minutes',
      feed: () => ({
        getBars: async ({ interval }: { interval: string }) => {
          asked.push(interval)
          if (lost.has(interval)) throw new Error('上游只给最近几天的')
          return [{ time: Date.parse('2026-12-08T00:00:00+08:00'), open: 1, high: 1, low: 1, close: 1, volume: 1 }]
        },
      }),
    } as unknown as Parameters<typeof loadCardBars>[0]
    const got = await loadCardBars(source, '600000.XSHG', '2026-12-08')
    expect(got.daily).toHaveLength(1)
    expect(got.minutes).toEqual([])
    lost.clear()
    expect((await loadCardBars(source, '600000.XSHG', '2026-12-08')).minutes).toHaveLength(1)
    expect(asked).toEqual(['D', 'M1', 'M1'])
    lost.add('D')
    await expect(loadCardBars(source, '600001.XSHG', '2026-12-08')).rejects.toThrow()
  })

  it('分时横轴是 240 分钟：午休不占位置，集合竞价不画；基准是那天之前最后一根日 K 的收盘', () => {
    const at = (clock: string) => Date.parse(`2026-12-04T${clock}:00+08:00`)
    expect(sessionMinute(at('09:30'))).toBe(0)
    expect(sessionMinute(at('11:30'))).toBe(120)
    expect(sessionMinute(at('13:00'))).toBe(120)
    expect(sessionMinute(at('15:00'))).toBe(240)
    expect(sessionMinute(at('09:25'))).toBeNull()
    const bar = (time: number, close: number) => ({ time, open: close, high: close, low: close, close, volume: 1 })
    const daily = [bar(Date.parse('2026-12-03T00:00:00+08:00'), 10), bar(Date.parse('2026-12-04T00:00:00+08:00'), 11)]
    const minutes = [bar(at('09:25'), 10.5), bar(at('09:30'), 10.5), bar(at('15:00'), 11)]
    const shape = intradayShape(minutes, daily, 240, 40)
    expect(shape).toMatchObject({ date: '2026-12-04', last: 11, tone: 'up', baseline: 20 })
    expect(shape.change).toBeCloseTo(10)
    // 两个点：9:30 在最左、15:00 在最右；9:25 那根不画。
    expect(shape.line.split(' ').map((point) => point.split(',')[0])).toEqual(['0.0', '240.0'])
    expect(intradayShape([], daily, 240, 40)).toMatchObject({ line: '', date: null, change: null })
  })
})
