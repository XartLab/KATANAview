// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { AccountRiskView, Limit } from '../../execution/risk'
import { countdown, currentText, isEstimate, limitRows, limitText, todayText } from './loss-limits-model'

const account = { currency: 'USDT' }
const limit = (patch: Partial<Limit>): Limit => ({
  kind: 'dailyLoss',
  accountId: 'a',
  value: '1000',
  action: 'reduceOnly',
  lossThreshold: null,
  ...patch,
})

describe('亏损限额的字', () => {
  it('读数回落了但锁还在：写只许减仓，不写正常', () => {
    const daily = limit({ value: '50' })
    const view = (lock: AccountRiskView['lock']) =>
      ({
        limits: [daily],
        lock,
        pending: [],
        evaluation: { statuses: [{ limit: daily, applicable: true, level: 'ok', current: '0' }] },
      }) as unknown as AccountRiskView
    const state = (lock: unknown) =>
      limitRows(view(lock as AccountRiskView['lock']), { currency: 'USDT' } as never)[0].stateText
    expect(state({ kind: 'dailyLoss', mode: 'reduceOnly', since: 0 })).toContain('只许减仓')
    expect(state(null)).toBe('正常')
  })

  it('限额：金额带币种和千分位，百分比带 %，笔数带「笔」，连亏阈值写上亏损阈值', () => {
    expect(limitText(limit({}), account)).toBe('1,000.00 USDT')
    expect(limitText(limit({ kind: 'topConcentration', value: '35.5' }), account)).toBe('35.5%')
    expect(limitText(limit({ kind: 'maxTrades', value: '20' }), account)).toBe('20 笔')
    expect(limitText(limit({ kind: 'consecutiveLosses', value: '3', lossThreshold: '0' }), account)).toBe('3 笔')
    expect(limitText(limit({ kind: 'consecutiveLosses', value: '3', lossThreshold: '50' }), account)).toBe(
      '3 笔（亏 ≥ 50.00 USDT 才算一次）',
    )
  })

  it('当前值：集中度一位小数；估算标只给用最新价算的（日亏、日盈、敞口、集中度），笔数与连亏不是估算', () => {
    expect(currentText('topConcentration', '62.3456', account)).toBe('62.3%')
    expect(currentText('maxTrades', '7', account)).toBe('7 笔')
    // 数字带千分位（金额与百分比一样）
    expect(currentText('dailyLoss', '12345.6', account)).toBe('12,345.60 USDT')
    expect(currentText('topConcentration', '1234.56', account)).toBe('1,234.6%')
    expect(
      (
        ['dailyLoss', 'dailyProfit', 'grossExposure', 'topConcentration', 'maxTrades', 'consecutiveLosses'] as const
      ).map(isEstimate),
    ).toEqual([true, true, true, true, false, false])
  })

  it('倒计时：时:分:秒，向上取整到秒，不出现负数；24 小时整写 24:00:00', () => {
    expect(countdown(23 * 3600_000 + 41 * 60_000 + 7_000)).toBe('23:41:07')
    expect(countdown(24 * 3600_000)).toBe('24:00:00')
    expect(countdown(1)).toBe('00:00:01')
    expect(countdown(-5000)).toBe('00:00:00')
  })

  it('todayText：标出非 0 点起点、兜底缺失原因与「其他」差额', () => {
    const view = (today: Partial<AccountRiskView['evaluation']['today']>) =>
      ({
        evaluation: {
          today: {
            pnl: '-100',
            currency: 'USDT',
            basis: 'equity',
            baselineTime: Date.UTC(2026, 9, 1, 8, 30),
            baselineFromMidnight: false,
            realized: '-60',
            floating: '-30',
            fees: '0',
            funding: '0',
            fundingReceived: '0',
            fundingPaid: '0',
            other: '-10',
            missing: [],
            tradeCount: 2,
            missingPrices: 0,
            otherCurrency: 0,
            ...today,
          },
        },
      }) as unknown as AccountRiskView

    const late = todayText(view({}), account)
    expect(late).toContain('从 ')
    expect(late).toContain(' 算起')
    expect(late).toContain('其他')

    const fallback = todayText(
      view({
        basis: 'fallback',
        baselineTime: null,
        other: '0',
        missing: [
          'noEquity',
          'lateBaseline',
          'staleEquity',
          'transfersUnsynced',
          'fundingUnsynced',
          'equityCurrencyMismatch',
        ],
      }),
      account,
    )
    expect(fallback).toContain('缺实时权益')
    expect(fallback).toContain('今日起点晚于 0 点')
    expect(fallback).toContain('权益读数已过期')
    expect(fallback).toContain('转账未同步')
    expect(fallback).toContain('资金费未同步')
    expect(fallback).toContain('权益币种无法换算')
  })
})
