// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { PanelAction } from '../kit/types'
import { showTradeOnChart } from './show-trade'

beforeAll(() => activateLocale('zh-CN'))

const target = { symbol: '300750.XSHE', from: 1_000, to: 5_000 }

function ctxOf(group: 'A' | null, symbol: string | null, fail?: PanelAction['type']) {
  const sent: PanelAction[] = []
  return {
    sent,
    ctx: {
      instance: { group, symbol },
      dispatch: (action: PanelAction) => {
        sent.push(action)
        return action.type === fail ? { ok: false as const, message: '没有这个品种' } : { ok: true as const }
      },
    } as never,
  }
}

describe('交易 K 线的「在图表里打开」', () => {
  it('先换联动组里图的品种，再摆到进场到出场这一段', () => {
    const { ctx, sent } = ctxOf('A', '600519.XSHG')
    expect(showTradeOnChart(ctx, target)).toEqual({ ok: true })
    expect(sent).toEqual([
      { type: 'symbol', symbol: '300750.XSHE' },
      { type: 'showRange', symbol: '300750.XSHE', from: 1_000, to: 5_000 },
    ])
  })

  it('已经是这个品种就不再换', () => {
    const { ctx, sent } = ctxOf('A', '300750.XSHE')
    showTradeOnChart(ctx, target)
    expect(sent.map((action) => action.type)).toEqual(['showRange'])
  })

  it('没进联动组：什么也不发，说清要先联动', () => {
    const { ctx, sent } = ctxOf(null, null)
    const result = showTradeOnChart(ctx, target)
    expect(sent).toEqual([])
    expect(result).toMatchObject({ ok: false })
    if (!result.ok) expect(result.message).toContain('先联动')
  })

  it('换品种没成：带着原因返回，不摆范围', () => {
    const { ctx, sent } = ctxOf('A', null, 'symbol')
    expect(showTradeOnChart(ctx, target)).toEqual({ ok: false, message: '没有这个品种' })
    expect(sent.map((action) => action.type)).toEqual(['symbol'])
  })
})
