// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { i18n } from '../i18n/i18n'
import { describe, expect, it } from 'vite-plus/test'
import type { LocalServiceMonitor, LocalServiceState } from '../connections/local-service'
import { LocalServiceStatus } from './LocalServiceStatus'

// 渲染用到 useLingui 的组件要包 I18nProvider（见 settings-pages.test.tsx）。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const fixed = (state: LocalServiceState): LocalServiceMonitor => ({
  get: () => state,
  endpoint: () => null,
  subscribe: () => () => {},
  refresh: () => {},
})

const chip = (state: LocalServiceState) =>
  renderToStaticMarkup(<LocalServiceStatus monitor={fixed(state)} onOpen={() => {}} />)

// 弹出层的内容在 connections/connection-view.test.ts 里按状态逐一测，浏览器里的真弹出层在 e2e/connections.spec.ts。
describe('底栏的 SERVICE 段', () => {
  it('连上了：绿灯，无障碍名是「已连接本机服务」，读数是延迟毫秒数', () => {
    const html = chip({ status: 'connected', version: '0.1.0', latencyMs: 5 })
    expect(html).toContain('aria-label="已连接本机服务"')
    expect(html).toContain('k-led ok')
    expect(html).toContain('SERVICE')
    expect(html).toContain('>5ms<')
    expect(html).toContain('title="版本 0.1.0"')
  })

  it('没有办法找到服务：灰灯，读数是状态一个词，不放占位毫秒数，提示怎么开', () => {
    const html = chip({ status: 'absent' })
    expect(html).toContain('aria-label="未连接本机服务"')
    expect(html).toContain('>没有找到<')
    expect(html).not.toContain('ms<')
    expect(html).not.toContain('k-led ok')
    expect(html).toContain('请用桌面版打开 KATANA')
    // 用户看的提示里没有开发命令。
    expect(html).not.toContain('pnpm')
  })

  it('连上过又断了：红灯，读数写「已断开」，原因在提示里', () => {
    const html = chip({ status: 'disconnected', message: '连不上本机服务', wasConnected: true })
    expect(html).toContain('aria-label="本机服务已断开"')
    expect(html).toContain('>已断开<')
    expect(html).toContain('k-led danger')
    expect(html).toContain('title="连不上本机服务"')
  })
})
