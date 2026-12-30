// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import {
  accountRefOf,
  buildAccountNames,
  buildAccountOwners,
  connectionAccountName,
  connectionChoices,
  setAccountNames,
} from './account-names'
import type { Connection } from './connection'

// 交易所账户显示连接名（#1670）：连接的 uid 与账户 ref（提供方:uid:环境）对上就用连接的名字。
const okx = (id: string, name: string, env: Connection['env'] = 'demo'): Connection =>
  ({ id, name, provider: 'okx', env }) as Connection

describe('buildAccountNames', () => {
  it('服务报了 uid 的连接按 ref 取名；没报 uid 的不在里面', () => {
    const names = buildAccountNames(
      [okx('c1', 'OKX Paper'), okx('c2', '另一个')],
      [{ id: 'c1', uid: '7700' }, { id: 'c2' }],
    )
    expect([...names]).toEqual([[accountRefOf('okx', '7700', 'demo'), 'OKX Paper']])
  })

  it('几个账户同名：各自带上 uid，下单面板里分得清；名字不撞的不带', () => {
    const names = buildAccountNames(
      [okx('c1', 'OKX 模拟'), okx('c2', 'OKX 模拟'), okx('c3', '网格')],
      [
        { id: 'c1', uid: '7700' },
        { id: 'c2', uid: '8800' },
        { id: 'c3', uid: '9900' },
      ],
    )
    expect([...names.values()]).toEqual(['OKX 模拟 7700', 'OKX 模拟 8800', '网格'])
  })

  it('同一个 uid 的实盘和模拟起了同一个名字：再写环境，不会看错是不是真钱', () => {
    const names = buildAccountNames(
      [okx('c1', '网格'), okx('c2', '网格', 'live')],
      [
        { id: 'c1', uid: '7700' },
        { id: 'c2', uid: '7700' },
      ],
    )
    expect([...names.values()]).toEqual(['网格 7700 模拟', '网格 7700 实盘'])
  })

  it('环境不同 ref 不同；同一个账户两个连接，靠前的说了算', () => {
    const names = buildAccountNames(
      [okx('c1', '第一个'), okx('c2', '第二个'), okx('c3', '实盘', 'live')],
      [
        { id: 'c1', uid: '7700' },
        { id: 'c2', uid: '7700' },
        { id: 'c3', uid: '7700' },
      ],
    )
    expect(names.get('okx:7700:demo')).toBe('第一个')
    expect(names.get('okx:7700:live')).toBe('实盘')
  })

  it('自动起的默认名按当前语言翻（不用创建时写死的那句）', () => {
    const connection = { ...okx('c1', 'OKX 模拟盘'), autoName: true as const }
    expect(buildAccountNames([connection], [{ id: 'c1', uid: '1' }]).get('okx:1:demo')).toBe('OKX 模拟')
  })
})

describe('setAccountNames', () => {
  it('放进去就查得到，换了就变，清空就没有', () => {
    setAccountNames(new Map([['okx:1:demo', 'A']]))
    expect(connectionAccountName('okx:1:demo')).toBe('A')
    setAccountNames(new Map([['okx:1:demo', 'B']]))
    expect(connectionAccountName('okx:1:demo')).toBe('B')
    setAccountNames(new Map())
    expect(connectionAccountName('okx:1:demo')).toBeUndefined()
  })
})

describe('buildAccountOwners', () => {
  it('五个账户、模拟实盘混着：账户号一一对到连接 id 和 uid；重复绑的那条不抢正在用的', () => {
    const envs = ['demo', 'live', 'demo', 'live', 'demo'] as const
    const connections = envs.map((env, index) => okx(`c${index + 1}`, `账户${index + 1}`, env))
    const rows = envs.map((_, index) => ({ id: `c${index + 1}`, uid: `100${index}`, active: true }))
    const owners = buildAccountOwners(
      [okx('c0', '重复的', 'demo'), ...connections],
      [{ id: 'c0', uid: '1000', active: false }, ...rows],
    )
    expect([...owners]).toEqual(
      envs.map((env, index) => [`okx:100${index}:${env}`, { connection: `c${index + 1}`, uid: `100${index}`, env }]),
    )
  })
})

describe('connectionChoices', () => {
  it('同名的带 uid，有实盘有模拟的再写环境；不同名、还没报 uid 的只写名字', () => {
    const rows = [
      { id: 'c1', uid: '7700' },
      { id: 'c2', uid: '8800' },
      { id: 'c3', uid: '9900' },
    ]
    const names = (list: Connection[]) => connectionChoices(list, rows).map(([, name]) => name)
    expect(names([okx('c1', 'OKX'), okx('c2', 'OKX'), okx('c3', '网格')])).toEqual(['OKX 7700', 'OKX 8800', '网格'])
    expect(names([okx('c1', 'OKX'), okx('c2', 'OKX', 'live')])).toEqual(['OKX 7700 模拟', 'OKX 8800 实盘'])
    expect(names([okx('c1', 'OKX'), okx('c4', 'OKX')])).toEqual(['OKX 7700', 'OKX'])
  })
})
