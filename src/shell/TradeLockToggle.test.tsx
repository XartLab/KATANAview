// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { EngineState, EngineStore } from '../connections/engine'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { TradeLockToggle } from './TradeLockToggle'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

describe('顶栏的交易锁', () => {
  it('没锁时没按下、不写字；锁上时按下、红色牌子写「交易已锁定」并说怎么解锁', () => {
    const controller = createConsoleController(memory())
    const render = () => renderToStaticMarkup(<TradeLockToggle controller={controller} />)
    expect(render()).toContain('aria-pressed="false"')
    expect(render()).not.toContain('交易已锁定</span>')
    controller.execution.setLocked(true)
    expect(render()).toContain('aria-pressed="true"')
    expect(render()).toContain('class="kc-trade-lock is-locked"')
    expect(render()).toContain('交易已锁定</span>')
    expect(render()).toContain('点一下解锁')
  })

  it('锁着而引擎没确认停止：牌子上写「引擎未确认停止」；确认了或没按过就不写', () => {
    const controller = createConsoleController(memory())
    controller.execution.setLocked(true)
    const engine = (stop: EngineState['stop']): EngineStore => ({
      get: () => ({ view: null, stop }),
      subscribe: () => () => {},
      stop: async () => ({ ok: true }),
    })
    const render = (stop: EngineState['stop']) =>
      renderToStaticMarkup(<TradeLockToggle controller={controller} engine={engine(stop)} />)
    expect(render({ status: 'failed', at: 0, message: '引擎桥没有连上' })).toContain('引擎未确认停止')
    expect(render({ status: 'ok', at: 0 })).not.toContain('引擎未确认停止')
    expect(render({ status: 'idle' })).not.toContain('引擎未确认停止')
  })
})
