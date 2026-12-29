// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import '../../i18n/test-locale'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { publishSequence, retractSequence } from '../kit/symbol/symbol-sequence'
import type { PanelContext } from '../kit/types'
import { SymbolDetailsBody } from './SymbolDetailsBody'

// 切到没连接的品种（空态）时，上一只 / 下一只还在（#2722 审查，Codex P2）：导航只看联动组、当前品种与列表顺序，不看行情解析成没成。
// 不用 vi.mock（单测的 shared 组不隔离，模块替换在那里不可靠，#2669）：宿主只给一个没有任何连接的偏好，品种就真的走「没连接」的空态。
const host = () => ({ store: createStore({ prefs: { connections: [] } }) }) as unknown as PanelHost
const ctx = (symbol: string) =>
  ({
    instance: { id: 'sd', kind: 'symbolDetails', group: 'A', symbol },
    dispatch: () => ({ ok: true }),
    openDialog: () => {},
  }) as unknown as PanelContext
const render = (symbol: string) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host()}>
        <SymbolDetailsBody ctx={ctx(symbol)} />
      </PanelHostContext>
    </I18nProvider>,
  )

describe('SymbolDetailsBody 的上一只 / 下一只', () => {
  afterEach(() => retractSequence('wl'))

  it('品种的数据源没连接（空态）时导航还在，写第几只，两边都能切', () => {
    publishSequence('wl', 'A', '自选', ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT-PERP.SIM'])
    const html = render('SIM2USDT-PERP.SIM')
    expect(html).toContain('品种详情不显示任何数字')
    expect(html).toContain('data-slot="sequence-nav"')
    expect(html).toContain('aria-label="在「自选」里切换品种"')
    expect(html).toContain('第 2 / 3 只')
    expect(html).toContain('aria-label="上一只"')
    expect(html).toContain('aria-label="下一只"')
    expect(html).not.toMatch(/<button(?=[^>]*aria-label="[上下]一只")[^>]*aria-disabled="true"/)
  })

  it('首尾禁用对应方向，保留按键焦点', () => {
    publishSequence('wl', 'A', '自选', ['SIM2USDT-PERP.SIM', 'SIM1USDT-PERP.SIM'])
    expect(render('SIM2USDT-PERP.SIM')).toMatch(/<button(?=[^>]*aria-label="上一只")[^>]*aria-disabled="true"/)
    expect(render('SIM1USDT-PERP.SIM')).toMatch(/<button(?=[^>]*aria-label="下一只")[^>]*aria-disabled="true"/)
  })

  it('不在任何列表里：没有导航，只有空态', () => {
    const html = render('SIM9USDT-PERP.SIM')
    expect(html).toContain('品种详情不显示任何数字')
    expect(html).not.toContain('data-slot="sequence-nav"')
  })
})
