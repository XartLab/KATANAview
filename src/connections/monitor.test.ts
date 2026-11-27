// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createMonitorClient, parseMonitor } from './monitor'

const endpoint = async () => ({ url: 'http://127.0.0.1:1', token: 't' })
const view = {
  at: 1,
  engine: null,
  components: [],
  instances: [],
  events: [],
  alerts: { prices: { alerts: [], log: [] }, rules: [], silences: [], destinations: [], deliveries: [], escalated: [] },
}
const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status })

describe('监控的接口读写', () => {
  it('形状对才收，缺一个顶层数组就当读不到', () => {
    expect(parseMonitor(view)).not.toBeNull()
    expect(parseMonitor({ ...view, events: undefined })).toBeNull()
    expect(parseMonitor({ ...view, alerts: { ...view.alerts, rules: 1 } })).toBeNull()
    expect(parseMonitor(null)).toBeNull()
  })

  it('延迟读数六个数都要在：少了 max 或 lateShare（旧版服务）整份当读不到（#2415）', () => {
    const latency = { p50: 5, p95: 9, p99: 12, max: 1500, lateShare: 0.2, count: 10 }
    const component = (over: Record<string, unknown>) => ({
      id: 'source:okx',
      kind: 'connection',
      name: 'OKX',
      state: 'up',
      latency: { ...latency, ...over },
    })
    const withComponent = (item: unknown) => ({ ...view, components: [item] })
    expect(parseMonitor(withComponent(component({})))).not.toBeNull()
    expect(parseMonitor(withComponent({ ...component({}), latency: null }))).not.toBeNull()
    expect(parseMonitor(withComponent(component({ max: undefined })))).toBeNull()
    expect(parseMonitor(withComponent(component({ lateShare: undefined })))).toBeNull()
    expect(parseMonitor(withComponent(component({ lateShare: 20 })))).toBeNull()
    expect(parseMonitor(withComponent(component({ p99: 'x' })))).toBeNull()
    // 实例挂的健康记录也是同一种读数。
    const instance = (health: unknown) => ({ ...view, instances: [{ id: 'a', health }] })
    expect(parseMonitor(instance(component({})))).not.toBeNull()
    expect(parseMonitor(instance(null))).not.toBeNull()
    expect(parseMonitor(instance(component({ max: undefined })))).toBeNull()
  })

  it('读：服务没连上（拿不到地址）、返回不是这一版，都是 null', async () => {
    expect(await createMonitorClient(async () => null).view()).toBeNull()
    expect(await createMonitorClient(endpoint, reply(404, { error: 'not_found' })).view()).toBeNull()
    expect(await createMonitorClient(endpoint, reply(200, view)).view()).toMatchObject({ at: 1 })
  })

  it('交班页的读：404（服务没有监控）是 absent，其余读不到仍是 null，读到了是内容', async () => {
    expect(await createMonitorClient(endpoint, reply(404, { error: 'not_found' })).viewOrAbsent()).toBe('absent')
    expect(await createMonitorClient(async () => null).viewOrAbsent()).toBeNull()
    expect(await createMonitorClient(endpoint, reply(500, { error: 'boom' })).viewOrAbsent()).toBeNull()
    expect(await createMonitorClient(endpoint, reply(200, { nope: 1 })).viewOrAbsent()).toBeNull()
    expect(await createMonitorClient(endpoint, reply(200, view)).viewOrAbsent()).toMatchObject({ at: 1 })
  })

  it('写：成功带回内容，失败带回服务给的原因，没连上写 offline', async () => {
    expect(
      await createMonitorClient(endpoint, reply(200, { id: 'x' })).addRule({
        name: 'r',
        target: 'engine',
        metric: 'errors',
        threshold: 1,
        tier: 'action',
      }),
    ).toEqual({
      ok: true,
      value: { id: 'x' },
    })
    expect(
      await createMonitorClient(endpoint, reply(503, { error: 'vault_unavailable' })).addDestination({
        name: 'a',
        url: 'https://x',
        preset: 'json',
      }),
    ).toEqual({
      ok: false,
      error: 'vault_unavailable',
    })
    expect(await createMonitorClient(async () => null).removeRule('x')).toEqual({ ok: false, error: 'offline' })
  })
})
