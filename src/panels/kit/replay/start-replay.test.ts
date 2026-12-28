// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../config'
import type { PanelHost } from '../host'
import { currentMode, setMode } from './replay-mode'
import { startReplayFromPanel } from './start-replay'
import type { PanelInstance } from '../types'

// 别的面板里的「开始回放」（#1452）：找到工作区里的第一张图表、切到它、进回放模式选起点。

const chart = (id: string, symbol: string | null): PanelInstance => ({
  id,
  kind: 'chart',
  symbol,
  group: 'A',
  config: emptyConfig(),
})

function host(widgets: PanelInstance[]) {
  const shown: string[] = []
  const stub: Pick<PanelHost, 'store' | 'showPanel'> = {
    store: {
      get: () =>
        ({
          prefs: {},
          workspace: { workspaces: [{ id: 'w1', name: 'w', layout: { panes: [{ widgets }] } }] },
        }) as never,
      subscribe: () => () => {},
    } as never,
    showPanel: (kind) => {
      shown.push(kind)
      return { ok: true, id: 'x' }
    },
  }
  return { stub, shown }
}

afterEach(() => setMode(null))

describe('startReplayFromPanel', () => {
  it('图表有品种：切到图表，这张图进回放模式、等着选起点', () => {
    const { stub, shown } = host([chart('c1', 'SIM1USDT-PERP.SIM')])
    expect(startReplayFromPanel(stub, 'w1')).toEqual({ ok: true })
    expect(shown).toEqual(['chart'])
    expect(currentMode()).toMatchObject({ owner: 'c1', scope: 'single', pick: true })
  })

  it('图表还没有品种：只切过去（它的空态引导连接和选品种），不进回放模式，说明原因', () => {
    const { stub, shown } = host([chart('c1', null)])
    const result = startReplayFromPanel(stub, 'w1')
    expect(result.ok).toBe(false)
    expect(shown).toEqual(['chart'])
    expect(currentMode()).toBeNull()
  })

  it('已经有一张图在回放模式里：只切到图表，不换主人', () => {
    setMode({ owner: 'other', scope: 'single', step: 'auto', speed: 1, pick: false, peers: [] })
    const { stub } = host([chart('c1', 'SIM1USDT-PERP.SIM')])
    expect(startReplayFromPanel(stub, 'w1')).toEqual({ ok: true })
    expect(currentMode()?.owner).toBe('other')
  })

  it('工作区里没有图表：showPanel 会补一张，但它没有品种，所以不进回放模式', () => {
    const { stub, shown } = host([])
    expect(startReplayFromPanel(stub, 'w1').ok).toBe(false)
    expect(shown).toEqual(['chart'])
    expect(currentMode()).toBeNull()
  })
})
