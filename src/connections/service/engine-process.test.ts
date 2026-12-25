// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  parseEngineProcessRow,
  requestEngineProcess,
  resetEngineProcess,
  engineProcessStore,
} from './engine-process.ts'
import type { ServiceEndpoint } from './local-service'

const ENDPOINT: ServiceEndpoint = { url: 'http://127.0.0.1:1', token: 't' } as ServiceEndpoint

const jsonReply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const fetchOnce = (body: unknown) => {
  let calls = 0
  const impl: typeof fetch = () => {
    calls += 1
    return Promise.resolve(jsonReply(body))
  }
  return { impl, calls: () => calls }
}

const ROW = {
  id: 'e1',
  provider: 'engine',
  env: 'live',
  stored: 'ok',
  active: true,
  connected: true,
  link: 'failed',
  reason: '找不到 uta 且自动获取失败: …',
  warnings: [],
}

describe('引擎看护层的现状（#3198 判据 5）', () => {
  afterEach(() => resetEngineProcess())

  it('挑 provider=engine 的行，带 link 与 reason；别的提供方与形状不对的丢掉', () => {
    expect(parseEngineProcessRow({ connections: [ROW, { id: 'x', provider: 'okx', link: 'running' }] })).toEqual({
      link: 'failed',
      reason: '找不到 uta 且自动获取失败: …',
    })
    expect(parseEngineProcessRow({ connections: [{ ...ROW, reason: '' }] })).toEqual({ link: 'failed' })
    expect(parseEngineProcessRow({ connections: [] })).toBeNull()
    expect(parseEngineProcessRow(null)).toBeNull()
    expect(parseEngineProcessRow({ connections: [{ ...ROW, link: 3 }] })).toBeNull()
  })

  it('30 秒内只问一次；回答进 store；没连上服务时行是 null', async () => {
    const fake = fetchOnce({ connections: [ROW] })
    await requestEngineProcess(ENDPOINT, fake.impl, 1000)
    expect(engineProcessStore.get()).toEqual({ row: { link: 'failed', reason: '找不到 uta 且自动获取失败: …' } })
    await requestEngineProcess(ENDPOINT, fake.impl, 2000)
    expect(fake.calls()).toBe(1)
    await requestEngineProcess(ENDPOINT, fake.impl, 1000 + 30_000)
    expect(fake.calls()).toBe(2)
  })

  it('服务没回 200 或网络断：行是 null，不抛', async () => {
    const bad: typeof fetch = () => Promise.resolve(new Response('nope', { status: 500 }))
    await requestEngineProcess(ENDPOINT, bad)
    expect(engineProcessStore.get()).toEqual({ row: null })
    const broken: typeof fetch = () => Promise.reject(new Error('down'))
    await requestEngineProcess(ENDPOINT, broken)
    expect(engineProcessStore.get()).toEqual({ row: null })
    await requestEngineProcess(null, fetchOnce({ connections: [ROW] }).impl)
    expect(engineProcessStore.get()).toEqual({ row: null })
  })
})
