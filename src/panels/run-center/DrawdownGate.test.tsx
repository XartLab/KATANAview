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
  it('缺条件就写没有，并逐条写原因', () => {
    const out = html(
      <DrawdownGate gate={{ warnPct: '5', stopPct: '10', missing: ['执行模式 replay 没有实时回撤闸'] }} />,
    )
    expect(out).toContain('没有回撤闸')
    expect(out).toContain('执行模式 replay 没有实时回撤闸')
    expect(out).not.toContain('停止线')
  })

  it('齐了写两条线', () => {
    expect(html(<DrawdownGate gate={{ warnPct: '5', stopPct: '10', missing: [] }} />)).toContain(
      '警戒线 5%，停止线 10%',
    )
  })

  it('引擎没报这一项时不下判断', () => {
    expect(html(<DrawdownGate gate={undefined} />)).toBe('')
  })
})
