import { describe, expect, it } from 'vite-plus/test'
import {
  MAX_TARGETS,
  MAX_TARGET_ITEMS,
  applyTargetAction,
  decodeTargets,
  type AccountFacts,
  type TargetAction,
  type TargetPortfolio,
} from './targets'

const FACTS: Record<string, AccountFacts> = {
  a: { currency: 'USDT', source: 'manual' },
  b: { currency: 'USDT', source: 'live' },
  c: { currency: 'CNY', source: 'manual' },
  p: { currency: 'USDT', source: 'sim' },
  r: { currency: 'USDT', source: 'replay' },
}
let counter = 0
const env = { facts: (id: string) => FACTS[id], newId: () => `t${++counter}`, now: () => 1000 }
const apply = (targets: readonly TargetPortfolio[], action: TargetAction) => applyTargetAction(targets, action, env)
const made = (accountIds = ['a'], mode?: 'weights' | 'qty') => {
  const out = apply([], { type: 'create', name: '核心', accountIds, mode })
  return { targets: out.targets, id: (out.result as { id: string }).id }
}

describe('目标组合：建与范围', () => {
  it('建一个手填的目标：币种从账户来，来源是手动，默认权重模式', () => {
    const { targets, id } = made(['a', 'b'])
    expect(targets).toEqual([
      {
        id,
        name: '核心',
        source: { kind: 'manual' },
        mode: 'weights',
        currency: 'USDT',
        accountIds: ['a', 'b'],
        items: [],
        updatedAt: 1000,
      },
    ])
  })

  it('不同币种、实盘与模拟与回放混在一起、没选账户、账户不在台账里，都拒绝', () => {
    for (const ids of [['a', 'c'], ['a', 'p'], ['p', 'r'], ['a', 'r'], [], ['zzz']])
      expect(apply([], { type: 'create', name: 'x', accountIds: ids }).result.ok).toBe(false)
    expect(apply([], { type: 'create', name: 'x', accountIds: ['p'] }).result.ok).toBe(true)
    expect(apply([], { type: 'create', name: 'x', accountIds: ['r'] }).result.ok).toBe(true)
  })

  it('名字要 1 到 40 个字；满 20 个不能再建，但能删', () => {
    expect(apply([], { type: 'create', name: '  ', accountIds: ['a'] }).result.ok).toBe(false)
    expect(apply([], { type: 'create', name: 'x'.repeat(41), accountIds: ['a'] }).result.ok).toBe(false)
    let targets: readonly TargetPortfolio[] = []
    for (let index = 0; index < MAX_TARGETS; index++)
      targets = apply(targets, { type: 'create', name: `t${index}`, accountIds: ['a'] }).targets
    expect(targets).toHaveLength(MAX_TARGETS)
    expect(apply(targets, { type: 'create', name: 'more', accountIds: ['a'] }).result.ok).toBe(false)
    expect(apply(targets, { type: 'delete', id: targets[0].id }).targets).toHaveLength(MAX_TARGETS - 1)
  })

  it('改账户范围：币种和类别不能变；改名没变化时原样返回同一个数组', () => {
    const { targets, id } = made(['a'])
    expect(apply(targets, { type: 'setAccounts', id, accountIds: ['a', 'b'] }).targets[0].accountIds).toEqual([
      'a',
      'b',
    ])
    expect(apply(targets, { type: 'setAccounts', id, accountIds: ['c'] }).result.ok).toBe(false)
    expect(apply(targets, { type: 'setAccounts', id, accountIds: ['p'] }).targets[0].accountIds).toEqual(['p'])
    expect(apply(targets, { type: 'rename', id, name: '核心' }).targets).toBe(targets)
    expect(apply(targets, { type: 'rename', id, name: '新名' }).targets[0].name).toBe('新名')
    expect(apply(targets, { type: 'rename', id: 'nope', name: 'x' }).result.ok).toBe(false)
  })
})

describe('目标组合：目标项', () => {
  it('权重是百分数：合计不超过 100，最多两位小数，不能是负数；剩下的是目标现金', () => {
    const { targets, id } = made()
    const a = apply(targets, { type: 'setItem', id, instrument: 'X@s', value: '60' })
    const b = apply(a.targets, { type: 'setItem', id, instrument: 'Y@s', value: '40' })
    expect(b.targets[0].items.map((item) => item.value)).toEqual(['60', '40'])
    // 合计 100 之后再加就超了；但改已有的一项按「换掉它」算
    expect(apply(b.targets, { type: 'setItem', id, instrument: 'Z@s', value: '0.5' }).result.ok).toBe(false)
    expect(apply(b.targets, { type: 'setItem', id, instrument: 'X@s', value: '55.5' }).targets[0].items[0].value).toBe(
      '55.5',
    )
    expect(apply(b.targets, { type: 'setItem', id, instrument: 'X@s', value: '61' }).result.ok).toBe(false)
    expect(apply(targets, { type: 'setItem', id, instrument: 'X@s', value: '-1' }).result.ok).toBe(false)
    expect(apply(targets, { type: 'setItem', id, instrument: 'X@s', value: '10.123' }).result.ok).toBe(false)
    expect(apply(targets, { type: 'setItem', id, instrument: 'X@s', value: '101' }).result.ok).toBe(false)
    expect(apply(targets, { type: 'setItem', id, instrument: 'X@s', value: 'abc' }).result.ok).toBe(false)
  })

  it('数量模式：不限 100，数量是规范化的十进制字符串', () => {
    const { targets, id } = made(['a'], 'qty')
    const next = apply(targets, { type: 'setItem', id, instrument: 'X@s', value: '1500.50' })
    expect(next.targets[0].items[0].value).toBe('1500.5')
  })

  it('一个目标组合最多 200 个品种', () => {
    let { targets } = made(['a'], 'qty')
    const id = targets[0].id
    for (let index = 0; index < MAX_TARGET_ITEMS; index++)
      targets = apply(targets, { type: 'setItem', id, instrument: `S${index}@s`, value: '1' }).targets
    expect(apply(targets, { type: 'setItem', id, instrument: 'NEW@s', value: '1' }).result.ok).toBe(false)
    expect(apply(targets, { type: 'setItem', id, instrument: 'S0@s', value: '2' }).result.ok).toBe(true)
  })

  it('删一项、锁一项；没有的品种删是没变化，锁是失败', () => {
    const { targets, id } = made()
    const a = apply(targets, { type: 'setItem', id, instrument: 'X@s', value: '10' })
    const locked = apply(a.targets, { type: 'lockItem', id, instrument: 'X@s', locked: true })
    expect(locked.targets[0].items[0].locked).toBe(true)
    expect(apply(locked.targets, { type: 'lockItem', id, instrument: 'Q@s', locked: true }).result.ok).toBe(false)
    expect(apply(locked.targets, { type: 'removeItem', id, instrument: 'Q@s' }).targets).toBe(locked.targets)
    expect(apply(locked.targets, { type: 'removeItem', id, instrument: 'X@s' }).targets[0].items).toEqual([])
  })

  it('换模式清空目标项（权重和数量不能互转），同一个模式是没变化', () => {
    const { targets, id } = made()
    const a = apply(targets, { type: 'setItem', id, instrument: 'X@s', value: '10' })
    expect(apply(a.targets, { type: 'setMode', id, mode: 'weights' }).targets).toBe(a.targets)
    const qty = apply(a.targets, { type: 'setMode', id, mode: 'qty' })
    expect(qty.targets[0]).toMatchObject({ mode: 'qty', items: [] })
  })
})

describe('目标组合：读存档', () => {
  it('形状不对的丢掉，重复的 id、重复的品种丢掉，数值规范化', () => {
    const { targets } = made()
    const good = { ...targets[0], items: [{ instrument: 'X@s', value: '10.0', locked: true }] }
    const decoded = decodeTargets([
      good,
      { ...good, items: [] },
      { ...good, id: 'x2', mode: 'bad' },
      { ...good, id: 'x3', accountIds: [] },
      {
        ...good,
        id: 'x4',
        items: [good.items[0], { instrument: 'X@s', value: '5' }, { instrument: 'Y@s', value: 'abc' }],
      },
      null,
      7,
    ])
    expect(decoded.map((entry) => entry.id)).toEqual([good.id, 'x4'])
    expect(decoded[0].items).toEqual([{ instrument: 'X@s', value: '10', locked: true }])
    expect(decoded[1].items).toHaveLength(1)
    expect(decodeTargets('nope')).toEqual([])
  })
})
