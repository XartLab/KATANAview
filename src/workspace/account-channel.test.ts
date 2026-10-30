// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from './model'
import { createConsoleController } from './store'
import type { Connection } from '../connections/connection'
import type { ServerConnection } from '../connections/connection-vault'
import type { ConnectionVault } from '../connections/connection-vault'
import { followAccountChannel, planAccountChannel } from './account-channel'

const conn = (id: string, patch: Partial<Connection> = {}): Connection => ({
  id,
  name: id,
  provider: 'okx',
  env: 'demo',
  autoConnect: true,
  fields: {},
  on: false,
  manual: false,
  ...patch,
})
const row = (id: string, patch: Partial<ServerConnection> = {}): ServerConnection => ({
  id,
  stored: 'ok',
  active: false,
  connected: false,
  link: 'idle',
  warnings: [],
  ...patch,
})

describe('planAccountChannel：偏好与服务对一遍', () => {
  it('偏好连着、服务没有：补连，按列表顺序；偏好断开、服务还连着：先断开', () => {
    const plan = planAccountChannel(
      [conn('a', { on: true }), conn('b', { on: true }), conn('c', { on: false })],
      [row('a'), row('b'), row('c', { connected: true })],
    )
    expect(plan).toEqual([
      { id: 'c', op: 'disconnect' },
      { id: 'a', op: 'connect' },
      { id: 'b', op: 'connect' },
    ])
  })

  it('已经一致的、服务里没存过的、读不出来的、实盘的、免密钥的都不动', () => {
    const plan = planAccountChannel(
      [
        conn('a', { on: true }),
        conn('missing', { on: true }),
        conn('bad', { on: true }),
        conn('live', { on: true, env: 'live' }),
        conn('pub', { on: true, provider: 'binance' }),
      ],
      [row('a', { connected: true }), row('bad', { stored: 'unreadable' }), row('live')],
    )
    expect(plan).toEqual([])
  })
})

describe('followAccountChannel：偏好里 on 一变就告诉服务，先后顺序就是用户点的先后', () => {
  const setup = (
    status: 'connected' | 'disconnected' = 'connected',
    rows: ServerConnection[] = [],
    prepare: (controller: ReturnType<typeof createConsoleController>) => void = () => {},
  ) => {
    const map = new Map<string, string>()
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
    }
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const controller = createConsoleController(storage)
    const calls: string[] = []
    const vault = {
      list: async () => ({ ok: true as const, vault: { state: 'ready' as const }, rows }),
      connect: async ({ id }: { id: string }) => (calls.push(`connect ${id}`), { ok: true as const }),
      disconnect: async ({ id }: { id: string }) => (calls.push(`disconnect ${id}`), { ok: true as const }),
    } as unknown as ConnectionVault
    const listeners = new Set<() => void>()
    const monitor = {
      get: () => ({ status }) as ReturnType<typeof import('../connections/local-service').localService.get>,
      subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
    }
    prepare(controller)
    const stop = followAccountChannel(controller, {
      monitor,
      endpoint: () => (status === 'connected' ? { url: 'http://x', token: 't' } : null),
      vault: () => vault,
    })
    const add = (id: string) => controller.connectionAction({ type: 'add', connection: conn(id) })
    return { controller, calls, stop, add }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

  it('先点谁先连谁；断开发 disconnect；加一行不发任何东西', async () => {
    const { controller, calls, stop, add } = setup()
    add('a')
    add('b')
    await settle()
    expect(calls).toEqual([])
    controller.connectionAction({ type: 'setOn', id: 'b', on: true })
    controller.connectionAction({ type: 'setOn', id: 'a', on: true })
    await settle()
    expect(calls).toEqual(['connect b', 'connect a'])
    controller.connectionAction({ type: 'setOn', id: 'b', on: false })
    await settle()
    expect(calls).toEqual(['connect b', 'connect a', 'disconnect b'])
    stop()
  })

  it('服务连上时对一遍：偏好连着、服务没有的补连（按列表顺序），偏好断开、服务还连着的断开', async () => {
    const { calls, stop } = setup('connected', [row('a'), row('b'), row('c', { connected: true })], (controller) => {
      for (const id of ['a', 'b', 'c']) controller.connectionAction({ type: 'add', connection: conn(id) })
      controller.connectionAction({ type: 'setOn', id: 'a', on: true })
      controller.connectionAction({ type: 'setOn', id: 'b', on: true })
    })
    await settle()
    expect(calls).toEqual(['disconnect c', 'connect a', 'connect b'])
    stop()
  })

  it('没有服务时什么也不发', async () => {
    const { controller, calls, stop, add } = setup('disconnected')
    add('a')
    controller.connectionAction({ type: 'setOn', id: 'a', on: true })
    await settle()
    expect(calls).toEqual([])
    stop()
  })
})
