// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { describeSourceCard, SEARCH_FROM, type SourceCardView } from '../connections/connection-view'
import type { LocalServiceState } from '../connections/local-service'
import type { DataSource } from '../connections/source-types'
import { AccountsPane } from './AccountsPane'
import { DataSourcesPane } from './DataSourcesPane'

const UP: LocalServiceState = { status: 'connected', version: '0.1.0', latencyMs: 5 }

const card = (id: string, on = false): SourceCardView =>
  describeSourceCard(
    {
      id: `service:${id}`,
      venues: [id] as readonly string[],
      name: `${id}（本机服务）`,
      scope: '范围',
      note: '说明',
      state: 'ready',
    } as DataSource,
    on,
    UP,
    { status: 'up', version: '0.1.0' },
  )

const render = (cards: SourceCardView[], service: LocalServiceState = UP) =>
  renderToStaticMarkup(
    <DataSourcesPane cards={cards} service={service} link={{ status: 'idle' }} onToggle={() => {}} />,
  )

describe('行情数据源一块', () => {
  it('每个数据源一张卡：logo、名字、一行状态、一个主操作', () => {
    const html = render([card('binance', true), card('okx')])
    expect(html.match(/kc-conn-card"|kc-conn-card /g)).toHaveLength(2)
    expect(html).toContain('<svg') // 币安 logo
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"[^>]*aria-label="binance"/)
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-label="okx"/)
    expect(html).toContain('>已连接<')
    expect(html).toContain('>未连接<')
  })

  it('卡片列的是服务给的任何数据源，不写死币安', () => {
    const html = render([card('somewhere')])
    expect(html).toContain('somewhere')
    expect(html).not.toContain('币安')
  })

  it('卡片少时没有搜索，多到一屏放不下才有', () => {
    const few = Array.from({ length: SEARCH_FROM - 1 }, (_, index) => card(`s${index}`))
    const many = Array.from({ length: SEARCH_FROM }, (_, index) => card(`s${index}`))
    expect(render(few)).not.toContain('搜索数据源')
    expect(render(many)).toContain('aria-label="搜索数据源"')
  })

  it('一个数据源都没有时说为什么：服务没找到、服务断了、服务连上了但没给', () => {
    expect(render([], { status: 'absent' })).toContain('请用桌面版打开 KATANA')
    expect(render([], { status: 'disconnected', message: 'x', wasConnected: true })).toContain('本机服务停了')
    expect(render([], UP)).toContain('现在没有提供任何数据源')
    // 不放灰着的按钮。
    expect(render([], { status: 'absent' })).not.toContain('<button')
  })
})

describe('交易账户一块', () => {
  it('有 OKX 模拟盘一节；没有可连的实盘账户：写原因与现在能做什么，没有按钮，没有开发者术语', () => {
    const html = renderToStaticMarkup(<AccountsPane />)
    expect(html).toContain('OKX 模拟盘')
    expect(html).toContain('实盘账户还没开放')
    expect(html).toContain('回放交易')
    expect(html).not.toContain('<button')
    expect(html).not.toMatch(/Execution Gateway|window\./)
  })
})
