// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from '../../workspace/model'
import type { ConsoleController } from '../../workspace/store'
import {
  applySetup,
  MARKET_SYMBOL,
  ONBOARDING_KEY,
  onboardingAtBoot,
  providersFor,
  templatesFor,
} from './onboarding-model'
import { stageLayout } from './stage'

const keys = { workspace: 'ws', prefs: 'prefs' }
const memory = (seed: Record<string, string> = {}): StoragePort => {
  const data = new Map(Object.entries(seed))
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

describe('初始化界面出不出现', () => {
  it('全新的弹，中途刷新（工作区已经存过）还弹，做完不再弹', () => {
    const storage = memory()
    expect(onboardingAtBoot(storage, keys)).toBe('show')
    storage.setItem('ws', '{}')
    expect(onboardingAtBoot(storage, keys)).toBe('show')
    storage.setItem(ONBOARDING_KEY, 'done')
    expect(onboardingAtBoot(storage, keys)).toBe('done')
  })

  it('存过工作区或连接的老用户不弹；只有空连接的偏好算全新', () => {
    expect(onboardingAtBoot(memory({ ws: '{}' }), keys)).toBe('done')
    expect(onboardingAtBoot(memory({ prefs: '{"connections":[{"id":"a"}]}' }), keys)).toBe('done')
    expect(onboardingAtBoot(memory({ prefs: '{"connections":[]}' }), keys)).toBe('show')
  })

  it('标记写不进照样放行，读不了就不弹', () => {
    const full: StoragePort = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(onboardingAtBoot(full, keys)).toBe('show')
    const broken: StoragePort = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {},
    }
    expect(onboardingAtBoot(broken, keys)).toBe('done')
  })

  it('按市场开模板、列经纪商', () => {
    expect(templatesFor(new Set(['cn', 'forex', 'crypto']))).toEqual(['trading-desk', 'cn-overview'])
    expect(templatesFor(new Set())).toEqual([])
    expect(providersFor(new Set(['forex']))).toEqual([])
    expect(providersFor(new Set(['cn']))).toEqual(['qmt'])
    expect(providersFor(new Set())).toEqual(['okx', 'binance', 'qmt'])
  })
})

describe('舞台缩放', () => {
  it('宽屏左栏 400、缩放 0.74，窄屏左栏 340、按剩余宽度', () => {
    expect(stageLayout(1600, 950)).toMatchObject({ column: 400, x: 464 })
    expect(stageLayout(1600, 950).scale).toBeCloseTo(0.74, 2)
    const narrow = stageLayout(1280, 720)
    expect(narrow).toMatchObject({ column: 340, x: 404 })
    expect(narrow.scale).toBeCloseTo(0.713, 2)
    expect(narrow.y).toBeCloseTo((720 - 720 * narrow.scale) / 2, 5)
  })
})

describe('引导走完', () => {
  const desk = (id: string) => ({
    id,
    origin: { kind: 'template', template: 'trading-desk' },
    layout: { panes: [{ widgets: [{ id: `${id}-chart`, kind: 'chart', symbol: 'ETHUSDT-PERP.OKX' }] }] },
  })
  const run = (active: string, markets: ('crypto' | 'forex' | 'cn')[], firstRun: boolean, ids = ['desk', 'other']) => {
    const workspaces = ids.map(desk)
    if (workspaces[1]) workspaces[1].origin = { kind: 'template', template: 'blank' }
    const actions: unknown[] = []
    const made: unknown[] = []
    const controller = {
      store: { state: { workspace: { workspaces, activeWorkspaceId: active } } },
      activeWorkspace: () => workspaces.find((item) => item.id === active),
      panelAction: (...action: unknown[]) => void actions.push(action),
      createWorkspaceFromTemplate: (_id: string, template: string, symbol?: string) => {
        made.push([template, symbol])
        return `new-${template}`
      },
    } as unknown as ConsoleController
    return { go: applySetup(controller, new Set(markets), firstRun), actions, made }
  }

  it('老用户重走：人在交易台或别的工作区里，图上的品种都不动', () => {
    expect(run('desk', ['crypto'], false)).toEqual({ go: 'desk', actions: [], made: [] })
    expect(run('other', ['crypto'], false)).toEqual({ go: 'desk', actions: [], made: [] })
    expect(run('other', ['crypto'], true).actions).toEqual([])
  })

  it('第一次打开：交易台的图停在选的市场上，外汇加 A 股时也一样', () => {
    const { go, actions, made } = run('desk', ['forex', 'cn'], true)
    expect(go).toBe('desk')
    expect(actions).toEqual([['desk-chart', { type: 'symbol', symbol: MARKET_SYMBOL.forex }]])
    expect(made).toEqual([['cn-overview', undefined]])
  })

  it('没有交易台就带着品种新开', () => {
    expect(run('x', ['crypto'], false, []).made).toEqual([['trading-desk', MARKET_SYMBOL.crypto]])
  })
})
