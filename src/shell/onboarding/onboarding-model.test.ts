// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from '../../workspace/model'
import { ONBOARDING_KEY, onboardingAtBoot, providersFor, templatesFor } from './onboarding-model'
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
