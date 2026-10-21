// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { LocalServiceMonitor, LocalServiceState } from '../connections/local-service'
import { LocalServiceConnections } from './LocalServiceConnections'
import { LocalServiceStatus } from './LocalServiceStatus'

const fixed = (state: LocalServiceState): LocalServiceMonitor => ({
  get: () => state,
  endpoint: () => null,
  subscribe: () => () => {},
  refresh: () => {},
})

const chip = (state: LocalServiceState) =>
  renderToStaticMarkup(<LocalServiceStatus monitor={fixed(state)} onOpen={() => {}} />)

describe('顶栏的本机服务状态', () => {
  it('连上了：绿灯，写「已连接本机服务」', () => {
    const html = chip({ status: 'connected', version: '0.1.0' })
    expect(html).toContain('aria-label="已连接本机服务"')
    expect(html).toContain('k-led ok')
    expect(html).toContain('<span>已连接本机服务</span>')
    expect(html).toContain('title="版本 0.1.0"')
  })

  it('没有办法找到服务：灰灯，写「未连接本机服务」，提示怎么开', () => {
    const html = chip({ status: 'absent' })
    expect(html).toContain('<span>未连接本机服务</span>')
    expect(html).not.toContain('k-led ok')
    expect(html).toContain('pnpm dev:service')
  })

  it('连上过又断了：红灯，写「本机服务已断开」，原因在提示里', () => {
    const html = chip({ status: 'disconnected', message: '连不上本机服务', wasConnected: true })
    expect(html).toContain('<span>本机服务已断开</span>')
    expect(html).toContain('k-led danger')
    expect(html).toContain('title="连不上本机服务"')
  })

  it('连接窗里的一节：状态与说明（版本）', () => {
    const html = renderToStaticMarkup(
      <LocalServiceConnections monitor={fixed({ status: 'connected', version: '0.1.0' })} />,
    )
    expect(html).toContain('KATANA 本机服务')
    expect(html).toContain('aria-label="已连接本机服务"')
    expect(html).toContain('0.1.0')
  })
})
