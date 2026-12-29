// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestResult } from '../../../connections/sources/research'
import { resolveCosts } from './backtest-costs'
import { BACKTEST_SETTING, BACKTEST_SETTING_LENGTH, backtestSetup, withCosts, withSpan } from './backtest-setup'
import { publishStrategyRun, startStrategyRun, strategyRun, type StrategyRun } from './strategy-runs'

const BTC = 'BTCUSDT-PERP.OKX'
const none = { commission: null, slippage: null }

describe('按什么成本算', () => {
  it('先用户，再脚本，再交易所公开费率，都没有写明没算', () => {
    expect(resolveCosts(BTC, none, undefined)).toEqual({
      commission: 0.05,
      commissionFrom: 'venue',
      slippage: 0,
      slippageFrom: 'none',
    })
    expect(resolveCosts('BTCUSDT.BINANCE', none, undefined)).toMatchObject({ commission: 0, commissionFrom: 'none' })
    expect(resolveCosts(BTC, { commission: 0.02, slippage: 3 }, undefined)).toMatchObject({
      commission: 0.02,
      commissionFrom: 'script',
      slippage: 3,
    })
    expect(resolveCosts(BTC, { commission: 0.02, slippage: 3 }, { commission: 0.1 })).toMatchObject({
      commission: 0.1,
      commissionFrom: 'user',
      slippageFrom: 'script',
    })
  })

  it('写 0 就是 0：免手续费的品种，用户或脚本填 0 都算数', () => {
    expect(resolveCosts(BTC, none, { commission: 0 })).toMatchObject({ commission: 0, commissionFrom: 'user' })
    expect(resolveCosts(BTC, { commission: 0, slippage: null }, undefined)).toMatchObject({
      commission: 0,
      commissionFrom: 'script',
    })
  })

  it('脚本用变量写的读不出数，不当成零', () => {
    expect(resolveCosts(BTC, { commission: 'own', slippage: null }, undefined)).toMatchObject({
      commission: null,
      commissionFrom: 'script',
    })
  })
})

describe('存进图表设置', () => {
  it('按品种各记一份，跟区间互不影响；undefined 退回默认；坏的不认', () => {
    const span = { from: 1, to: 2, days: null }
    let settings = { [BACKTEST_SETTING]: withSpan({}, 'a', span) }
    settings = { [BACKTEST_SETTING]: withCosts(settings, BTC, { commission: 0, funding: false }) }
    settings = { [BACKTEST_SETTING]: withCosts(settings, 'ETH', { slippage: 2 }) }
    expect(backtestSetup(settings)).toEqual({
      spans: { a: span },
      costs: { [BTC]: { commission: 0, funding: false }, ETH: { slippage: 2 } },
    })
    settings = { [BACKTEST_SETTING]: withCosts(settings, BTC, { commission: undefined }) }
    expect(backtestSetup(settings).costs[BTC]).toEqual({ funding: false })
    settings = { [BACKTEST_SETTING]: withSpan(settings, 'b', span) }
    expect(backtestSetup(settings).costs.ETH).toEqual({ slippage: 2 })
    const broken = { [BACKTEST_SETTING]: '{"costs":{"X":{"commission":-1,"slippage":1.5}}}' }
    expect(backtestSetup(broken).costs.X).toEqual({})
  })

  it('改过很多品种也存得下', () => {
    let settings: Record<string, string> = {}
    for (let at = 0; at < 60; at++) {
      const symbol = `VERYLONGSYMBOL${at}USDT-PERP.OKX`
      settings = {
        [BACKTEST_SETTING]: withSpan(settings, `${symbol}|M15`, { from: 1.7e12, to: 1.8e12, days: 1095 }),
      }
      settings = {
        [BACKTEST_SETTING]: withCosts(settings, `${symbol}|layer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`, {
          capital: 100000,
          mode: 'cash_per_contract',
          commission: 12.3456,
          slippage: 99,
        }),
      }
      expect(backtestSetup(settings).costs[`${symbol}|layer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`]?.commission).toBe(
        12.3456,
      )
    }
    expect(settings[BACKTEST_SETTING]!.length).toBeLessThan(BACKTEST_SETTING_LENGTH)
  })
})

describe('重跑的时候', () => {
  it('只换了成本：留着上一份结果，标成在更新；换了参数或区间就清掉', () => {
    const run = { key: 'k', settingsKey: 's', configKey: 's1', symbol: BTC } as unknown as StrategyRun
    const result = { equity: [1] } as BacktestResult
    publishStrategyRun({ ...run, status: { kind: 'done', result } })
    startStrategyRun({ ...run, configKey: 's2' })
    expect(strategyRun('k')).toMatchObject({ updating: true, configKey: 's1', status: { kind: 'done', result } })
    startStrategyRun({ ...run, settingsKey: 't' })
    expect(strategyRun('k')).toMatchObject({ settingsKey: 't', status: { kind: 'running' } })
  })
})
