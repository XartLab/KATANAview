// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createRiskStore, parseRiskData, RISK_KEY } from './store.ts'
import { emptyRiskData, HISTORY_MAX, type HistoryEntry, type RiskData } from './types.ts'

// 存储（决策记录 0021）：读坏了不悄悄当作没有限额；存储用不了只在本次会话里有；历史有上限。

const memoryStorage = () => {
  const map = new Map<string, string>()
  return {
    map,
    storage: { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) },
  }
}
const sample = (): RiskData => ({
  limits: [{ kind: 'dailyLoss', accountId: 'a', value: '50', action: 'lock', lossThreshold: null }],
  pending: [
    {
      id: 'p',
      key: 'dailyLoss@a',
      accountId: 'a',
      kind: 'dailyLoss',
      proposed: { kind: 'dailyLoss', accountId: 'a', value: '90', action: 'lock', lossThreshold: null },
      createdAt: 1,
      confirmableAt: 2,
      expiresAt: 3,
    },
  ],
  locks: { a: { mode: 'lock', key: 'dailyLoss@a', kind: 'dailyLoss', since: 5, day: '2026-10-01', reason: 'r' } },
  notified: { 'dailyLoss@a': '2026-10-01' },
  history: [],
})

describe('createRiskStore', () => {
  it('写了再读得回来，格式带版本', () => {
    const { map, storage } = memoryStorage()
    const store = createRiskStore(storage)
    store.update(() => ({ data: sample(), result: null }))
    expect(JSON.parse(map.get(RISK_KEY)!).format).toBe(1)
    expect(createRiskStore(storage).read()).toEqual({ data: sample(), status: 'ok' })
  })

  it('没存过：空数据，状态 ok', () => {
    expect(createRiskStore(memoryStorage().storage).read()).toEqual({ data: emptyRiskData(), status: 'ok' })
  })

  it('读不出来（不是 JSON、版本不对、限额缺字段）：状态 unreadable，数据是空的但不许写，重置后恢复', () => {
    for (const bad of [
      '{坏',
      '{"format":99}',
      JSON.stringify({ format: 1, limits: [{ kind: 'dailyLoss' }], pending: [], locks: {}, notified: {}, history: [] }),
    ]) {
      const { map, storage } = memoryStorage()
      map.set(RISK_KEY, bad)
      const store = createRiskStore(storage)
      expect(store.read().status).toBe('unreadable')
      expect(store.update(() => ({ data: sample(), result: 'wrote' }))).toBeNull()
      expect(map.get(RISK_KEY)).toBe(bad)
      store.reset()
      expect(store.read()).toEqual({ data: emptyRiskData(), status: 'ok' })
    }
  })

  it('存储用不了（读写都抛）：只在本次会话里有', () => {
    const store = createRiskStore({
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    })
    store.update(() => ({ data: sample(), result: null }))
    expect(store.read().data.limits).toHaveLength(1)
  })

  it('历史只留最近的 HISTORY_MAX 条', () => {
    const { storage } = memoryStorage()
    const store = createRiskStore(storage)
    const history: HistoryEntry[] = Array.from({ length: HISTORY_MAX + 20 }, (_, i) => ({
      id: `h${i}`,
      time: i,
      accountId: 'a',
      kind: 'dailyLoss',
      limit: '1',
      current: '2',
      action: 'lock',
      releasedAt: null,
    }))
    store.update(() => ({ data: { ...emptyRiskData(), history }, result: null }))
    const read = store.read().data.history
    expect(read).toHaveLength(HISTORY_MAX)
    expect(read[0].id).toBe('h20')
  })
})

describe('parseRiskData', () => {
  it('合法的整份读得进来；动作不在这种限额的范围内的读不进来', () => {
    expect(parseRiskData(JSON.stringify({ format: 1, ...sample() }))).toEqual(sample())
    const bad = sample()
    bad.limits[0] = { kind: 'maxTrades', accountId: 'a', value: '3', action: 'lock', lossThreshold: null }
    expect(parseRiskData(JSON.stringify({ format: 1, ...bad }))).toBeNull()
  })
})
