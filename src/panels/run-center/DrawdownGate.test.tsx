// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { DrawdownGate } from './DrawdownGate'

await activateLocale('zh-CN')
const html = (node: ReactElement) =>
  renderToString(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

describe('回撤闸', () => {
  it('没配线：写没有回撤闸和原因', () => {
    const out = html(<DrawdownGate gate={{ warnPct: null, stopPct: null, missing: ['katana.toml 没配线'] }} />)
    expect(out).toContain('没有回撤闸')
    expect(out).toContain('katana.toml 没配线')
    expect(out).not.toContain('停止线')
  })

  it('线配了但缺别的：另一个标题，线照样写出来', () => {
    const out = html(<DrawdownGate gate={{ warnPct: '5', stopPct: '10', missing: ['网关没给账户总权益'] }} />)
    expect(out).toContain('回撤闸没在起作用')
    expect(out).not.toContain('没有回撤闸')
    expect(out).toContain('停止线 10%')
  })

  it('齐了写两条配置线，并说明不代表当前状态', () => {
    const out = html(<DrawdownGate gate={{ warnPct: '5', stopPct: '10', missing: [] }} />)
    expect(out).toContain('警戒线 5%，停止线 10%。这不表示当前有没有触发')
  })

  it('引擎没报这一项时明说', () => {
    expect(html(<DrawdownGate gate={undefined} />)).toContain('不能确认有没有闸')
  })
})
