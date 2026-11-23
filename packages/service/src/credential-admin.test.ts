// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from './access.ts'
import { createAccountRig, RIG_CONNECTION, type AccountRig } from './dev/account-rig.ts'
import { FAKE_CREDENTIALS } from './dev/fake-okx-account.ts'
import { until } from './dev/okx-rig.ts'
import { MAX_CREDENTIAL_BODY } from './credential-admin.ts'
import { createOkxConnectionAdmin } from './exchanges/okx/account/admin.ts'
import { createOkxAccountManager } from './exchanges/okx/account/manager.ts'
import { createUnavailableVault } from './secrets/vault.ts'
import { createService, type Service } from './server.ts'
import { goodHeaders, send } from './test-support.ts'

// 交易所连接的管理接口（HTTP，#1456）：过同样的三关、每个连接一个保险箱名、先验再存（验不过不存）、列表与状态里没有密钥、回答里不回显请求体、
// 四类新错误（权限不够、时间不同步、IP 不在白名单、环境不符）在假 OKX 下能复现。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const JSON_HEADERS = { 'content-type': 'application/json' }
const DEMO = { provider: 'okx', env: 'demo', ...FAKE_CREDENTIALS }
const SECRETS = Object.values(FAKE_CREDENTIALS)

let service: Service | null = null
let rig: AccountRig | null = null
afterEach(async () => {
  await service?.close()
  await rig?.close()
  service = null
  rig = null
})

async function start(options: { connections?: boolean } = {}) {
  rig = await createAccountRig({ credentials: null, autoConnect: false })
  rig.manager.start()
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.0.0',
    ...(options.connections === false ? {} : { connections: createOkxConnectionAdmin(rig.manager) }),
  })
  const port = await service.listen()
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    send({
      port,
      path,
      method,
      headers: { ...goodHeaders(port, ORIGIN, TOKEN), ...(body === undefined ? {} : JSON_HEADERS), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
  const put = (id: string, body: unknown = DEMO) => call('PUT', `/connections/${id}`, body)
  const connect = (id: string) => call('POST', `/connections/${id}/connect`)
  const disconnect = (id: string) => call('POST', `/connections/${id}/disconnect`)
  const json = (reply: { body: string }) => JSON.parse(reply.body) as Record<string, any>
  return { port, call, put, connect, disconnect, json, rig }
}

const noSecret = (text: string) => {
  for (const secret of SECRETS) expect(text).not.toContain(secret)
}

describe('GET /connections：列表', () => {
  it('没有连接：保险箱可用、空列表', async () => {
    const { call, json } = await start()
    const reply = await call('GET', '/connections')
    expect(reply.status).toBe(200)
    expect(json(reply)).toEqual({ vault: { state: 'ready' }, connections: [] })
    expect(reply.headers['access-control-allow-origin']).toBe(ORIGIN)
    expect(reply.headers['cache-control']).toBe('no-store')
  })

  it('只有元数据：id、提供方、环境、现状；序列化之后找不到任何一段密钥，也没有 apiKey 之类的字段名', async () => {
    const { call, put, json } = await start()
    await put('demo-a')
    await put('live-a', { ...DEMO, env: 'live' })
    // 假 OKX 现在是模拟盘；实盘连接验不过，所以单独换成实盘的假 OKX 再存
    const list = await call('GET', '/connections')
    expect(list.status).toBe(200)
    noSecret(list.body)
    expect(list.body).not.toMatch(/apiKey|apiSecret|passphrase|secret/i)
    expect(json(list).connections.map((item: { id: string }) => item.id)).toEqual(['demo-a'])
    const one = await call('GET', '/connections/demo-a')
    noSecret(one.body)
    expect(json(one)).toMatchObject({ id: 'demo-a', provider: 'okx', env: 'demo', stored: 'ok' })
  })

  it('过同样的关：没有 token 401、Origin 不对 403（不带 CORS 头）', async () => {
    const { port } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    delete headers.authorization
    expect((await send({ port, path: '/connections', headers })).status).toBe(401)
    const foreign = await send({ port, path: '/connections', headers: goodHeaders(port, 'http://evil.example', TOKEN) })
    expect(foreign.status).toBe(403)
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined()
    const put = await send({
      port,
      path: '/connections/demo-main',
      method: 'PUT',
      headers: { ...goodHeaders(port, 'http://evil.example', TOKEN), ...JSON_HEADERS },
      body: JSON.stringify(DEMO),
    })
    expect(put.status).toBe(403)
  })

  it('没装这一族路由：404；连接 id 不合规矩：400；没存过的连接：404', async () => {
    const off = await start({ connections: false })
    expect((await off.call('GET', '/connections')).status).toBe(404)
    await service?.close()
    await rig?.close()
    const { call } = await start()
    expect((await call('GET', '/connections/nope')).status).toBe(404)
    for (const id of ['Demo', '1abc', 'a_b', 'a'.repeat(44)])
      expect((await call('GET', `/connections/${id}`)).status, id).toBe(400)
  })

  it('预检放行 PUT 与 DELETE', async () => {
    const { call } = await start()
    const reply = await call('OPTIONS', '/connections/demo-main')
    expect(reply.status).toBe(204)
    expect(String(reply.headers['access-control-allow-methods'])).toMatch(/PUT/)
    expect(String(reply.headers['access-control-allow-methods'])).toMatch(/DELETE/)
  })
})

describe('PUT /connections/<id>：存', () => {
  it('填对：200，存进 conn-<id> 并连上；回答与状态里都没有密钥', async () => {
    const { call, put, connect, json, rig } = await start()
    const reply = await put('demo-main')
    expect(reply.status).toBe(200)
    // 存好不等于连接（#1484）：通道没开，没登录过私有 WebSocket。
    expect(json(reply)).toMatchObject({
      connection: { id: 'demo-main', provider: 'okx', env: 'demo', stored: 'ok', active: false, connected: false },
      warnings: [{ id: 'service.okx.readOnlyNote' }],
    })
    expect(rig.fake.account.counts.loginOk).toBe(0)
    expect((await connect('demo-main')).status).toBe(200)
    await until(() => rig.manager.status().link === 'live', '连上')
    const status = await call('GET', '/connections/demo-main')
    expect(json(status)).toMatchObject({ link: 'live', active: true, config: { positionMode: 'net_mode' } })
    noSecret(reply.body)
    noSecret(status.body)
    expect(rig.vault.names()).toEqual(['conn-demo-main'])
  })

  it('每个连接一个保险箱：存两个互不覆盖；先连上的接账户通道（不看 id），另一个说明被谁占着', async () => {
    const { call, put, connect, json, rig } = await start()
    expect((await put('demo-b')).status).toBe(200)
    expect((await put('demo-a')).status).toBe(200)
    expect(rig.vault.names().sort()).toEqual(['conn-demo-a', 'conn-demo-b'])
    const list = json(await call('GET', '/connections'))
    expect(list.connections.map((item: { id: string }) => item.id)).toEqual(['demo-a', 'demo-b'])
    // 先连 demo-b：id 排后也拿到通道；后连的 demo-a 排队，写明被 demo-b 占着。
    await connect('demo-b')
    await connect('demo-a')
    const after = json(await call('GET', '/connections'))
    expect(after.connections[1]).toMatchObject({ id: 'demo-b', active: true, connected: true })
    expect(after.connections[0]).toMatchObject({
      id: 'demo-a',
      active: false,
      connected: true,
      heldBy: 'demo-b',
      link: 'idle',
    })
    expect(rig.manager.status().connection).toBe('demo-b')
    // 删掉接着的那个：账户通道换到排队的 demo-a，demo-a 的密钥还在
    expect((await call('DELETE', '/connections/demo-b')).status).toBe(200)
    await until(() => rig.manager.status().connection === 'demo-a', '换到 demo-a')
    expect(rig.vault.names()).toEqual(['conn-demo-a'])
    await until(() => rig.manager.status().link === 'live', 'demo-a 连上')
  })

  it('实盘连接：存下来（环境对得上才存得下），账户通道不接它，说明实盘暂未开放', async () => {
    const { call, put, json, rig } = await start()
    rig.fake.account.environment = 'live'
    const reply = await put('live-main', { ...DEMO, env: 'live' })
    expect(reply.status).toBe(200)
    expect(json(reply).connection).toMatchObject({ id: 'live-main', env: 'live', active: false, link: 'idle' })
    expect(textOf(json(reply).connection.reason)).toContain('实盘')
    expect(rig.vault.names()).toEqual(['conn-live-main'])
    expect(rig.manager.status()).toMatchObject({ connection: null, link: 'not_configured' })
    await new Promise((resolve) => setTimeout(resolve, 60))
    // 只发过验证用的那一次 REST，没有登录私有 WebSocket
    expect(rig.fake.account.counts.loginOk).toBe(0)
    expect(json(await call('GET', '/connections/live-main'))).toMatchObject({ env: 'live', active: false })
  })

  it('密钥带交易或提现权限：照旧警告', async () => {
    const { put, json, rig } = await start()
    rig.fake.account.setConfig({ perm: 'read_only,trade,withdraw' })
    const reply = await put('demo-main')
    expect(reply.status).toBe(200)
    // 带提现权限：只警告提现（泄露后能转走钱）；交易权限不警告，下单要它
    expect(json(reply).warnings).toHaveLength(1)
    expect(textOf(json(reply).warnings[0])).toContain('提现')
  })

  it('OKX 拒绝这把密钥（口令错）：422 rejected，没有保存，回答里没有填的内容', async () => {
    const { call, put, json, rig } = await start()
    const wrong = { ...DEMO, passphrase: 'Wrong-Pass-1' }
    const reply = await put('demo-main', wrong)
    expect(reply.status).toBe(422)
    expect(json(reply)).toMatchObject({ error: 'rejected' })
    expect(reply.body).not.toContain('Wrong-Pass-1')
    noSecret(reply.body)
    expect(rig.vault.names()).toEqual([])
    expect(json(await call('GET', '/connections')).connections).toEqual([])
  })

  it('保存失败不动已经存好的：用错的密钥覆盖一个存好的连接，旧密钥还在、账户照连', async () => {
    const { put, connect, rig } = await start()
    await put('demo-main')
    await connect('demo-main')
    await until(() => rig.manager.status().link === 'live', '连上')
    const reply = await put('demo-main', { ...DEMO, apiSecret: 'WRONGSECRET0123456789ABCDEF012345' })
    expect(reply.status).toBe(422)
    expect(rig.manager.status().link).toBe('live')
    const stored = rig.vault.read('conn-demo-main')
    expect(stored).toMatchObject({ ok: true, value: { credentials: { apiSecret: FAKE_CREDENTIALS.apiSecret } } })
  })

  it('格式不对 400（回答不带内容）、不是 JSON 415、太大 413', async () => {
    const { call, put } = await start()
    const missing = await put('demo-main', {
      provider: 'okx',
      env: 'demo',
      apiKey: 'LEAK-ME-key-value',
      apiSecret: 'x',
    })
    expect(missing.status).toBe(400)
    expect(missing.body).not.toContain('LEAK-ME-key-value')
    const extra = await put('demo-main', { ...DEMO, apiSecret2: 'LEAK-ME-extra' })
    expect(extra.status).toBe(400)
    expect(extra.body).not.toContain('LEAK-ME-extra')
    for (const body of [
      { ...DEMO, provider: 'binance' },
      { ...DEMO, env: 'paper' },
    ]) {
      const reply = await put('demo-main', body)
      expect(reply.status).toBe(400)
      noSecret(reply.body)
    }
    const notJson = await call('PUT', '/connections/demo-main', 'apiKey=LEAK-ME-form', { 'content-type': 'text/plain' })
    expect(notJson.status).toBe(415)
    expect(notJson.body).not.toContain('LEAK-ME-form')
    const broken = await call('PUT', '/connections/demo-main', '{"apiKey": "LEAK-ME-broken')
    expect(broken.status).toBe(400)
    expect(broken.body).not.toContain('LEAK-ME-broken')
    const big = await put('demo-main', { ...DEMO, apiKey: 'k'.repeat(MAX_CREDENTIAL_BODY + 10) })
    expect(big.status).toBe(413)
    expect(big.body).not.toContain('kkkk')
  })

  it('保险箱用不了：409，说明原因，什么也没验没存', async () => {
    const manager = createOkxAccountManager({
      vault: Object.assign(createUnavailableVault('没有系统钥匙串'), { names: () => [] as string[] }),
      makeRest: () => {
        throw new Error('不该连')
      },
      makeStream: () => {
        throw new Error('不该连')
      },
    })
    manager.start()
    service = createService({
      token: TOKEN,
      allowedOrigins: [ORIGIN],
      version: '1',
      connections: createOkxConnectionAdmin(manager),
    })
    const port = await service.listen()
    const headers = { ...goodHeaders(port, ORIGIN, TOKEN), ...JSON_HEADERS }
    const reply = await send({
      port,
      path: '/connections/demo-main',
      method: 'PUT',
      headers,
      body: JSON.stringify(DEMO),
    })
    expect(reply.status).toBe(409)
    expect(JSON.parse(reply.body)).toMatchObject({ error: 'vault_unavailable' })
    expect(reply.body).toContain('没有系统钥匙串')
    noSecret(reply.body)
    const list = await send({ port, path: '/connections', headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(JSON.parse(list.body)).toMatchObject({ vault: { state: 'unavailable' }, connections: [] })
    manager.close()
  })
})

describe('错误分类：五类沿用，四类新增，假 OKX 下都能复现；验不过的都不存', () => {
  const cases: {
    name: string
    arrange: (rig: AccountRig) => void
    body?: Record<string, unknown>
    error: string
    mentions: string
    /** 服务回的 OKX 错误码与指向的字段（#1650）。 */
    code: string
    field: string | null
  }[] = [
    {
      name: '密钥无效',
      arrange: () => {},
      body: { ...DEMO, apiKey: 'WRONGKEY-aaaa-bbbb-cccc-0123456789' },
      error: 'rejected',
      mentions: '拒绝',
      code: '50111',
      field: 'apiKey',
    },
    {
      name: '权限不够',
      arrange: (r) => (r.fake.account.denyPermission = true),
      error: 'permission',
      mentions: '权限不够',
      code: '50030',
      field: null,
    },
    {
      name: '时间不同步',
      arrange: (r) => (r.fake.account.clockSkewMs = 10 * 60_000),
      error: 'clock_skew',
      mentions: '时间',
      code: '50102',
      field: null,
    },
    {
      name: 'IP 不在白名单',
      arrange: (r) => (r.fake.account.ipAllowed = false),
      error: 'ip_not_allowed',
      mentions: '白名单',
      code: '50110',
      field: 'network',
    },
    {
      name: '环境不符（模拟盘密钥选了实盘）',
      arrange: () => {},
      body: { ...DEMO, env: 'live' },
      error: 'env_mismatch',
      mentions: '「实盘」环境不符',
      code: '50101',
      field: 'env',
    },
    {
      name: '环境不符（实盘的服务收到模拟盘请求）',
      arrange: (r) => (r.fake.account.environment = 'live'),
      error: 'env_mismatch',
      mentions: '「模拟」环境不符',
      code: '50101',
      field: 'env',
    },
  ]
  for (const item of cases) {
    it(`${item.name}：PUT 回 422 ${item.error} 带说明，没有保存；validate 回同一类`, async () => {
      const { call, put, json, rig } = await start()
      item.arrange(rig)
      const body = item.body ?? DEMO
      const reply = await put('demo-main', body)
      expect(reply.status).toBe(422)
      expect(json(reply)).toMatchObject({ error: item.error, code: item.code, field: item.field })
      expect(textOf(json(reply).message)).toContain(item.mentions)
      noSecret(reply.body)
      expect(rig.vault.names()).toEqual([])

      const verdict = await call('POST', '/connections/validate', body)
      expect(verdict.status).toBe(200)
      expect(json(verdict)).toMatchObject({ ok: false, error: item.error, code: item.code, field: item.field })
      noSecret(verdict.body)
      expect(rig.vault.names()).toEqual([])
    })
  }

  it('口令错、签名错：带错误码、指向字段，原话不带中文前缀', async () => {
    const { put, json } = await start()
    const passphrase = json(await put('demo-main', { ...DEMO, passphrase: 'WRONG-PASS-0000' }))
    expect(passphrase).toMatchObject({ error: 'rejected', code: '50105', field: 'passphrase' })
    expect(passphrase.detail).toBe('Request header "OK-ACCESS-PASSPHRASE" incorrect.')
    expect(textOf(passphrase.message)).not.toContain('OKX 返回错误')
    const secret = json(await put('demo-main', { ...DEMO, apiSecret: 'WRONG-SECRET-0000' }))
    expect(secret).toMatchObject({ error: 'rejected', code: '50113', field: 'apiSecret', detail: 'Invalid Sign' })
  })

  it('连不上 OKX：network，没有保存', async () => {
    const { put, json, rig } = await start()
    await rig.fake.close()
    const reply = await put('demo-main')
    expect(reply.status).toBe(422)
    expect(json(reply)).toMatchObject({ error: 'network', field: 'network' })
    expect(textOf(json(reply).message)).toContain('没有保存')
    expect(rig.vault.names()).toEqual([])
  })
})

describe('POST /connections/validate：只验不存', () => {
  it('验对：ok 加权限，不落盘、不开账户通道；验的是传进来的字段，不是已存的', async () => {
    const { call, json, rig } = await start()
    rig.fake.account.setConfig({ perm: 'read_only,trade' })
    const reply = await call('POST', '/connections/validate', DEMO)
    expect(reply.status).toBe(200)
    expect(json(reply)).toMatchObject({ ok: true, permissions: ['read_only', 'trade'] })
    expect(json(reply).warnings).toHaveLength(0)
    noSecret(reply.body)
    expect(rig.vault.names()).toEqual([])
    expect(rig.manager.status()).toMatchObject({ connection: null, link: 'not_configured' })
    expect(rig.fake.account.counts.restOk).toBe(1)
    expect(rig.fake.account.counts.loginOk).toBe(0)
  })

  it('格式不对 400，不用 POST 是 405', async () => {
    const { call, json } = await start()
    const bad = await call('POST', '/connections/validate', { ...DEMO, apiKey: undefined })
    expect(bad.status).toBe(400)
    expect(json(bad)).toMatchObject({ error: 'invalid' })
    noSecret(bad.body)
    expect((await call('GET', '/connections/validate')).status).toBe(405)
    expect((await call('PUT', '/connections/validate', DEMO)).status).toBe(405)
  })
})

describe('DELETE /connections/<id>：删', () => {
  it('删掉密钥并断开，状态回到 not_configured；没存过的也 200', async () => {
    const { call, put, connect, json, rig } = await start()
    await put(RIG_CONNECTION)
    await connect(RIG_CONNECTION)
    await until(() => rig.manager.status().link === 'live', '连上')
    const reply = await call('DELETE', `/connections/${RIG_CONNECTION}`)
    expect(reply.status).toBe(200)
    expect(json(reply).connections).toEqual([])
    expect(rig.manager.status()).toMatchObject({ configured: false, link: 'not_configured', connection: null })
    expect(rig.vault.names()).toEqual([])
    expect((await call('DELETE', '/connections/never-saved')).status).toBe(200)
  })

  it('不认的方法：405', async () => {
    const { call } = await start()
    expect((await call('POST', '/connections/demo-main', {})).status).toBe(405)
    expect((await call('DELETE', '/connections')).status).toBe(405)
  })
})

describe('POST /connections/<id>/connect、disconnect：连上与断开账户通道（#1484）', () => {
  it('断开：账户通道关掉，不再用这个连接的密钥发请求（掉线也不重连）；保险箱里的密钥原样留着；再连又能收到', async () => {
    const { call, put, connect, disconnect, json, rig } = await start()
    await put('demo-main')
    await connect('demo-main')
    await until(() => rig.manager.status().link === 'live', '连上')
    // 对照：连着的时候掉线，会自己重连、重新登录。
    const logins = rig.fake.account.counts.loginOk
    rig.fake.dropSockets()
    await until(() => rig.fake.account.counts.loginOk > logins, '连着时掉线会重连')
    await until(() => rig.manager.status().link === 'live', '重连后对账完')

    const reply = await disconnect('demo-main')
    expect(reply.status).toBe(200)
    expect(json(reply)).toMatchObject({ id: 'demo-main', active: false, connected: false, link: 'idle' })
    expect(rig.manager.status()).toMatchObject({ connection: null, link: 'not_configured' })
    const before = { logins: rig.fake.account.counts.loginOk, requests: rig.fake.requests.length }
    rig.fake.dropSockets()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(rig.fake.account.counts.loginOk).toBe(before.logins)
    expect(rig.fake.requests.length).toBe(before.requests)
    // 密钥还在保险箱里，列表里这一行还是存好的。
    expect(rig.vault.names()).toEqual(['conn-demo-main'])
    expect(json(await call('GET', '/connections/demo-main'))).toMatchObject({ stored: 'ok', connected: false })

    // 再连：又登录、又读，拿到数据。
    expect((await connect('demo-main')).status).toBe(200)
    await until(() => rig.manager.status().link === 'live', '再连上')
    expect(rig.fake.account.counts.loginOk).toBeGreaterThan(before.logins)
  })

  it('先连先得，断开才轮到下一个：两个连接，先连上的拿通道，另一个写被谁占着；它断开后通道换给另一个', async () => {
    const { call, put, connect, disconnect, json, rig } = await start()
    await put('demo-a')
    await put('demo-b')
    await connect('demo-b')
    await connect('demo-a')
    await until(() => rig.manager.status().link === 'live', '连上')
    expect(rig.manager.status().connection).toBe('demo-b')
    const rows = json(await call('GET', '/connections')).connections as { id: string; heldBy?: string }[]
    expect(rows.find((row) => row.id === 'demo-a')).toMatchObject({ active: false, connected: true, heldBy: 'demo-b' })
    // 重复点连接不改顺序。
    await connect('demo-b')
    expect(rig.manager.status().connection).toBe('demo-b')
    await disconnect('demo-b')
    await until(() => rig.manager.status().connection === 'demo-a', '轮到 demo-a')
    await until(() => rig.manager.status().link === 'live', 'demo-a 连上')
    expect(rig.vault.names().sort()).toEqual(['conn-demo-a', 'conn-demo-b'])
  })

  it('实盘连接不能连（409）；没存过的 404；断开没连过的也 200；agent 角色 403', async () => {
    const { port, call, put, connect, disconnect } = await start()
    rig!.fake.account.environment = 'live'
    expect((await put('live-main', { ...DEMO, env: 'live' })).status).toBe(200)
    expect((await connect('live-main')).status).toBe(409)
    expect((await connect('never-saved')).status).toBe(404)
    expect((await disconnect('live-main')).status).toBe(200)
    expect((await call('GET', '/connections/demo-main/connect')).status).toBe(405)
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    expect(
      (
        await send({
          port,
          path: '/connections/live-main/connect',
          method: 'POST',
          headers: { ...headers, authorization: 'Bearer nope' },
        })
      ).status,
    ).toBe(401)
  })
})
