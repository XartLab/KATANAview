// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vite-plus/test'
import { newConnection, type Connection } from '../connect/connection'
import type { ConnectionAction } from '../connect/connection-actions'
import {
  connectDetected,
  detectedStore,
  dismissSuggestion,
  parseDetected,
  requestDetected,
  resetDetected,
  suggestionFor,
  type Detected,
} from './detected'

// 就地建议（决策记录 0062 第 3 条）：探到的 + 连接现状 → 那一格里的一行；点一下走表单同一条保存路径。

const QMT: Detected = { provider: 'qmt', summary: '880001', fields: { command: '/usr/bin/qmtcli' } }
const ENGINE: Detected = { provider: 'engine', summary: '/code/k-atana', fields: { folder: '/code/k-atana' } }
const none = new Set<string>()
const conn = (provider: string, on: boolean): Connection => ({
  ...newConnection({ id: `c-${provider}`, provider }),
  on,
})
const endpoint = { url: 'http://127.0.0.1:9', token: 't' }

beforeEach(() => resetDetected())

describe('suggestionFor', () => {
  it('探到了、没配：发现 … · 连接，带上探到的字段', () => {
    expect(suggestionFor('qmt', { detected: [QMT, ENGINE], connections: [], dismissed: none })).toEqual({
      kind: 'detected',
      ...QMT,
    })
  })

  it('没探到：不出，怎么配交给用户', () => {
    expect(suggestionFor('engine', { detected: [QMT], connections: [], dismissed: none })).toBeNull()
  })

  it('探测还没回来：不出', () => {
    expect(suggestionFor('qmt', { detected: null, connections: [], dismissed: none })).toBeNull()
  })

  it('这个提供方有连着的：不出；配过、断开的：一下连上', () => {
    expect(suggestionFor('qmt', { detected: [QMT], connections: [conn('qmt', true)], dismissed: none })).toBeNull()
    expect(suggestionFor('qmt', { detected: [QMT], connections: [conn('qmt', false)], dismissed: none })).toEqual({
      kind: 'reconnect',
      provider: 'qmt',
      id: 'c-qmt',
    })
    expect(suggestionFor('qmt', { detected: [QMT], connections: [conn('okx', true)], dismissed: none })?.kind).toBe(
      'detected',
    )
  })

  it('忽略过的：这次打开页面期间不再出', () => {
    expect(suggestionFor('qmt', { detected: [QMT], connections: [], dismissed: new Set(['qmt']) })).toBeNull()
  })
})

describe('parseDetected', () => {
  it('形状不对的项丢掉，字段只留字符串', () => {
    expect(
      parseDetected({
        detected: [QMT, { provider: 'x' }, { provider: 'engine', summary: '/k', fields: { folder: '/k', n: 1 } }],
      }),
    ).toEqual([QMT, { provider: 'engine', summary: '/k', fields: { folder: '/k' } }])
    expect(parseDetected(null)).toEqual([])
  })
})

describe('requestDetected', () => {
  it('问服务一次；30 秒内不再问；忽略记在同一个仓里', async () => {
    const asked: string[] = []
    const fetchImpl = (async (url: string) => {
      asked.push(url)
      return new Response(JSON.stringify({ detected: [QMT] }))
    }) as unknown as typeof fetch
    await requestDetected(endpoint, fetchImpl, 0)
    await requestDetected(endpoint, fetchImpl, 29_999)
    expect(asked).toEqual(['http://127.0.0.1:9/connection-list/detected'])
    expect(detectedStore.get().detected).toEqual([QMT])
    dismissSuggestion('qmt')
    expect(detectedStore.get().dismissed.has('qmt')).toBe(true)
    await requestDetected(endpoint, fetchImpl, 30_000)
    expect(asked).toHaveLength(2)
  })

  it('没有本机服务、服务回错或连不上：当作没探到（给去表单的那一行）', async () => {
    await requestDetected(null)
    expect(detectedStore.get().detected).toEqual([])
    const late = (async () => new Response(JSON.stringify({ detected: [QMT] }))) as unknown as typeof fetch
    await requestDetected(endpoint, late, 1)
    expect(detectedStore.get().detected).toEqual([QMT])
    resetDetected()
    await requestDetected(endpoint, (async () => new Response('', { status: 404 })) as unknown as typeof fetch, 0)
    expect(detectedStore.get().detected).toEqual([])
  })
})

describe('connectDetected', () => {
  it('QMT 不能一键连：账户是模拟还是实盘查不到，什么也不存不加', async () => {
    let asked = 0
    const fetchImpl = (async () => {
      asked += 1
      return new Response('{}')
    }) as unknown as typeof fetch
    const actions: ConnectionAction[] = []
    const done = await connectDetected(endpoint, QMT, (action) => (actions.push(action), { ok: true }), fetchImpl)
    expect(done.ok).toBe(false)
    expect([asked, actions]).toEqual([0, []])
  })

  it('同表单：先 PUT /connections/<id> 交探到的字段，过了再加进列表并连上', async () => {
    const puts: { url: string; body: unknown }[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      puts.push({ url, body: JSON.parse(init.body as string) })
      return new Response(JSON.stringify({ connection: {}, warnings: [] }))
    }) as unknown as typeof fetch
    const actions: ConnectionAction[] = []
    const done = await connectDetected(endpoint, ENGINE, (action) => (actions.push(action), { ok: true }), fetchImpl)
    expect(done.ok).toBe(true)
    const id = done.ok ? done.id : ''
    expect(puts).toEqual([
      {
        url: `http://127.0.0.1:9/connections/${id}`,
        body: { provider: 'engine', env: 'live', folder: '/code/k-atana' },
      },
    ])
    expect(actions.map((action) => action.type)).toEqual(['add', 'setOn'])
    expect(actions[0]).toMatchObject({ connection: { id, provider: 'engine', on: false } })
    expect(actions[1]).toEqual({ type: 'setOn', id, on: true })
  })

  it('服务验不过：什么也不加，把原因交回去', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: 'rejected', message: 'qmtcli 读不到账户' }), {
        status: 422,
      })) as unknown as typeof fetch
    const actions: ConnectionAction[] = []
    const done = await connectDetected(endpoint, ENGINE, (action) => (actions.push(action), { ok: true }), fetchImpl)
    expect(done).toEqual({ ok: false, message: 'qmtcli 读不到账户' })
    expect(actions).toEqual([])
  })
})
