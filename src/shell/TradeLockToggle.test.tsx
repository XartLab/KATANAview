// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { activateLocale, i18n } from '../i18n/i18n'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../connections/service/engine'
import { tradingEnv, type TradingEnv } from '../execution/test-env'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { TradeLockToggle } from './TradeLockToggle'

// 渲染用到 useLingui 的组件要包 I18nProvider（见 settings-pages.test.tsx）。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

// 交易锁在本机服务里（决策记录 0029）：牌子读执行客户端从服务推来的状态，按钮发命令给服务。

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

let env: TradingEnv
afterEach(() => env?.dispose())

async function setup() {
  env = await tradingEnv()
  return { env, controller: createConsoleController(memory(), env.ledger, env.client) }
}

describe('顶栏的交易锁', () => {
  it('没锁时没按下、不写字；锁上时按下、红色牌子写「交易已锁定」并说只许减仓、怎么解锁', async () => {
    const { controller, env } = await setup()
    const render = () => renderToStaticMarkup(<TradeLockToggle controller={controller} />)
    expect(render()).toContain('aria-pressed="false"')
    expect(render()).not.toContain('交易已锁定</span>')
    await controller.execution.setLocked(true)
    await env.settle()
    expect(render()).toContain('aria-pressed="true"')
    expect(render()).toContain('class="kc-trade-lock is-locked"')
    expect(render()).toContain('交易已锁定</span>')
    expect(render()).toContain('只许减仓')
    expect(render()).toContain('点一下解锁')
  })

  it('英文界面下牌子与提示写英文：切到英文、锁上后不出现汉字，切回中文又写中文', async () => {
    const { controller, env } = await setup()
    await controller.execution.setLocked(true)
    await env.settle()
    const render = () => renderToStaticMarkup(<TradeLockToggle controller={controller} />)
    try {
      await activateLocale('en')
      const html = render()
      expect(html).toContain('Trading locked</span>')
      expect(html).toContain('reduce-only')
      expect(html).not.toMatch(/[\u4e00-\u9fff]/)
    } finally {
      await activateLocale('zh-CN')
    }
    expect(render()).toContain('交易已锁定</span>')
  })

  it('锁的状态是服务的：服务那边（别的页面、Agent 直连）改了，牌子跟着变', async () => {
    const { controller, env } = await setup()
    env.service.gateway.setLocked(true)
    env.service.tick()
    await env.settle()
    expect(renderToStaticMarkup(<TradeLockToggle controller={controller} />)).toContain('aria-pressed="true"')
  })

  it('没连上本机服务：按钮灰着、说明锁在服务里', async () => {
    const { controller, env } = await setup()
    env.wire.drop()
    await env.settle()
    const html = renderToStaticMarkup(<TradeLockToggle controller={controller} />)
    expect(html).toMatch(/<button[^>]*disabled=""/)
    expect(html).toContain('本机服务没连上')
  })

  it('锁着而服务报引擎没确认停止：牌子上写「引擎未确认停止」；确认了、没回执或没锁就不写', async () => {
    const { controller, env } = await setup()
    await controller.execution.setLocked(true)
    await env.settle()
    const engine = (lockStop?: { at: number; ok: boolean; message?: string }): EngineStore => ({
      get: () => ({
        view: {
          link: 'connected',
          url: 'ws://127.0.0.1:1',
          snapshot: null,
          receivedAt: null,
          records: {},
          ...(lockStop ? { lockStop: { stoppedAt: null, running: [], ...lockStop } } : {}),
        },
        stop: { status: 'idle' },
      }),
      subscribe: () => () => {},
      stop: async () => ({ ok: true }),
      retry: () => {},
      instance: async () => ({ ok: true }),
      claim: async () => ({ ok: true }),
      history: () => new Promise(() => {}),
      setParams: async () => ({ ok: true }),
      preview: async () => ({ ok: false as const, message: 'no preview' }),
      setPlanLevels: async () => ({ ok: true }),
      volumes: async () => ({ ok: false as const, message: 'no volumes' }),
      setLimits: async () => ({ ok: true }),
      confirmLimits: async () => ({ ok: true }),
      cancelLimits: async () => ({ ok: true }),
      release: async () => ({ ok: true }),
      resolve: async () => ({ ok: true }),
      setDrawdownGate: async () => ({ ok: true }),
      catalog: async () => ({ ok: false as const, message: 'no catalog' }),
      backtest: () => () => {},
      backtestRead: () => () => {},
      create: async () => ({ ok: false as const, message: 'no create' }),
    })
    const render = (lockStop?: { at: number; ok: boolean; message?: string }) =>
      renderToStaticMarkup(<TradeLockToggle controller={controller} engine={engine(lockStop)} />)
    expect(render({ at: 0, ok: false, message: '引擎桥没有连上' })).toContain('引擎未确认停止')
    expect(render({ at: 0, ok: true })).not.toContain('引擎未确认停止')
    expect(render()).not.toContain('引擎未确认停止')
  })

  it('点锁只锁，不再自己叫引擎停：停止只由服务发（0029、0042 第 4 条），前端再发就是两次 stop', () => {
    // 这里没有 DOM 环境点按钮，所以扫源码；服务一侧「每次锁恰好一次 stop」在 nautilus-bridge-lock.test.ts 与 e2e/run-center.spec.ts 里证。
    const source = readFileSync(new URL('./TradeLockToggle.tsx', import.meta.url), 'utf8')
    expect(source).not.toMatch(/\.stop\(/)
  })
})
