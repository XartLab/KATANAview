// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { AccountRiskView, Level, Limit, LimitKind } from '../../execution/risk'
import type { Account } from '@katanaview/ledger'
import { MAX_CELLS, riskBoard } from './risk-board-model'

beforeAll(() => activateLocale('zh-CN'))

const account = (id: string): Account => ({ id, name: `账户${id}`, currency: 'USDT' }) as Account
const limit = (accountId: string, kind: LimitKind, value = '100'): Limit => ({
  kind,
  accountId,
  value,
  action: 'reduceOnly',
  lossThreshold: kind === 'consecutiveLosses' ? '0' : null,
})

/** 手搭的风险视图：每条限额给定使用度；三档由使用度推（0.8 接近、1 越限）。 */
function view(
  accountId: string,
  entries: [LimitKind, number | null][],
  extra: { lock?: boolean; enforced?: boolean } = {},
): AccountRiskView {
  const limits = entries.map(([kind]) => limit(accountId, kind))
  return {
    accountId,
    enforced: extra.enforced ?? true,
    limits,
    evaluation: {
      statuses: entries.map(([kind, usage]) => ({
        limit: limit(accountId, kind),
        current: usage === null ? null : String(usage * 100),
        usage,
        level: (usage === null ? 'ok' : usage >= 1 ? 'breached' : usage >= 0.8 ? 'near' : 'ok') as Level,
        applicable: usage !== null,
        note: usage === null ? '仓位不到两个品种，暂不适用' : null,
      })),
    },
    lock: extra.lock
      ? { mode: 'reduceOnly', kind: entries[0][0], key: '', since: 0, day: '', reason: '日亏限额已越限' }
      : null,
    pending: [],
    history: [],
    status: 'ok',
  } as unknown as AccountRiskView
}

const codes = new Map([
  ['a', 'A'],
  ['b', 'B'],
])

describe('风险看板的格子', () => {
  it('越限的在前，接近的其次，同档按使用度从高到低；同使用度保持原顺序', () => {
    const board = riskBoard(
      [account('a'), account('b')],
      new Map([
        [
          'a',
          view('a', [
            ['dailyLoss', 0.3],
            ['maxTrades', 0.9],
            ['grossExposure', 0.5],
          ]),
        ],
        [
          'b',
          view('b', [
            ['dailyLoss', 1.5],
            ['maxTrades', 0.85],
            ['grossExposure', 0.5],
          ]),
        ],
      ]),
      codes,
    )
    expect(board.cells.map((cell) => `${cell.code}:${cell.kind}:${cell.level}`)).toEqual([
      'B:dailyLoss:breached',
      'A:maxTrades:near',
      'B:maxTrades:near',
      'A:grossExposure:ok',
      'B:grossExposure:ok',
      'A:dailyLoss:ok',
    ])
    expect(board).toMatchObject({ breached: 1, near: 2, hidden: 0 })
  })

  it('不适用（算不出）的格子排在最后，写原因，不画条', () => {
    const board = riskBoard(
      [account('a')],
      new Map([
        [
          'a',
          view('a', [
            ['topConcentration', null],
            ['dailyLoss', 0.1],
          ]),
        ],
      ]),
      codes,
    )
    expect(board.cells.map((cell) => cell.kind)).toEqual(['dailyLoss', 'topConcentration'])
    expect(board.cells[1]).toMatchObject({ usage: null, current: null, note: '仓位不到两个品种，暂不适用' })
  })

  it(`最多 ${MAX_CELLS} 格，排不下的只给个数，计数照全部算`, () => {
    const kinds: LimitKind[] = [
      'dailyLoss',
      'dailyProfit',
      'consecutiveLosses',
      'maxTrades',
      'grossExposure',
      'topConcentration',
    ]
    const board = riskBoard(
      [account('a'), account('b')],
      new Map([
        [
          'a',
          view(
            'a',
            kinds.map((kind, index) => [kind, 0.1 * index] as [LimitKind, number]),
          ),
        ],
        [
          'b',
          view(
            'b',
            kinds.map((kind) => [kind, 1] as [LimitKind, number]),
          ),
        ],
      ]),
      codes,
    )
    expect(board.cells).toHaveLength(MAX_CELLS)
    expect(board.hidden).toBe(12 - MAX_CELLS)
    expect(board.breached).toBe(6)
    // 越限的六格全在前面
    expect(board.cells.slice(0, 6).every((cell) => cell.level === 'breached')).toBe(true)
  })

  it('估算标：日亏、日盈、敞口、集中度是估算，笔数与连亏不是；单不是在这里下的账户标出来', () => {
    const board = riskBoard(
      [account('a')],
      new Map([
        [
          'a',
          view(
            'a',
            [
              ['dailyLoss', 0.1],
              ['maxTrades', 0.2],
              ['consecutiveLosses', 0.3],
            ],
            { enforced: false },
          ),
        ],
      ]),
      codes,
    )
    const by = Object.fromEntries(board.cells.map((cell) => [cell.kind, cell]))
    expect([by.dailyLoss.estimate, by.maxTrades.estimate, by.consecutiveLosses.estimate]).toEqual([true, false, false])
    expect(board.cells.every((cell) => cell.enforced === false)).toBe(true)
  })

  it('被限额锁住的账户进底行，这条限额的格子标「已锁」', () => {
    const board = riskBoard([account('a')], new Map([['a', view('a', [['dailyLoss', 1.2]], { lock: true })]]), codes)
    expect(board.locks).toEqual([{ code: 'A', accountName: '账户a', text: '只许减仓 · 日亏限额越限' }])
    expect(board.cells[0].locking).toBe(true)
  })

  it('没有限额：没有格子', () => {
    expect(riskBoard([account('a')], new Map([['a', view('a', [])]]), codes)).toMatchObject({ cells: [], hidden: 0 })
  })
})
