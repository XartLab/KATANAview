// SPDX-License-Identifier: AGPL-3.0-only
// 「A 股数据源」一节的三态（#3021）：连接窗里没连服务、没装配 A 股时整节不显示（照旧）；设置 › 数据源里写一行字，不是空白。
// 读矩阵、选源、读不到的重试经真实浏览器验（服务端渲染不跑 effect）；行的写法由 SourceRow 管。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { LocalServiceMonitor, LocalServiceState } from '../../connections/service/local-service'
import { serviceSources } from '../../connections/sources/service-sources'
import { activateLocale, i18n } from '../../i18n/i18n'
import { AshareRoutingPane } from './AshareRoutingPane'

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => serviceSources.set([]))

const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const fixed = (state: LocalServiceState): LocalServiceMonitor => ({
  get: () => state,
  endpoint: () => ({ url: 'http://127.0.0.1:1', token: 't' }),
  subscribe: () => () => {},
  refresh: () => {},
})
const client = {
  get: async () => ({ ok: true as const, value: [] }),
  select: async () => ({ ok: true as const, value: [] }),
}
const connected: LocalServiceState = { status: 'connected', version: '0', latencyMs: 1 }

describe('A 股数据源：三态', () => {
  it('没连服务：连接窗里不显示；设置里写「本机服务没连上」', () => {
    const monitor = fixed({ status: 'absent' })
    expect(render(<AshareRoutingPane monitor={monitor} client={client} />)).toBe('')
    expect(render(<AshareRoutingPane monitor={monitor} client={client} standalone />)).toContain('本机服务没连上')
  })

  it('连上了但服务没装配 A 股：设置里写明，不是空白', () => {
    const out = render(<AshareRoutingPane monitor={fixed(connected)} client={client} standalone />)
    expect(out).toContain('本机服务没有装配 A 股数据源')
  })

  it('连上了、有 A 股、矩阵还没读回来：写「正在读」', () => {
    serviceSources.set([
      {
        id: 'ashare',
        venues: ['XSHG'],
        name: 'A-share public data',
        scope: '',
        note: '',
        firstTime: 0,
        state: 'ready',
        capabilities: {},
      } as SourceInfo,
    ])
    const out = render(<AshareRoutingPane monitor={fixed(connected)} client={client} standalone />)
    expect(out).toContain('正在读 A 股数据源')
    expect(render(<AshareRoutingPane monitor={fixed(connected)} client={client} />)).toBe('')
  })
})
