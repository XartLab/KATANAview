// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { AI_USAGE_PAGE, denialParts, denialText, isDenial, parseBilling, receiptText, usd } from './billing'

// AI 用量（#2820）页面这一侧的说法：服务只交原因与数，话由这里写。
describe('AI 用量的说法', () => {
  it('被预算拦下：写明哪个预算、上限、已用、在途、这次要多少、差多少', () => {
    const denial = {
      reason: 'budget_exceeded',
      model: 'anthropic/claude-sonnet-5-5',
      principal: 'ui',
      period: 'Day',
      limit: 10_000,
      settled: 2_500,
      in_flight: 0,
      requested: 1_300_000,
      short_by: 1_292_500,
    }
    expect(isDenial(denial)).toBe(true)
    const text = denialText(denial as never)
    expect(text).toContain('界面的每日预算 $0.01，')
    expect(text).toContain('已用 $0.0025')
    expect(text).toContain('这次最多要 $1.30')
    expect(text).toContain('还差 $1.29')
  })

  it('没定价：写模型名与去哪里填价', () => {
    expect(denialText({ reason: 'unknown_model', model: 'openrouter/x' })).toContain('openrouter/x 没有定价')
  })

  it('回执：输入、输出，有缓存才写缓存，最后是美元', () => {
    expect(receiptText({ input: 1200, output: 35, cacheRead: 0, cacheWrite: 0, cost: 105 })).toBe(
      '输入 1,200 · 输出 35 · $0.0001',
    )
    expect(receiptText({ input: 10, output: 5, cacheRead: 900, cacheWrite: 40, cost: 25_000 })).toBe(
      '输入 10 · 输出 5 · 缓存读 900 · 缓存写 40 · $0.03',
    )
    expect(usd(0)).toBe('$0.00')
  })

  // 关掉：receiptText 里 cost 为 null 时仍走 usd()，这条红（null 会写成 $0.00）。
  it('回执：没有价的调用写「未定价」，不写 $0', () => {
    expect(receiptText({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: null })).toBe(
      '输入 10 · 输出 5 · 未定价',
    )
    expect(receiptText({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0 })).toBe('输入 10 · 输出 5 · $0.00')
  })

  it('被拒提示分成说明与能点的一句，指向「设置 › AI 用量」那一页', () => {
    for (const reason of ['unknown_model', 'unpriced', 'unavailable'] as const) {
      const { text, link } = denialParts({ reason, model: 'a/b' })
      expect(text).not.toContain('设置 › AI 用量')
      expect(link).toContain('「设置 › AI 用量」')
    }
    expect(AI_USAGE_PAGE).toBe('aiUsage')
  })

  it('服务的回答形状不对就是 null', () => {
    expect(parseBilling({ available: true })).toBeNull()
    expect(
      parseBilling({ available: true, budgets: [], models: [], statement: [], callers: ['ui'], inFlight: 0 }),
    ).toMatchObject({ available: true, callers: ['ui'], persistent: false, unavailable: null, chatMaxOutput: 16_384 })
    expect(
      parseBilling({
        available: false,
        budgets: [],
        models: [],
        statement: [],
        callers: [],
        unavailable: { reason: 'ledger', kind: 'corrupt', detail: 'x', files: ['/d/events.jsonl'], recoverable: true },
      })?.unavailable,
    ).toMatchObject({ reason: 'ledger', kind: 'corrupt', files: ['/d/events.jsonl'], recoverable: true })
  })
})
