// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { i18n } from '../i18n/i18n'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../connections/engine'
import { tradingEnv, type TradingEnv } from '../execution/test-env'
import { createIncidentStore, SERVICE_KEY } from '../workspace/connection-sounds'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { IncidentBar } from './IncidentBar'

// 顶栏下的横幅（#1803）：断线与引擎没停挂在这里，用 alert 播报，状态解除就不画。浏览器里的整条流程见 e2e/incident-bar.spec.ts。

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

let env: TradingEnv
afterEach(() => env?.dispose())

const engine = (lockStop?: { at: number; ok: boolean; message?: string }): EngineStore => ({
  get: () => ({
    view: { link: 'connected', url: 'ws://127.0.0.1:1', snapshot: null, receivedAt: null, budgets: {}, lockStop },
    stop: { status: 'idle' },
  }),
  subscribe: () => () => {},
  stop: async () => ({ ok: true }),
  retry: () => {},
  instance: async () => ({ ok: true }),
  setParams: async () => ({ ok: true }),
  setBudget: async () => ({ ok: true, effect: 'applied' }),
  confirmBudget: async () => ({ ok: true, effect: 'applied' }),
})

async function setup() {
  env = await tradingEnv()
  return createConsoleController(memory(), env.ledger, env.client)
}

describe('顶栏下的横幅', () => {
  it('没有断线、引擎没事：什么都不画', async () => {
    const controller = await setup()
    const html = renderToStaticMarkup(
      <IncidentBar
        controller={controller}
        onOpenConnections={() => {}}
        incidents={createIncidentStore()}
        engine={engine()}
      />,
    )
    expect(html).toBe('')
  })

  it('本机服务断了：一条 alert，只说服务（不把数据源再列一遍）、从几点起、影响什么，给「管理连接…」', async () => {
    const controller = await setup()
    const incidents = createIncidentStore()
    incidents.setState(() => ({
      lost: [
        { key: SERVICE_KEY, since: Date.UTC(2026, 10, 12, 6, 2, 11) },
        { key: 'service:binance', since: Date.UTC(2026, 10, 12, 6, 2, 11) },
      ],
      recoveries: 0,
    }))
    const html = renderToStaticMarkup(
      <IncidentBar controller={controller} onOpenConnections={() => {}} incidents={incidents} engine={engine()} />,
    )
    expect(html.match(/role="alert"/g)).toHaveLength(1)
    expect(html).toContain('本机服务断开')
    expect(html).toContain('恢复前不能下单，行情和账户不更新')
    expect(html).not.toContain('service:binance')
    expect(html).toContain('管理连接…')
  })

  it('交易锁着、引擎没回执停下：一条 alert 写原因和怎么办；没锁或确认停了不画', async () => {
    const controller = await setup()
    const render = (lockStop?: { at: number; ok: boolean; message?: string }) =>
      renderToStaticMarkup(
        <IncidentBar
          controller={controller}
          onOpenConnections={() => {}}
          incidents={createIncidentStore()}
          engine={engine(lockStop)}
        />,
      )
    expect(render({ at: 0, ok: false, message: '引擎桥没有连上' })).toBe('')
    await controller.execution.setLocked(true)
    await env.settle()
    const html = render({ at: 0, ok: false, message: '引擎桥没有连上' })
    expect(html).toContain('role="alert"')
    expect(html).toContain('外部引擎没回执停下：引擎桥没有连上')
    expect(html).toContain('到运行引擎的那台机器上看一眼')
    expect(render({ at: 0, ok: true })).toBe('')
  })
})
