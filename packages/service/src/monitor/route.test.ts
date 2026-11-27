// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createAlertStore } from '../alerts/store.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { mainOnly } from './route.ts'
import type { MonitorService } from './service.ts'

// 渠道的 HTTP 入口（#2169）：企业微信只填 key、邮件（服务器、端口、连接方式、登录名、发件人、收件人加密码）经 POST /monitor/destinations 建出来；
// 回里没有地址与密码；形状不对回 400，不抛异常。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const running: Service[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

async function start() {
  const store = createAlertStore({ vault: createMemoryVault() })
  const service = {
    destinations: {
      addDestination: (input: never) => store.addDestination(input),
      removeDestination: (id: string) => store.removeDestination(id),
      setEnabled: (id: string, enabled: boolean) => store.setEnabled(id, enabled),
    },
    ashare: {
      add: (input: unknown) => store.addAshareRule(input),
      syncGroup: (group: { id: string; name: string }, symbols: string[]) => store.syncAshareGroup(group, symbols),
    },
    view: () => ({ destinations: store.destinations() }),
  } as unknown as MonitorService
  const server = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: 't', monitor: mainOnly(service) })
  running.push(server)
  const port = await server.listen()
  const post = async (body: unknown) => {
    const reply = await send({
      port,
      path: '/monitor/destinations',
      method: 'POST',
      headers: { ...goodHeaders(port, ORIGIN, TOKEN), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: reply.status, json: JSON.parse(reply.body) as Record<string, any> }
  }
  const postTo = async (path: string, body: unknown) => {
    const reply = await send({
      port,
      path,
      method: 'POST',
      headers: { ...goodHeaders(port, ORIGIN, TOKEN), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: reply.status, json: JSON.parse(reply.body) as Record<string, any> }
  }
  return { post, postTo, store }
}

const email = {
  host: 'smtp.example.com',
  port: 465,
  security: 'ssl',
  username: 'me@example.com',
  from: '',
  to: ['you@example.com'],
}

describe('POST /monitor/destinations', () => {
  it('邮件：建出来，回里没有密码，存储里有这个渠道', async () => {
    const { post, store } = await start()
    const made = await post({ name: '邮箱', preset: 'email', email, password: 's3cret-pass' })
    expect(made.status).toBe(200)
    expect(JSON.stringify(made.json)).not.toContain('s3cret-pass')
    expect(made.json).toMatchObject({ name: '邮箱', preset: 'email', host: 'smtp.example.com' })
    expect(store.destinations()).toHaveLength(1)
  })

  it('邮件：缺字段或形状不对回 400，不抛', async () => {
    const { post, store } = await start()
    expect((await post({ name: '邮箱', preset: 'email', password: 'x' })).status).toBe(400)
    expect((await post({ name: '邮箱', preset: 'email', email, password: 1 })).status).toBe(400)
    expect(
      (await post({ name: '邮箱', preset: 'email', email: { ...email, to: 'you@example.com' }, password: 'x' })).status,
    ).toBe(400)
    expect(
      (await post({ name: '邮箱', preset: 'email', email: { ...email, port: '465' }, password: 'x' })).status,
    ).toBe(400)
    expect(store.destinations()).toEqual([])
  })

  it('邮件：值不合规回 400 与中文原因', async () => {
    const { post } = await start()
    const bad = await post({ name: '邮箱', preset: 'email', email: { ...email, to: [] }, password: 'x' })
    expect(bad.status).toBe(400)
    expect(bad.json.error).toBe('至少要有一个收件人')
  })

  it('企业微信：只填 key 补全成完整地址', async () => {
    const { post, store } = await start()
    const made = await post({ name: '企微', preset: 'wecom', url: '693a91f6-7xxx-4bc4-97a0-0ec2sifa5aaa' })
    expect(made.status).toBe(200)
    expect(made.json.host).toBe('qyapi.weixin.qq.com')
    expect(store.destinations()).toHaveLength(1)
  })

  it('Webhook 没有地址回 400', async () => {
    const { post } = await start()
    expect((await post({ name: '飞书', preset: 'feishu' })).status).toBe(400)
  })
})

describe('POST /monitor/ashare-groups/<id>', () => {
  it('分组名空了回 400 与问题编号，不写；正常同步回受影响的规则数', async () => {
    const { postTo, store } = await start()
    store.addAshareRule({
      name: '分组涨停',
      type: 'price',
      scope: 'watchlist_group',
      group: { id: 'w1', name: '自选' },
      conditions: [{ field: 'limitUp', op: 'truth' }],
    })
    const refused = await postTo('/monitor/ashare-groups/w1', { name: '', symbols: ['600000.XSHG'] })
    expect(refused.status).toBe(400)
    expect(refused.json.id).toBe('alerts.ashare.noGroup')
    expect(store.ashareRules()[0]!.symbols).toEqual([])
    const ok = await postTo('/monitor/ashare-groups/w1', { name: '自选', symbols: ['600000.XSHG'] })
    expect(ok.json).toEqual({ updated: 1 })
  })
})
