// SPDX-License-Identifier: AGPL-3.0-only
import { serviceLink } from '../../connections/sources/service-sources'
import { describe, expect, it, vi } from 'vite-plus/test'
import { newConnection, type Connection } from '../../connections/connect/connection'
import type { ConnectionRegistry } from '../../connections/connect/connection-registry'
import type { LocalServiceState } from '../../connections/service/local-service'
import type { StoragePort } from '../model'
import { followConnections } from './connection-sync'
import { createConsoleController } from '../store'

// 连接列表跟本机服务对上（#1688）：服务连上读一份，改动按先后发给服务，服务回的整份换掉界面里的；没连服务时列表空、动作不收。

const memory = (): StoragePort => {
  const map = new Map<string, string>()
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value) }
}
const endpoint = { url: 'http://127.0.0.1:1', token: 't' }
const okx = (): Connection => ({ ...newConnection({ id: 'c1', provider: 'okx', env: 'demo' }), on: true })

function rig(initial: Connection[], options: { throwOn?: boolean; service?: LocalServiceState } = {}) {
  let server = initial
  const calls: string[] = []
  const registry: ConnectionRegistry = {
    list: () => Promise.resolve({ ok: true, connections: server }),
    put: (connection) => {
      calls.push(`put ${connection.id}`)
      server = [...server.filter((item) => item.id !== connection.id), connection]
      return Promise.resolve({ ok: true, connections: server })
    },
    setOn: (id, on) => {
      if (options.throwOn) return Promise.reject(new Error('network down'))
      calls.push(`on ${id} ${on}`)
      server = server.map((item) => (item.id === id ? { ...item, on, manual: !on } : item))
      return Promise.resolve({ ok: true, connections: server })
    },
    remove: (id) => {
      calls.push(`remove ${id}`)
      server = server.filter((item) => item.id !== id)
      return Promise.resolve({ ok: true, connections: server })
    },
  }
  let state: LocalServiceState = options.service ?? { status: 'absent' }
  const listeners = new Set<() => void>()
  const monitor = {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const controller = createConsoleController(memory())
  const notices: string[] = []
  const stop = followConnections(controller, {
    monitor,
    endpoint: () => endpoint,
    registry: () => registry,
    notify: (text) => notices.push(text),
  })
  const setService = (next: LocalServiceState) => {
    state = next
    for (const listener of listeners) listener()
  }
  const connect = () => setService({ status: 'connected', version: '1', latencyMs: 1 })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
  return { controller, notices, calls, setService, connect, settle, stop, server: () => server }
}

describe('连接列表跟本机服务对上', () => {
  it('服务连上前：列表是空的、动作不收；连上后读到服务里的那份', async () => {
    const { controller, connect, settle, stop } = rig([okx()])
    expect(controller.store.state.prefs.connections).toEqual([])
    expect(controller.connectionAction({ type: 'remove', id: 'c1' })).toMatchObject({ ok: false })
    connect()
    await settle()
    expect(controller.store.state.prefs.connections.map((item) => [item.id, item.on])).toEqual([['c1', true]])
    stop()
  })

  it('首屏先报断连，服务回来读到空列表后清掉旧错误，让出快捷连接', async () => {
    const { controller, connect, settle, stop } = rig([], {
      service: { status: 'disconnected', message: 'offline', wasConnected: false },
    })
    const opening = () => [...(controller.store.state.openingSymbols?.values() ?? [])]
    expect(opening()).toContainEqual({ error: 'offline' })
    connect()
    await settle()
    expect(opening()).toEqual([])
    stop()
  })

  it.each([
    ['有连接', [okx()]],
    ['连接列表是空的', []],
  ])('只有行情通道断过又连上（%s）：断连提示清掉，之后新建的也不再报', async (_, rows) => {
    let changed = () => {}
    vi.spyOn(serviceLink, 'subscribe').mockImplementation((listener) => {
      changed = listener
      return () => {}
    })
    const link = vi.spyOn(serviceLink, 'state')
    const { controller, connect, settle, stop } = rig(rows)
    connect()
    await settle()
    link.mockReturnValue({ status: 'down', message: 'link down' } as never)
    changed()
    controller.createWorkspaceFromTemplate('four', 'crypto-4-charts')
    const opening = () => [...(controller.store.state.openingSymbols?.values() ?? [])]
    expect(opening()).toContainEqual({ error: 'link down' })
    link.mockReturnValue({ status: 'up' } as never)
    changed()
    expect(opening()).not.toContainEqual({ error: 'link down' })
    controller.createWorkspaceFromTemplate('later', 'crypto-4-charts')
    expect(opening()).not.toContainEqual({ error: 'link down' })
    stop()
    vi.restoreAllMocks()
  })

  it('动作按点的先后发给服务，最后用服务的回答换掉界面里的；断了服务列表清空', async () => {
    const { controller, calls, connect, settle, setService, server, stop } = rig([])
    connect()
    await settle()
    const added = newConnection({ id: 'c2', provider: 'okx', env: 'demo' })
    expect(controller.connectionAction({ type: 'add', connection: added }).ok).toBe(true)
    expect(controller.connectionAction({ type: 'setOn', id: 'c2', on: true }).ok).toBe(true)
    // 界面里立刻看得到
    expect(controller.store.state.prefs.connections[0]).toMatchObject({ id: 'c2', on: true })
    await settle()
    expect(calls).toEqual(['put c2', 'on c2 true'])
    expect(server()[0]).toMatchObject({ id: 'c2', on: true, manual: false })
    controller.connectionAction({ type: 'remove', id: 'c2' })
    await settle()
    expect(calls.at(-1)).toBe('remove c2')
    expect(controller.store.state.prefs.connections).toEqual([])
    setService({ status: 'absent' })
    expect(controller.connectionAction({ type: 'add', connection: added })).toMatchObject({ ok: false })
    stop()
  })

  it('请求抛异常也以服务为准：界面里先改的那份回到服务的列表，并给一句提示', async () => {
    const { controller, connect, settle, notices, stop } = rig([okx()], { throwOn: true })
    connect()
    await settle()
    controller.connectionAction({ type: 'setOn', id: 'c1', on: false })
    expect(controller.store.state.prefs.connections[0]?.on).toBe(false)
    await settle()
    expect(controller.store.state.prefs.connections[0]).toMatchObject({ id: 'c1', on: true })
    expect(notices).toEqual(['连接没改成：network down，已恢复成本机服务里的样子'])
    stop()
  })

  it('本机服务暂时断开（disconnected）保留上次的连接列表以便图表不清空，恢复后自动重拉同步（#3881）', async () => {
    const { controller, connect, settle, setService, stop } = rig([okx()])
    connect()
    await settle()
    expect(controller.store.state.prefs.connections.map((item) => item.id)).toEqual(['c1'])
    setService({ status: 'disconnected', message: '本机服务已退出', wasConnected: true })
    expect(controller.store.state.prefs.connections.map((item) => item.id)).toEqual(['c1'])
    expect(controller.connectionAction({ type: 'setOn', id: 'c1', on: false })).toMatchObject({ ok: false })
    connect()
    await settle()
    expect(controller.store.state.prefs.connections.map((item) => item.id)).toEqual(['c1'])
    expect(controller.connectionAction({ type: 'setOn', id: 'c1', on: false })).toMatchObject({ ok: true })
    stop()
  })
})
