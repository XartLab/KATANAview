// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { EngineAiAnswer } from '@katanaview/market/wire/engine'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { formatDateTime } from '../../time/format'
import { AiAnswers } from './AiAnswers'

// AI 最近的回答（k-atana#4180）：界面新的在前、标明来自 AI，发没发单三种写法分得清。

const answer = (minute: number, more: Partial<EngineAiAnswer>): EngineAiAnswer => ({
  time: Date.UTC(2026, 11, 28, 4, minute, 1),
  barTs: Date.UTC(2026, 11, 28, 4, minute),
  action: null,
  ordered: false,
  why: null,
  ...more,
})
const answers = [
  answer(1, { why: 'AI 回复里没有方向' }),
  answer(2, { action: 'hold', why: '模型回的是 hold' }),
  answer(3, { action: 'buy', ordered: true }),
  answer(4, { action: 'sell', ordered: null }),
]
const render = (list: readonly EngineAiAnswer[]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <AiAnswers answers={list} />
    </I18nProvider>,
  )

describe('AI 的回答', () => {
  it('新的在前，写明来自 AI；why 原样', () => {
    const html = render(answers)
    expect(html).toContain('以下由 AI 模型给出')
    const order = ['AI 说卖', 'AI 说买', 'AI 说观望', '没拿到回答'].map((text) => html.indexOf(text))
    expect(order.every((at, i) => at >= 0 && (i === 0 || at > (order[i - 1] ?? 0)))).toBe(true)
    for (const text of ['等在途订单处理完', '已发单（成交看订单）', '没发单', 'AI 回复里没有方向', '模型回的是 hold'])
      expect(html).toContain(text)
    expect(html).toContain(formatDateTime(Date.UTC(2026, 11, 28, 4, 4, 1)))
  })

  it('还没有回答时说一句', () => {
    expect(render([])).toContain('还没有回答')
  })
})
