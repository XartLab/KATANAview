// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineState, EngineStore } from '../connections/engine'
import { tradingEnv, type TradingEnv } from '../execution/test-env'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { TradeLockToggle } from './TradeLockToggle'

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

  it('锁着而引擎没确认停止：牌子上写「引擎未确认停止」；确认了或没按过就不写', async () => {
    const { controller, env } = await setup()
    await controller.execution.setLocked(true)
    await env.settle()
    const engine = (stop: EngineState['stop']): EngineStore => ({
      get: () => ({ view: null, stop }),
      subscribe: () => () => {},
      stop: async () => ({ ok: true }),
      retry: () => {},
      instance: async () => ({ ok: true }),
      setParams: async () => ({ ok: true }),
    })
    const render = (stop: EngineState['stop']) =>
      renderToStaticMarkup(<TradeLockToggle controller={controller} engine={engine(stop)} />)
    expect(render({ status: 'failed', at: 0, message: '引擎桥没有连上' })).toContain('引擎未确认停止')
    expect(render({ status: 'ok', at: 0 })).not.toContain('引擎未确认停止')
    expect(render({ status: 'idle' })).not.toContain('引擎未确认停止')
  })
})
