// SPDX-License-Identifier: AGPL-3.0-only
import { SAVED_VIEWS } from '@katanaview/market/catalog'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { SavedViewOption } from './SavedViewOption'

// 品种搜索「已保存视图」里没有数据源的视图（#1654）：选不了、写明缺什么连接、给「去连接」；有数据源的照旧能选。

beforeAll(() => activateLocale('zh-CN'))

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const cme = SAVED_VIEWS.find((view) => view.id === 'cme')!
const noop = () => {}

describe('已保存视图的一项', () => {
  it('没有数据源：单选钮禁用，原因挂在 aria-describedby 上，旁边有「去连接」', () => {
    const html = render(<SavedViewOption view={cme} backed={false} selected={false} onSelect={noop} onConnect={noop} />)
    const radio = /<button[^>]*role="radio"[^>]*>/.exec(html)?.[0] ?? ''
    expect(radio).toContain('disabled')
    const described = /aria-describedby="([^"]+)"/.exec(radio)?.[1]
    expect(described).toBeTruthy()
    expect(html).toMatch(new RegExp(`<span id="${described}">缺 芝商所 CME 连接</span>`))
    expect(html).toContain('去连接')
    expect(html).toContain('aria-label="去连接：芝商所 CME"')
  })

  it('有数据源：能选、没有缺连接的说明、没有「去连接」', () => {
    const html = render(<SavedViewOption view={cme} backed selected={false} onSelect={noop} onConnect={noop} />)
    expect(html).not.toContain('disabled')
    expect(html).not.toContain('缺 ')
    expect(html).not.toContain('去连接')
    expect(html).toContain('role="radio"')
  })

  it('选中的那一项画对勾', () => {
    expect(render(<SavedViewOption view={cme} backed selected onSelect={noop} onConnect={noop} />)).toContain(
      'aria-checked="true"',
    )
  })
})
