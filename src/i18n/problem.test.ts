// SPDX-License-Identifier: AGPL-3.0-only
import { setupI18n } from '@lingui/core'
import { describe, expect, it } from 'vite-plus/test'
import { renderProblem, sub } from './problem'

describe('renderProblem：嵌套的原因', () => {
  const i18n = setupI18n({
    locale: 'zh-CN',
    messages: { 'zh-CN': { inner: '{date} 不是交易日', outer: '取不到：{why}' } },
  })

  it('描述符带 message 时嵌套的值照样渲染', () => {
    const inner = { id: 'inner', message: '{date} 不是交易日', values: { date: '2026-10-18' } }
    expect(renderProblem({ id: 'outer', message: '取不到：{why}', values: { why: sub(inner) } }, i18n)).toBe(
      '取不到：2026-10-18 不是交易日',
    )
  })

  it('正式构建里 msg 宏去掉了 message 只剩 id：嵌套的值也渲染，不显示成 [object Object]', () => {
    const inner = { id: 'inner', values: { date: '2026-10-18' } }
    expect(renderProblem({ id: 'outer', values: { why: sub(inner) } }, i18n)).toBe('取不到：2026-10-18 不是交易日')
  })
})
