// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createAlertStore } from './store.ts'

// 告警存档的渠道与 A 股监控规则（#2169）：邮件的密码与 Webhook 的地址只进保险箱，alerts.json 里没有；规则增删改与自选分组同步。

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const KEY = '12345678-1234-1234-1234-1234567890ab'
const email = {
  host: 'smtp.example.com',
  port: 465,
  security: 'ssl' as const,
  username: 'robot@example.com',
  from: '',
  to: ['me@example.com'],
}

function rig(file = true, log?: (message: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'katana-store-'))
  dirs.push(dir)
  const vault = createMemoryVault()
  let now = 1000
  let n = 0
  const make = () =>
    createAlertStore({
      ...(file ? { file: join(dir, 'alerts.json') } : {}),
      vault,
      now: () => now,
      newId: () => `0${++n}abcdef12`,
      ...(log ? { log } : {}),
    })
  return { store: make(), reopen: make, vault, path: join(dir, 'alerts.json'), tick: (ms: number) => (now += ms) }
}
const added = <T extends object>(value: T | { error: string }): T => {
  if ('error' in value) throw new Error(String(value.error))
  return value
}

describe('渠道', () => {
  it('邮件：密码只在保险箱里，文件与界面看到的没有密码；解出来的渠道带密码给路由用', () => {
    const { store, vault, path } = rig()
    const view = added(store.addDestination({ name: '邮箱', preset: 'email', email, password: 'SECRET-PASSWORD' }))
    expect(view).toMatchObject({ preset: 'email', host: 'smtp.example.com', enabled: true })
    expect(JSON.stringify(store.destinations())).not.toContain('SECRET-PASSWORD')
    expect(readFileSync(path, 'utf8')).not.toContain('SECRET-PASSWORD')
    expect(readFileSync(path, 'utf8')).toContain('smtp.example.com')
    expect(vault.read(`alert-dest-${view.id}`)).toEqual({ ok: true, value: { password: 'SECRET-PASSWORD' } })
    expect(store.resolved()).toEqual([
      { id: view.id, name: '邮箱', enabled: true, preset: 'email', config: email, password: 'SECRET-PASSWORD' },
    ])
  })

  it('邮件配置不对的不存，也不往保险箱里写', () => {
    const { store, vault } = rig()
    expect(store.addDestination({ name: '邮箱', preset: 'email', email: { ...email, to: [] }, password: 'x' })).toEqual(
      {
        error: '至少要有一个收件人',
      },
    )
    expect(store.addDestination({ name: '邮箱', preset: 'email', email, password: '' })).toEqual({
      error: 'SMTP 密码不能是空的',
    })
    expect(vault.names()).toEqual([])
    expect(store.destinations()).toEqual([])
  })

  it('企业微信：只填 key 补全成完整地址，地址进保险箱，界面只有主机名', () => {
    const { store, vault } = rig()
    const view = added(store.addDestination({ name: '群', preset: 'wecom', url: KEY }))
    expect(view.host).toBe('qyapi.weixin.qq.com')
    expect(vault.read(`alert-dest-${view.id}`)).toEqual({
      ok: true,
      value: { url: `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${KEY}` },
    })
    expect(JSON.stringify(store.destinations())).not.toContain(KEY)
    expect(store.addDestination({ name: '群', preset: 'wecom', url: 'https://example.com/hook' })).toMatchObject({
      error: expect.stringContaining('企业微信'),
    })
  })

  it('重开之后渠道还在；删除渠道一并删保险箱里的秘密', () => {
    const { store, reopen, vault } = rig()
    const view = added(store.addDestination({ name: '邮箱', preset: 'email', email, password: 'pw' }))
    const again = reopen()
    expect(again.destinations().map((item) => item.name)).toEqual(['邮箱'])
    expect(again.resolved()).toHaveLength(1)
    expect(again.removeDestination(view.id)).toBe(true)
    expect(vault.names()).toEqual([])
  })

  it('保险箱里读不出秘密的渠道不参与推送', () => {
    const { store, vault } = rig()
    const view = added(store.addDestination({ name: '邮箱', preset: 'email', email, password: 'pw' }))
    vault.remove(`alert-dest-${view.id}`)
    expect(store.resolved()).toEqual([])
    expect(store.destinations()).toHaveLength(1)
  })
})

describe('A 股监控规则', () => {
  const price = (patch: Record<string, unknown> = {}) => ({
    name: '板块内任一只涨停',
    type: 'price',
    scope: 'sector',
    board: { code: 'new_x', name: '某板块' },
    conditions: [{ field: 'limitUp', op: 'truth' }],
    ...patch,
  })

  it('新建：补默认值、记下时间；重开之后还在', () => {
    const { store, reopen } = rig()
    const rule = added<{ id: string; armedAt: number; cooldownSeconds: number } & object>(
      store.addAshareRule(price()) as never,
    )
    expect(rule).toMatchObject({ armedAt: 1000, cooldownSeconds: 3600 })
    expect(reopen().ashareRules()).toEqual([rule])
  })

  it('不合格的不存，回第一条问题的编号和中文', () => {
    const { store } = rig()
    expect(store.addAshareRule(price({ conditions: [] }))).toEqual({
      error: 'invalid',
      id: 'alerts.ashare.noConditions',
      message: '条件不能为空',
    })
    expect(store.ashareRules()).toEqual([])
  })

  it('改：盖在原规则上重新校验，从这一刻起重新看；改坏了原样不动', () => {
    const { store, tick } = rig()
    const rule = store.addAshareRule(price()) as { id: string }
    tick(5000)
    const edited = store.editAshareRule(rule.id, { enabled: false, to: ['d1'] })
    expect(edited).toMatchObject({ enabled: false, to: ['d1'], armedAt: 6000, createdAt: 1000 })
    expect(store.editAshareRule(rule.id, { conditions: [] })).toMatchObject({ error: 'invalid' })
    expect(store.ashareRules()[0]).toMatchObject({ enabled: false, armedAt: 6000 })
    expect(store.editAshareRule('nope', {})).toEqual({ error: 'not_found' })
  })

  it('删', () => {
    const { store } = rig()
    const rule = store.addAshareRule(price()) as { id: string }
    expect(store.removeAshareRule(rule.id)).toBe(true)
    expect(store.removeAshareRule(rule.id)).toBe(false)
  })

  it('条数有上限', () => {
    const { store } = rig(false)
    for (let index = 0; index < 50; index += 1) added(store.addAshareRule(price()) as never)
    expect(store.addAshareRule(price())).toEqual({ error: 'too_many' })
  })

  it('自选分组的成员同步上来：只改挂在这个分组上的规则', () => {
    const { store, reopen } = rig()
    const group = { id: 'g1', name: '核心' }
    const base = {
      name: '分组涨停',
      type: 'price',
      scope: 'watchlist_group',
      group,
      symbols: ['A.XSHG'],
      conditions: [{ field: 'limitUp', op: 'truth' }],
    }
    store.addAshareRule(base)
    store.addAshareRule({ ...base, name: '别的分组', group: { id: 'g2', name: '别的' } })
    store.addAshareRule({ ...base, name: '指定标的', scope: 'symbols' })
    expect(store.syncAshareGroup({ id: 'g1', name: '核心改名' }, ['B.XSHG', 'C.XSZE', 'B.XSHG'])).toBe(1)
    const rules = store.ashareRules()
    expect(rules[0]).toMatchObject({ symbols: ['B.XSHG', 'C.XSZE'], group: { id: 'g1', name: '核心改名' } })
    expect(rules[1]!.symbols).toEqual(['A.XSHG'])
    expect(rules[2]!.symbols).toEqual(['A.XSHG'])
    expect(reopen().ashareRules()[0]!.symbols).toEqual(['B.XSHG', 'C.XSZE'])
    expect(store.syncAshareGroup({ id: 'nobody', name: 'x' }, [])).toBe(0)
  })

  it('分组同步照 readAshareRule 重新校验：名字空了或太长被拒、不写；重启后规则还在（独立审 #2399 的复现）', () => {
    const { store, reopen } = rig()
    store.addAshareRule({
      name: '分组涨停',
      type: 'price',
      scope: 'watchlist_group',
      group: { id: 'w1', name: '自选' },
      symbols: ['A.XSHG'],
      conditions: [{ field: 'limitUp', op: 'truth' }],
    })
    const refused = store.syncAshareGroup({ id: 'w1', name: '' }, ['B.XSHG'])
    expect(refused).toMatchObject({ error: 'invalid', id: 'alerts.ashare.noGroup' })
    expect(store.syncAshareGroup({ id: 'w1', name: 'x'.repeat(101) }, ['B.XSHG'])).toMatchObject({ error: 'invalid' })
    expect(store.ashareRules()[0]).toMatchObject({ symbols: ['A.XSHG'], group: { name: '自选' } })
    expect(reopen().ashareRules()).toHaveLength(1)
    // 空成员是合法的（分组清空了，规则不判但留着）
    expect(store.syncAshareGroup({ id: 'w1', name: '自选' }, [])).toBe(1)
    expect(reopen().ashareRules()[0]!.symbols).toEqual([])
  })

  it('读存档时丢掉的规则记一句日志（规则 id 与问题编号）', () => {
    const logs: string[] = []
    const { path } = rig(true, (message) => logs.push(message))
    writeFileSync(
      path,
      JSON.stringify({
        v: 1,
        ashare: [
          { id: 'bad1', name: '', type: 'price', scope: 'all', conditions: [{ field: 'limitUp', op: 'truth' }] },
        ],
      }),
    )
    const dir = path.slice(0, path.lastIndexOf('/'))
    const store = createAlertStore({
      file: join(dir, 'alerts.json'),
      vault: createMemoryVault(),
      log: (message) => logs.push(message),
    })
    expect(store.ashareRules()).toEqual([])
    expect(logs.join('\n')).toMatch(/bad1/)
  })
})
