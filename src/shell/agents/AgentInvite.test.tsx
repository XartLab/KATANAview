// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { i18n } from '../../i18n/i18n'
import { describe, expect, it } from 'vite-plus/test'
import { AgentInvite } from './AgentInvite'

// 渲染用到 useLingui 的组件要包 I18nProvider（见 settings-pages.test.tsx）。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

describe('连接你的 Agent', () => {
  it('没有 Agent 连上来：一句可复制的话、复制钮、「正在等待你的 Agent」', () => {
    const html = renderToStaticMarkup(<AgentInvite fresh={null} address="http://127.0.0.1:5173" />)
    expect(html).toContain('Read http://127.0.0.1:5173/llms.txt and connect yourself to KATANA')
    expect(html).not.toContain('window.katana')
    expect(html).toContain('aria-label="复制这句话"')
    expect(html).toContain('正在等待你的 Agent')
  })

  it('刚连上来一个：等待换成「已连上」', () => {
    const html = renderToStaticMarkup(<AgentInvite fresh="my-bot" address="http://127.0.0.1:5173" />)
    expect(html).toContain('my-bot 已连上')
    expect(html).not.toContain('正在等待你的 Agent')
  })
})
