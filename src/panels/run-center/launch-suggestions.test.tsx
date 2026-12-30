// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { capSuggestion, fillRisk, riskSuggestion, TRIAL_BAR } from './launch-suggestions'
import { PreviewEstimate, RiskNote } from './PreviewEstimate'
import { TrialBar } from './TrialBar'

// 启动表单（#3324）：定投的两项限额建议值从这次填的参数来；本机模拟撮合的 1 分钟试跑写明是试跑。

const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const NONE = { ok: false, kind: 'no_estimate', message: '这个策略暂不支持预估' } as const
const draft = { amount: '50', capital: '1000' }

describe('限额建议值', () => {
  it('定投：单笔 = 每期金额，最大仓位 = 总投入上限', () => {
    expect(capSuggestion(NONE, 'dca', draft)).toEqual({
      source: 'dca',
      values: { maxNotional: '50', maxPositionNotional: '1000' },
    })
  })

  it('推不出来就不给：别的策略、参数空着或不是正数、引擎太旧、预估还没回来', () => {
    expect(capSuggestion(NONE, 'grid', draft)).toBeNull()
    expect(capSuggestion(NONE, 'dca', { amount: '', capital: '1000' })).toBeNull()
    expect(capSuggestion(NONE, 'dca', { amount: '0', capital: '1000' })).toBeNull()
    expect(capSuggestion(NONE, 'dca', { amount: '50', capital: 'abc' })).toBeNull()
    expect(capSuggestion({ ok: false, kind: 'too_old', message: 'old' }, 'dca', draft)).toBeNull()
    expect(capSuggestion(null, 'dca', draft)).toBeNull()
  })

  it('引擎给了建议值就用引擎的', () => {
    const suggested = {
      maxNotional: '1000',
      maxPositionNotional: '3000',
      maxPositionQuantity: '1',
      drawdownStop: '1500',
      minEquity: null,
    }
    const result = {
      ok: true,
      preview: { reason: null, currency: 'USDT', equity: '10000', price: '1', estimate: null, suggested },
    } as const
    expect(capSuggestion(result, 'dca', draft)).toEqual({ source: 'engine', values: suggested })
  })

  it('没有建议值时写为什么', () => {
    expect(render(<PreviewEstimate result={NONE} pending={false} catalogId="grid" />)).toContain('算不出第一笔开多大')
    expect(render(<PreviewEstimate result={NONE} pending={false} catalogId="dca" />)).toContain('填好以后给限额建议值')
    expect(render(<PreviewEstimate result={NONE} pending={false} catalogId="dca" suggested />)).toContain(
      '按你填的参数给',
    )
  })
})

describe('单笔风险建议值', () => {
  const preview = (estimate: object | null, reason: string | null = null) =>
    ({
      ok: true,
      preview: { reason, currency: 'USDT', equity: '10000', price: '1', estimate, suggested: null },
    }) as Parameters<typeof riskSuggestion>[0]
  // 走查实测：默认风险 30 的第一笔名义 12688.49，上限 999.96
  const first = preview({ notional: '12688.49' })

  it('按两项名义上限里较小那个的 95% 反推，向下取到 0.01', () => {
    expect(riskSuggestion(first, ['999.96', '2999.88'], '30', '30')).toEqual({
      value: '2.24',
      cap: '999.96',
      isDefault: false,
    })
    expect(riskSuggestion(first, ['999.96', '500'], '30', '30').value).toBe('1.12')
  })

  it('取整后仍略超时，拿新的预估再算只会变小', () => {
    const again = riskSuggestion(preview({ notional: '1001.44' }), ['1000'], '18.12', '30')
    expect(again.value).toBe('17.18')
  })

  it('默认值只超过上限的 95% 时也往下收', () => {
    expect(riskSuggestion(preview({ notional: '960' }), ['1000'], '30', '30')).toMatchObject({
      value: '29.68',
      isDefault: false,
    })
  })

  it('放得下时不高过策略默认值', () => {
    expect(riskSuggestion(preview({ notional: '100' }), ['1000'], '30', '30')).toEqual({
      value: '30',
      cap: '1000',
      isDefault: true,
    })
  })

  it('算不出就不给值，带原因', () => {
    expect(riskSuggestion(first, [undefined, ''], '30', '30')).toMatchObject({ value: null, why: 'no_cap' })
    expect(riskSuggestion(NONE, ['100'], '30', '30')).toMatchObject({ value: null, why: 'no_preview' })
    expect(riskSuggestion(preview(null, '历史 K 线不够'), ['100'], '30', '30')).toEqual({
      value: null,
      why: 'no_estimate',
      reason: '历史 K 线不够',
    })
    expect(riskSuggestion(preview({ notional: '0' }), ['100'], '30', '30').value).toBeNull()
  })

  it('字段下面写明来历，给不出时写为什么', () => {
    expect(render(<RiskNote advice={{ value: '2.35', cap: '999.96', isDefault: false }} unit="USDT" />)).toContain(
      '999.96 USDT 的 95% 反推',
    )
    expect(render(<RiskNote advice={{ value: null, why: 'no_cap', reason: null }} unit="" />)).toContain('没报账户权益')
    expect(render(<RiskNote advice={null} unit="" />)).toContain('正在按账户额度算')
  })
})

describe('1 分钟试跑', () => {
  const bar = (value: string, interval: string | null = '7') =>
    render(<TrialBar value={value} fallback="1-DAY-LAST-EXTERNAL" interval={interval} onChange={() => {}} />)

  it('默认 K 线时只给按钮，换上以后写明是试跑、能改回', () => {
    expect(bar('1-DAY-LAST-EXTERNAL')).toContain('用 1 分钟 K 线试跑')
    expect(bar('1-DAY-LAST-EXTERNAL')).not.toContain('不是策略默认')
    const on = bar(TRIAL_BAR)
    for (const text of ['试跑非默认', '下一根收盘买首笔', '之后每 7 天', '改回默认 K 线'])
      expect(on).toContain(text)
    expect(bar(TRIAL_BAR, null)).toContain('按 1 分钟信号下单')
  })

  it('策略默认就是 1 分钟时没有这一项', () => {
    expect(render(<TrialBar value={TRIAL_BAR} fallback={TRIAL_BAR} interval={null} onChange={() => {}} />)).toBe('')
  })
})

describe('预估在路上时人已经手填单笔风险', () => {
  it('发出时的值还在就写建议，人改过就不动', () => {
    expect(fillRisk({ risk: '' }, '', '2.36')).toEqual({ risk: '2.36' })
    // 手填的正好是策略默认值：请求不变，预估照样会回来
    expect(fillRisk({ risk: '30' }, '', '2.36')).toEqual({ risk: '30' })
    // 预估没成时建议是空串，也不能清掉手填的
    expect(fillRisk({ risk: '30' }, '', '')).toEqual({ risk: '30' })
  })
})
