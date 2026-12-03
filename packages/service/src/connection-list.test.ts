// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from './access.ts'
import { createConnectionList, type AccountChannel, type StoredConnection } from './connection-list.ts'

// 连接列表（#1688）：连接对象在服务里，浏览器丢了列表也不丢；占着账户通道的连接永远在列表里。

const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'katana-connlist-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const okx = { name: 'OKX 模拟盘', provider: 'okx', env: 'demo', autoConnect: true, fields: {} }
const rows = (reply: { body: unknown }) => (reply.body as { connections: StoredConnection[] }).connections

function fakeChannel(initial: { id: string; connected?: boolean }[] = []) {
  const calls: string[] = []
  const stored = new Map(initial.map((item) => [item.id, item.connected ?? false]))
  const channel = {
    connections: () => [...stored].map(([id, connected]) => ({ id, provider: 'okx', env: 'demo', connected })),
    connect: (id: string) => {
      calls.push(`connect ${id}`)
      stored.set(id, true)
      return null
    },
    disconnect: (id: string) => {
      calls.push(`disconnect ${id}`)
      if (stored.has(id)) stored.set(id, false)
      return null
    },
  } as unknown as AccountChannel
  return { channel, calls }
}

describe('连接列表', () => {
  it('全新安装自带币安公开行情，数据目录里落盘；重启后还在', () => {
    const dir = tempDir()
    const first = createConnectionList({ dataDir: dir })
    expect(rows(first.list(MAIN_PRINCIPAL)).map((item) => [item.id, item.on])).toEqual([['binance-public', true]])
    first.put(MAIN_PRINCIPAL, 'c1', okx)
    const second = createConnectionList({ dataDir: dir })
    expect(rows(second.list(MAIN_PRINCIPAL)).map((item) => item.id)).toEqual(['binance-public', 'c1'])
    expect(JSON.parse(readFileSync(join(dir, 'connections.json'), 'utf8')).connections).toHaveLength(2)
  })

  it('删光了重启不会又冒出默认的一行', () => {
    const dir = tempDir()
    const first = createConnectionList({ dataDir: dir })
    first.remove(MAIN_PRINCIPAL, 'binance-public')
    expect(rows(createConnectionList({ dataDir: dir }).list(MAIN_PRINCIPAL))).toEqual([])
  })

  it('存档里的 on 不信：按自动连接与手动断开重新算；读不懂的项丢掉', () => {
    const dir = tempDir()
    const base = { name: 'a', provider: 'binance', env: 'live', fields: { apiKey: 'x', note: 'n' } }
    writeFileSync(
      join(dir, 'connections.json'),
      JSON.stringify({
        connections: [
          { id: 'a1', ...base, autoConnect: true, on: false, manual: false },
          { id: 'a2', ...base, autoConnect: true, on: true, manual: true },
          { id: 'A bad', ...base, autoConnect: true },
          'junk',
        ],
      }),
    )
    const list = rows(createConnectionList({ dataDir: dir }).list(MAIN_PRINCIPAL))
    expect(list.map((item) => [item.id, item.on])).toEqual([
      ['a1', true],
      ['a2', false],
    ])
    expect(list[0]!.fields).toEqual({ note: 'n' })
  })

  it('新连接默认断开；连上断开记手动；OKX 模拟盘同时动账户通道', () => {
    const { channel, calls } = fakeChannel()
    const admin = createConnectionList({ channel })
    admin.put(MAIN_PRINCIPAL, 'c1', okx)
    expect(rows(admin.list(MAIN_PRINCIPAL)).find((item) => item.id === 'c1')).toMatchObject({
      on: false,
      manual: false,
    })
    admin.setOn(MAIN_PRINCIPAL, 'c1', { on: true })
    admin.setOn(MAIN_PRINCIPAL, 'c1', { on: false })
    expect(calls).toContain('connect c1')
    expect(calls.at(-1)).toBe('disconnect c1')
    expect(rows(admin.list(MAIN_PRINCIPAL)).find((item) => item.id === 'c1')).toMatchObject({ on: false, manual: true })
  })

  it('OKX 公开行情启停和重启均不触碰账户通道', () => {
    const dir = tempDir()
    const { channel, calls } = fakeChannel()
    const admin = createConnectionList({ dataDir: dir, channel })
    admin.put(MAIN_PRINCIPAL, 'public', { name: 'OKX 公开行情', provider: 'okx-public', env: 'live', autoConnect: true, fields: {} })
    admin.setOn(MAIN_PRINCIPAL, 'public', { on: true })
    const restarted = createConnectionList({ dataDir: dir, channel })
    expect(rows(restarted.list(MAIN_PRINCIPAL)).find((item) => item.id === 'public')?.on).toBe(true)
    restarted.setOn(MAIN_PRINCIPAL, 'public', { on: false })
    expect(calls).toEqual([])
  })

  it('改名不改提供方与环境；删除放掉账户通道；实盘要密钥的连不上', () => {
    const { channel, calls } = fakeChannel()
    const admin = createConnectionList({ channel })
    admin.put(MAIN_PRINCIPAL, 'c1', okx)
    admin.put(MAIN_PRINCIPAL, 'c1', { ...okx, name: '改了', provider: 'binance', env: 'live' })
    expect(rows(admin.list(MAIN_PRINCIPAL)).find((item) => item.id === 'c1')).toMatchObject({
      name: '改了',
      provider: 'okx',
      env: 'demo',
    })
    admin.setOn(MAIN_PRINCIPAL, 'c1', { on: true })
    admin.remove(MAIN_PRINCIPAL, 'c1')
    expect(calls.at(-1)).toBe('disconnect c1')
    admin.put(MAIN_PRINCIPAL, 'c2', { ...okx, env: 'live' })
    expect(admin.setOn(MAIN_PRINCIPAL, 'c2', { on: true }).status).toBe(409)
  })

  it('保险箱里有、列表里没有的 OKX 连接补一行：占着通道的连接看得见、删得掉', () => {
    const { channel, calls } = fakeChannel([{ id: 'corphan', connected: true }])
    const admin = createConnectionList({ channel })
    const list = rows(admin.list(MAIN_PRINCIPAL))
    expect(list.find((item) => item.id === 'corphan')).toMatchObject({ provider: 'okx', env: 'demo', on: true })
    admin.remove(MAIN_PRINCIPAL, 'corphan')
    expect(calls.at(-1)).toBe('disconnect corphan')
  })

  it('请求体不对 400、没有的 404；车道各有一份、不落盘', () => {
    const admin = createConnectionList()
    expect(admin.put(MAIN_PRINCIPAL, 'c1', { name: '' }).status).toBe(400)
    expect(admin.put(MAIN_PRINCIPAL, 'BAD', okx).status).toBe(400)
    expect(admin.setOn(MAIN_PRINCIPAL, 'nope', { on: true }).status).toBe(404)
    admin.put('lane-1', 'c1', okx)
    expect(rows(admin.list('lane-2')).map((item) => item.id)).toEqual(['binance-public'])
  })
})
