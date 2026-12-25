// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  boardIntradayTable,
  cleanSnapshots,
  dropStale,
  flowTrailRows,
  lineRows,
  rankRows,
  relayRows,
  rotationRows,
  tradingMinute,
  type BoardReading,
  type BoardSnapshot,
} from './cn-board-intraday'

// 金样例：手算的数，口径照 TSP sector_rotation.py（见实现文件头）。日子是 2026-10-22（周四，交易日）。
const at = (hhmm: string) => Date.parse(`2026-10-22T${hhmm}:00+08:00`)
const board = (
  code: string,
  changePercent: number | null,
  netInflow: number | null = null,
  turnover: number | null = null,
) => ({ code, name: `板块${code}`, changePercent, netInflow, turnover }) satisfies BoardReading
const snap = (hhmm: string, rows: BoardReading[], capturedAt = at(hhmm) + 5_000): BoardSnapshot => ({
  time: at(hhmm),
  capturedAt,
  rows,
})
/** n 个板块，涨跌幅按给的代码次序从高到低（第一个最高）。 */
const ordered = (codes: string[]) => codes.map((code, index) => board(code, 10 - index))
const codes = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `b${String(i + from).padStart(2, '0')}`)

describe('交易分钟', () => {
  it('午休不计：11:30 与 13:00 都是 120，15:00 是 240', () => {
    expect(['09:30', '10:30', '11:30', '12:00', '13:00', '13:30', '15:00'].map((t) => tradingMinute(at(t)))).toEqual([
      0, 60, 120, 120, 120, 150, 240,
    ])
  })
})

describe('清理快照', () => {
  it('±30% 之外的板块整点去掉，真 30% 留着；同一分钟留后存的那份；按分钟排', () => {
    const { snapshots, dropped } = cleanSnapshots([
      snap('09:31', [board('a', 1)]),
      snap('09:30', [board('a', 30.00000000001), board('b', 1700), board('c', -30.5), board('d', null)]),
      snap('09:31', [board('a', 2)], at('09:31') + 30_000),
    ])
    expect(dropped).toBe(3)
    expect(snapshots.map((s) => s.time)).toEqual([at('09:30'), at('09:31')])
    expect(snapshots[0]!.rows.map((r) => r.code)).toEqual(['a'])
    expect(snapshots[1]!.rows[0]!.changePercent).toBe(2)
  })
})

describe('认出不是此刻的快照', () => {
  /** 一版一个总成交额（亿）。 */
  const atTotal = (hhmm: string, total: number) => snap(hhmm, [board('a', total / 100, total, total)])
  const left = (list: BoardSnapshot[]) => dropStale(list).map((s) => s.rows[0]!.turnover)

  it('开盘后还夹着上一个交易日全天的表：当天的来之前没有，来了以后用当天最新的顶', () => {
    // 2026-12-25 新浪行业资金流向实录：09:30 到 09:42。
    const day = [6019, 6019, 6019, 334, 6019, 6019, 334, 334].map((total, i) => atTotal(`09:3${i}`, total))
    expect(left(day)).toEqual([334, 334, 334, 334, 334])
    expect(left([...day, atTotal('09:44', 853), atTotal('09:45', 6019), atTotal('09:46', 1133)])).toEqual([
      334, 334, 334, 334, 334, 853, 853, 1133,
    ])
  })
  it('只有上一个交易日的表时靠开盘前存的底认出来；没存底就认不出，照给', () => {
    expect(left([atTotal('09:29', 6019), atTotal('09:30', 6019), atTotal('09:31', 6019)])).toEqual([])
    expect(left([atTotal('09:30', 6019), atTotal('09:31', 6019)])).toEqual([6019, 6019])
  })
  it('几台机器新旧不一：倒回去的那几分钟用手上最新的一份', () => {
    // 同一天 09:43:55 起每半分钟一问。
    const day = [853, 1033, 497, 853, 853, 1133].map((total, i) => atTotal(`09:4${i}`, total))
    expect(left(day)).toEqual([853, 1033, 1033, 1033, 1033, 1133])
  })
  it('最后来的是另一台机器没见过的旧版本：停在真最新的那一分钟，下一份来了再补上', () => {
    const day = [853, 1033, 1133, 1392, 1200].map((total, i) => atTotal(`09:4${i}`, total))
    expect(left(day)).toEqual([853, 1033, 1133, 1392])
    expect(left([...day, atTotal('09:46', 1651)])).toEqual([853, 1033, 1133, 1392, 1392, 1651])
  })
  it('只有 09:30 之前的是底：收盘后又存到同一份不会把当天最后一版删掉', () => {
    expect(left([atTotal('14:59', 9000), atTotal('15:00', 9100), atTotal('15:01', 9100)])).toEqual([9000, 9100, 9100])
  })
  it('少给一个板块不是旧的：总额低一截也照用', () => {
    const day = ['10:28', '10:29', '10:30', '10:31'].map((hhmm, i) =>
      snap(hhmm, [board('a', i, i, 100 + i), ...(i < 2 ? [board('b', i, i, 900 + i)] : [])]),
    )
    expect(dropStale(day).map((s) => s.rows.length)).toEqual([2, 2, 1, 1])
    const half = day.map((s, i) => (i < 2 ? s : { ...s, rows: [...s.rows, board('b', i, i, null)] }))
    expect(dropStale(half)).toEqual(half)
  })
  it('夹进一份只有几个板块的残表：那一分钟沿用前一份，别的照样认得出新旧', () => {
    const full = (hhmm: string, total: number) =>
      snap(
        hhmm,
        ['a', 'b', 'c', 'd'].map((code) => board(code, total / 100, total, total)),
      )
    const day = [
      full('09:31', 6019),
      snap('09:32', [board('a', 1, 1, null)]),
      full('09:33', 334),
      full('09:34', 497),
      snap('09:35', [board('a', 1, 1, 120)]),
      full('09:36', 475),
      full('09:37', 853),
    ]
    const kept = dropStale(day)
    expect(kept.map((s) => s.time)).toEqual(['09:33', '09:34', '09:35', '09:36', '09:37'].map((hhmm) => at(hhmm)))
    expect(kept.map((s) => s.rows.map((row) => row.turnover))).toEqual(
      [334, 497, 497, 497, 853].map((total) => Array<number>(4).fill(total)),
    )
    // 只有这两份时留板块多的那一份。
    expect(dropStale(day.slice(1, 3))).toEqual([day[2]])
  })
  it('连着给旧的超过 5 分钟：前 5 分钟沿用，再往后照实断开', () => {
    const old = Array.from({ length: 8 }, (_, i) => atTotal(`10:0${i + 1}`, 500))
    const kept = dropStale([atTotal('09:59', 500), atTotal('10:00', 900), ...old, atTotal('10:09', 1000)])
    expect(kept.map((s) => s.time)).toEqual(
      ['09:59', '10:00', '10:01', '10:02', '10:03', '10:04', '10:05', '10:09'].map((hhmm) => at(hhmm)),
    )
  })
  it('没有成交额的认不出新旧，全留着', () => {
    const day = [snap('09:31', [board('a', 1)]), snap('09:32', [board('a', 2)]), snap('09:33', [board('a', 1.5)])]
    expect(dropStale(day)).toHaveLength(3)
  })
})

describe('切换走势', () => {
  it('满 60 交易分钟：前 10 换掉 2 个是 0.2；不满 60 拿最早一份比并写实际窗口；第一份是空', () => {
    const rows = rotationRows([
      snap('09:30', ordered(codes(12))),
      snap('10:00', ordered(codes(12))),
      snap('10:30', ordered([...codes(10, 3), 'b01', 'b02'])),
    ])
    expect(rows.map((r) => [r.clock, r.rotation, r.window])).toEqual([
      ['09:30', null, null],
      ['10:00', 0, 30],
      ['10:30', 0.2, 60],
    ])
    expect(rows[2]!.leader).toBe('板块b03')
  })

  it('跨午休按交易分钟找对照：13:30 对的是 11:00（墙钟会找到 12:30 之前的 09:30）', () => {
    const rows = rotationRows([
      snap('09:30', ordered(codes(12))),
      snap('11:00', ordered([...codes(10, 3), 'b01', 'b02'])),
      snap('13:30', ordered([...codes(10, 3), 'b01', 'b02'])),
    ])
    expect(rows[2]!.window).toBe(60)
    expect(rows[2]!.rotation).toBe(0)
  })

  it('板块不足 10 个：除数取实际个数，不稀释', () => {
    const rows = rotationRows([
      snap('09:30', ordered(['a', 'b', 'c', 'd'])),
      snap('10:30', ordered(['d', 'c', 'b', 'a'])),
    ])
    expect(rows[1]!.rotation).toBe(0)
  })
})

describe('盘中板块榜', () => {
  it('名次变化、动量、综合分（涨幅归一与资金归一各半）', () => {
    const rows = rankRows([
      snap('09:30', [board('a', 0, 0), board('b', 1, 0), board('c', 2, 0)]),
      snap('10:30', [board('a', 2, 100), board('b', 0, 200), board('c', 1, 300)]),
    ])
    expect(rows.map((r) => [r.code, r.rank, r.rankPrev, r.rankChange, r.momentum, r.score, r.window])).toEqual([
      ['a', 1, 3, 2, 2, 50, 60],
      ['c', 2, 1, -1, -1, 75, 60],
      ['b', 3, 2, -1, -1, 25, 60],
    ])
  })

  it('没有净流入的只用涨幅归一', () => {
    const rows = rankRows([snap('09:30', [board('a', 1), board('b', 3)])])
    expect(rows.map((r) => [r.code, r.score])).toEqual([
      ['b', 100],
      ['a', 0],
    ])
  })

  it('活跃度：近 30 分钟成交额；开盘不满 30 分钟是开盘以来的；30 分钟前没存到快照给空', () => {
    const t = (hhmm: string, turnover: number) => snap(hhmm, [board('a', 1, 0, turnover)])
    expect(rankRows([t('09:30', 10), t('09:50', 100)])[0]!.activity).toBe(100)
    expect(rankRows([t('09:30', 10), t('10:00', 400), t('10:30', 1000)])[0]!.activity).toBe(600)
    // 服务 10:15 才开始存：10:50 往前 30 分钟是 10:20，那时没有快照（最近的 10:15 早了 5 分钟），不拿它冒充。
    expect(rankRows([t('10:15', 500), t('10:50', 1000)])[0]!.activity).toBeNull()
    // 早 1 分钟（快照错位的容许内）照算。
    expect(rankRows([t('10:19', 500), t('10:50', 1000)])[0]!.activity).toBe(500)
  })
})

describe('板块盘中曲线', () => {
  const day = [
    snap('09:30', [board('a', 1, 50), board('b', 2, -50), board('c', 3, 10), board('d', 0, 0), board('e', -1, 5)]),
    snap('09:31', [board('a', 1, 100), board('b', 2, -80), board('c', 3, 20), board('d', 0, -10), board('e', -1, 5)]),
    // 09:32 没存到；09:33 里没有 e。
    snap('09:33', [board('a', 1, 90), board('b', 2, -90), board('c', 3, 30), board('d', 0, -20)]),
  ]
  it('按净流入取流入前 N 与流出前 N，缺的分钟与缺的板块没有行，rank 是那一分钟按净流入的名次', () => {
    const rows = lineRows(day, { by: 'flow', limit: 2 })
    const seq = [...new Set(rows.map((r) => `${r.group}:${r.code}`))]
    expect(seq).toEqual(['top:a', 'top:c', 'bottom:b', 'bottom:d'])
    expect(rows.filter((r) => r.code === 'a').map((r) => [r.clock, r.netInflow, r.rank])).toEqual([
      ['09:30', 50, 1],
      ['09:31', 100, 1],
      ['09:33', 90, 1],
    ])
  })

  it('流入（领涨）组只收为正的、流出（领跌）组只收为负的，一边不够就少画，不拿另一边凑', () => {
    const rows = lineRows(day, { by: 'change', limit: 10 })
    expect([...new Set(rows.map((r) => `${r.group}:${r.code}`))]).toEqual(['top:c', 'top:b', 'top:a', 'bottom:e'])
  })

  it('按每个板块最后一次出现时的读数选：最后一分钟缺了 e 也照样进领跌组；pin 点名的板块按名字另画一条', () => {
    const rows = lineRows(day, { by: 'change', limit: 1, pin: '板块a' })
    expect([...new Set(rows.map((r) => `${r.group}:${r.code}`))]).toEqual(['top:c', 'bottom:e', 'pinned:a'])
    expect(rows.filter((r) => r.code === 'e')).toHaveLength(2)
    expect([...new Set(rows.filter((r) => r.pinned).map((r) => r.code))]).toEqual(['a'])
    // 点名的板块本来就在组里：不另画，但行上标 pinned（界面据此高亮联动的板块）。
    const inGroup = lineRows(day, { by: 'change', limit: 1, pin: '板块c' })
    expect([...new Set(inGroup.map((r) => `${r.group}:${r.code}:${String(r.pinned)}`))]).toEqual([
      'top:c:true',
      'bottom:e:false',
    ])
  })

  it('出表：asOf 是最后一分钟、availableAt 是它存下的时刻，少存的分钟写进 incomplete', () => {
    const { table } = boardIntradayTable(
      'cn.boardIntraday',
      {},
      { snapshots: day, provider: 'local-archive', until: at('09:33') + 20_000 },
    )
    expect(table.asOf).toBe(at('09:33'))
    expect(table.availableAt).toBe(at('09:33') + 5_000)
    expect(table.source.incomplete).toBe('09:33 之前缺 1 分钟的快照')
  })
})

describe('领涨接力', () => {
  const lead = (rows: ReturnType<typeof relayRows>, name: string) =>
    JSON.parse(rows.find((row) => row.name === `板块${name}`)!.leads as string) as [number, number][]
  const trail = (rows: ReturnType<typeof relayRows>, name: string) =>
    JSON.parse(rows.find((row) => row.name === `板块${name}`)!.trail as string) as [number, number, number | null][]

  it('比的是近几分钟的涨幅，不是累计涨幅：高开的板块不会一直领', () => {
    const rows = relayRows(
      [
        snap('09:30', [board('a', 5), board('b', 0), board('c', 0)]),
        snap('09:31', [board('a', 5.1), board('b', 0.4), board('c', 0)]),
        snap('09:32', [board('a', 5.2), board('b', 0.9), board('c', 0)]),
        snap('09:33', [board('a', 6.5), board('b', 0.9), board('c', 0)]),
      ],
      { minutes: 30, limit: 16 },
    )
    expect(lead(rows, 'b')).toEqual([[1, 2]])
    expect(lead(rows, 'a')).toEqual([[3, 3]])
    // 当过第一的按先后排在前，没当过的补在后面。
    expect(rows.map((row) => [row.code, row.leadMinutes])).toEqual([
      ['b', 2],
      ['a', 1],
      ['c', 0],
    ])
    expect(trail(rows, 'a')).toEqual([
      [0, 5, null],
      [1, 5.1, 0.1],
      [2, 5.2, 0.2],
      [3, 6.5, 1.5],
    ])
  })

  it('往前满 minutes 分钟的那一份比，午休不计；都不涨就没人领', () => {
    const rows = relayRows(
      [
        snap('11:15', [board('a', 1), board('b', 1)]),
        snap('11:25', [board('a', 2), board('b', 1)]),
        snap('13:05', [board('a', 1.5), board('b', 1.2)]),
        snap('13:06', [board('a', 0.5), board('b', 0.5)]),
      ],
      { minutes: 10, limit: 16 },
    )
    // 13:05 往前 10 个交易分钟是 11:25：a 从 2 掉到 1.5，b 从 1 涨到 1.2。
    expect(trail(rows, 'a').map((point) => point[2])).toEqual([null, 1, -0.5, -1.5])
    expect(lead(rows, 'b')).toEqual([[125, 125]])
  })

  it('中间断了快照：往前那一份离得太远就不算，也不把断开的两段连成一段', () => {
    const rows = relayRows(
      [
        snap('09:30', [board('a', 0)]),
        snap('09:31', [board('a', 1)]),
        snap('10:30', [board('a', 2)]),
        snap('10:31', [board('a', 3)]),
      ],
      { minutes: 10, limit: 16 },
    )
    expect(trail(rows, 'a').map((point) => point[2])).toEqual([null, 1, null, null])
    expect(lead(rows, 'a')).toEqual([[1, 1]])
  })

  it('当过第一的都给，不够 limit 才补没当过的', () => {
    const day = [
      snap('09:30', [board('a', 0), board('b', 0), board('c', 0), board('d', 0)]),
      snap('09:31', [board('a', 1), board('b', 0), board('c', 0.5), board('d', 0.2)]),
      snap('09:32', [board('a', 1), board('b', 2), board('c', 0.5), board('d', 0.2)]),
    ]
    expect(relayRows(day, { minutes: 30, limit: 1 }).map((row) => row.code)).toEqual(['a', 'b'])
    expect(relayRows(day, { minutes: 30, limit: 3 }).map((row) => row.code)).toEqual(['a', 'b', 'c'])
  })
})

describe('资金流水', () => {
  const day = [
    snap('09:30', [board('a', 1, 120_004_000), board('b', -0.5, -30_000_000)]),
    snap('09:31', [board('a', 1.236, 95_000_000), board('b', -0.2, 40_000_000), board('c', 0.1, null)]),
    snap('11:30', [board('b', 0.4, 210_000_000)]),
    snap('13:00', [board('a', 2, 90_000_000), board('b', 0.5, 220_000_000)]),
  ]
  it('每个板块一行：累计净流入取整到万元，按最后一次的净流入从多到少', () => {
    expect(flowTrailRows(day)).toEqual([
      {
        code: 'b',
        name: '板块b',
        changePercent: 0.5,
        netInflow: 220_000_000,
        trail: '[[0,-3000,-0.5],[1,4000,-0.2],[120,21000,0.4],[120,22000,0.5]]',
      },
      {
        code: 'a',
        name: '板块a',
        changePercent: 2,
        netInflow: 90_000_000,
        // 11:30 那份快照里没有它：不补。
        trail: '[[0,12000,1],[1,9500,1.24],[120,9000,2]]',
      },
    ])
  })
  it('没给过净流入的板块不出行；经 boardIntradayTable 出表时缺的分钟写进说明', () => {
    const { table } = boardIntradayTable(
      'cn.boardFlowTrail',
      {},
      { snapshots: day, provider: 'sina', until: at('13:00') },
    )
    expect(table.rows.map((row) => row.code)).toEqual(['b', 'a'])
    expect(table.source.incomplete).toContain('之前缺')
  })
})
