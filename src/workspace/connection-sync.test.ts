// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { newConnection, type Connection } from '../connections/connection'
import type { ConnectionRegistry } from '../connections/connection-registry'
import type { LocalServiceState } from '../connections/local-service'
import type { StoragePort } from './model'
import { followConnections } from './connection-sync'
import { createConsoleController } from './store'

// 连接列表跟本机服务对上（#1688）：服务连上读一份，改动按先后发给服务，服务回的整份换掉界面里的；没连服务时列表空、动作不收。

const memory = (): StoragePort => {
  const map = new Map<string, string>()
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value) }
}
const endpoint = { url: 'http://127.0.0.1:1', token: 't' }
const okx = (): Connection => ({ ...newConnection({ id: 'c1', provider: 'okx', env: 'demo' }), on: true })

function rig(initial: Connection[]) {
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
  let state: LocalServiceState = { status: 'absent' }
  const listeners = new Set<() => void>()
  const monitor = {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const controller = createConsoleController(memory())
  const stop = followConnections(controller, { monitor, endpoint: () => endpoint, registry: () => registry })
  const setService = (next: LocalServiceState) => {
    state = next
    for (const listener of listeners) listener()
  }
  const connect = () => setService({ status: 'connected', version: '1', latencyMs: 1 })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
  return { controller, calls, setService, connect, settle, stop, server: () => server }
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
})
