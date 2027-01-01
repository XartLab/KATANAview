// SPDX-License-Identifier: AGPL-3.0-only
import { builtinRules } from '@katanaview/market/cn-watch-rules'
import { describe, expect, it } from 'vite-plus/test'
import {
  goneWatchlist,
  checkDraft,
  hitChartTarget,
  refreshWatchlistScope,
  staleWatchlistRules,
  draftFromRule,
  parseSymbols,
  problemField,
  signedPercent,
  watchlistSymbols,
} from './cn-watch-model'

describe('A 股异动规则页的纯逻辑（#3038）', () => {
  it('指定标的：几种写法都认成品种 id，去重；认不出的另列', () => {
    expect(parseSymbols('600519, sz300750\n600519.SH；abc 830799')).toEqual({
      symbols: ['600519.XSHG', '300750.XSHE', '830799.BJSE'],
      unknown: ['abc'],
    })
  })

  it('自选分组：只取 A 股品种，分节与别的市场跳过', () => {
    expect(
      watchlistSymbols([
        { type: 'section' },
        { type: 'symbol', ref: '605990.XSHG' },
        { type: 'symbol', ref: 'SIM1USDT-PERP.SIM' },
        { type: 'symbol', ref: '920999.BJSE' },
      ]),
    ).toEqual(['605990.XSHG', '920999.BJSE'])
  })

  it('带符号的百分数用真的减号；内置规则去掉 id 后照样过校验；校验字段落到编辑器那一格', () => {
    expect([signedPercent(3.125), signedPercent(-1.5), signedPercent(0)]).toEqual(['+3.13%', '\u22121.50%', '0.00%'])
    for (const rule of builtinRules(0)) expect(checkDraft(draftFromRule(rule)).ok, rule.name).toBe(true)
    expect(problemField({ field: 'scope.symbols', reason: 'invalid' })).toBe('scope')
    expect(problemField({ field: 'rule', reason: 'too_many' })).toBe('name')
  })

  it('自选范围按分组 id 重读当前成员；分组删了回 gone', () => {
    const lists = [
      {
        id: 'w1',
        name: '新名字',
        items: [
          { type: 'symbol', ref: '605990.XSHG' },
          { type: 'symbol', ref: '300750.XSHE' },
        ],
      },
    ]
    const scope = { type: 'watchlist' as const, id: 'w1', name: '旧名字', symbols: ['605990.XSHG'] }
    expect(refreshWatchlistScope(scope, lists)).toEqual({
      type: 'watchlist',
      id: 'w1',
      name: '新名字',
      symbols: ['605990.XSHG', '300750.XSHE'],
    })
    expect(refreshWatchlistScope({ ...scope, id: 'gone' }, lists)).toBe('gone')
    expect(refreshWatchlistScope({ type: 'all' }, lists)).toEqual({ type: 'all' })
  })

  it('面板开着时找出成员变了的自选规则（分组删了的不动）', () => {
    const rules = builtinRules(0)
      .slice(0, 1)
      .map((rule) => ({
        ...rule,
        builtin: null,
        scope: { type: 'watchlist' as const, id: 'w1', name: 'w', symbols: ['605990.XSHG'] },
      }))
    const same = [{ id: 'w1', name: 'w', items: [{ type: 'symbol', ref: '605990.XSHG' }] }]
    expect(staleWatchlistRules(rules, same)).toEqual([])
    const grown = [
      {
        id: 'w1',
        name: 'w',
        items: [
          { type: 'symbol', ref: '605990.XSHG' },
          { type: 'symbol', ref: '000001.XSHE' },
        ],
      },
    ]
    expect(staleWatchlistRules(rules, grown).map((item) => item.scope.symbols)).toEqual([
      ['605990.XSHG', '000001.XSHE'],
    ])
    expect(staleWatchlistRules(rules, [])).toEqual([])
  })
})

describe('自选分组删了', () => {
  it('回仍在盯的只数；分组还在、别的范围是 null', () => {
    const scope = { type: 'watchlist' as const, id: 'w', name: '持仓', symbols: ['600000.XSHG', '000001.XSHE'] }
    expect(goneWatchlist(scope, [])).toBe(2)
    expect(goneWatchlist(scope, [{ id: 'w' }])).toBeNull()
    expect(goneWatchlist({ type: 'all' }, [])).toBeNull()
  })
})

describe('规则命中跳图表', () => {
  it('个股与封单规则带品种引用时返回看图目标；板块规则或无品种返回 null', () => {
    const last = { at: 1_700_000_000_000, name: '贵州茅台', symbol: '600519.XSHG' }
    expect(hitChartTarget({ kind: 'stock' }, last)).toEqual({
      symbol: '600519.XSHG',
      name: '贵州茅台',
      at: 1_700_000_000_000,
    })
    expect(hitChartTarget({ kind: 'seal' }, last)).toEqual({
      symbol: '600519.XSHG',
      name: '贵州茅台',
      at: 1_700_000_000_000,
    })
    expect(hitChartTarget({ kind: 'sector' }, last)).toBeNull()
    expect(hitChartTarget({ kind: 'stock' }, { at: 1, name: '贵州茅台' })).toBeNull()
    expect(hitChartTarget({ kind: 'stock' }, null)).toBeNull()
  })
})
