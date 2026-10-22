// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from './access.ts'
import { createAccountRig, type AccountRig } from './dev/account-rig.ts'
import { FAKE_CREDENTIALS } from './dev/fake-okx-account.ts'
import { until } from './dev/okx-rig.ts'
import { MAX_CREDENTIAL_BODY } from './credential-admin.ts'
import { createOkxCredentialAdmin } from './exchanges/okx/account/admin.ts'
import { createOkxAccountManager } from './exchanges/okx/account/manager.ts'
import { createUnavailableVault } from './secrets/vault.ts'
import { createService, type Service } from './server.ts'
import { goodHeaders, send } from './test-support.ts'

// 密钥的配置接口（HTTP）：过同样的三关、校验、验一次再存、状态里没有密钥、回答里不回显请求体。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const JSON_HEADERS = { 'content-type': 'application/json' }

let service: Service | null = null
let rig: AccountRig | null = null
afterEach(async () => {
  await service?.close()
  await rig?.close()
  service = null
  rig = null
})

async function start(options: { credentials?: boolean } = {}) {
  rig = await createAccountRig({ credentials: null })
  rig.manager.start()
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.0.0',
    credentials: options.credentials === false ? [] : [createOkxCredentialAdmin(rig.manager)],
  })
  const port = await service.listen()
  const call = (method: string, body?: unknown, headers: Record<string, string> = {}, path = '/credentials/okx') =>
    send({
      port,
      path,
      method,
      headers: { ...goodHeaders(port, ORIGIN, TOKEN), ...(body === undefined ? {} : JSON_HEADERS), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
  return { port, call, rig }
}

describe('GET /credentials/okx：现状', () => {
  it('没填：保险箱可用、没存、not_configured 和原因；没有任何密钥字段', async () => {
    const { call } = await start()
    const reply = await call('GET')
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toMatchObject({
      vault: { state: 'ready' },
      configured: false,
      link: 'not_configured',
    })
    expect(reply.body).not.toMatch(/apiKey|apiSecret|passphrase/i)
    expect(reply.headers['access-control-allow-origin']).toBe(ORIGIN)
    expect(reply.headers['cache-control']).toBe('no-store')
  })

  it('过同样的关：没有 token 401、Origin 不对 403（不带 CORS 头）', async () => {
    const { port } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    delete headers.authorization
    expect((await send({ port, path: '/credentials/okx', headers })).status).toBe(401)
    const foreign = await send({
      port,
      path: '/credentials/okx',
      headers: goodHeaders(port, 'http://evil.example', TOKEN),
    })
    expect(foreign.status).toBe(403)
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined()
    const put = await send({
      port,
      path: '/credentials/okx',
      method: 'PUT',
      headers: { ...goodHeaders(port, 'http://evil.example', TOKEN), ...JSON_HEADERS },
      body: JSON.stringify(FAKE_CREDENTIALS),
    })
    expect(put.status).toBe(403)
  })

  it('没装这一族路由、或名字不认识：404', async () => {
    const off = await start({ credentials: false })
    expect((await off.call('GET')).status).toBe(404)
    await service?.close()
    await rig?.close()
    const { call } = await start()
    expect((await call('GET', undefined, {}, '/credentials/binance')).status).toBe(404)
  })

  it('预检放行 PUT 与 DELETE', async () => {
    const { call } = await start()
    const reply = await call('OPTIONS')
    expect(reply.status).toBe(204)
    expect(String(reply.headers['access-control-allow-methods'])).toMatch(/PUT/)
    expect(String(reply.headers['access-control-allow-methods'])).toMatch(/DELETE/)
  })
})

describe('PUT /credentials/okx：填密钥', () => {
  it('填对：200，已保存并连上；回答与状态里都没有密钥', async () => {
    const { call, rig } = await start()
    const reply = await call('PUT', FAKE_CREDENTIALS)
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toMatchObject({ configured: true, vault: { state: 'ready' } })
    await until(() => rig.manager.status().link === 'live', '连上')
    const status = await call('GET')
    expect(JSON.parse(status.body)).toMatchObject({
      configured: true,
      link: 'live',
      config: { positionMode: 'net_mode' },
    })
    for (const text of [reply.body, status.body])
      for (const secret of Object.values(FAKE_CREDENTIALS)) expect(text).not.toContain(secret)
    expect(rig.vault.names()).toEqual(['okx-demo'])
  })

  it('OKX 拒绝这把密钥：422，没有保存，回答里没有填的内容', async () => {
    const { call, rig } = await start()
    const wrong = { ...FAKE_CREDENTIALS, passphrase: 'Wrong-Pass-1' }
    const reply = await call('PUT', wrong)
    expect(reply.status).toBe(422)
    expect(JSON.parse(reply.body)).toMatchObject({ error: 'rejected' })
    for (const secret of Object.values(wrong)) expect(reply.body).not.toContain(secret)
    expect(rig.vault.names()).toEqual([])
    expect(JSON.parse((await call('GET')).body)).toMatchObject({ configured: false })
  })

  it('格式不对 400（回答不带内容）、不是 JSON 415、太大 413', async () => {
    const { call } = await start()
    const missing = await call('PUT', { apiKey: 'LEAK-ME-key-value', apiSecret: 'x' })
    expect(missing.status).toBe(400)
    expect(missing.body).not.toContain('LEAK-ME-key-value')
    const extra = await call('PUT', { ...FAKE_CREDENTIALS, apiSecret2: 'LEAK-ME-extra' })
    expect(extra.status).toBe(400)
    expect(extra.body).not.toContain('LEAK-ME-extra')
    const notJson = await call('PUT', 'apiKey=LEAK-ME-form', { 'content-type': 'text/plain' })
    expect(notJson.status).toBe(415)
    expect(notJson.body).not.toContain('LEAK-ME-form')
    const broken = await call('PUT', '{"apiKey": "LEAK-ME-broken')
    expect(broken.status).toBe(400)
    expect(broken.body).not.toContain('LEAK-ME-broken')
    const big = await call('PUT', { ...FAKE_CREDENTIALS, apiKey: 'k'.repeat(MAX_CREDENTIAL_BODY + 10) })
    expect(big.status).toBe(413)
    expect(big.body).not.toContain('kkkk')
  })

  it('保险箱用不了：409，说明原因', async () => {
    const manager = createOkxAccountManager({
      vault: createUnavailableVault('没有系统钥匙串'),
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
      credentials: [createOkxCredentialAdmin(manager)],
    })
    const port = await service.listen()
    const headers = { ...goodHeaders(port, ORIGIN, TOKEN), ...JSON_HEADERS }
    const reply = await send({
      port,
      path: '/credentials/okx',
      method: 'PUT',
      headers,
      body: JSON.stringify(FAKE_CREDENTIALS),
    })
    expect(reply.status).toBe(409)
    expect(JSON.parse(reply.body)).toMatchObject({ error: 'vault_unavailable' })
    expect(reply.body).toContain('没有系统钥匙串')
    for (const secret of Object.values(FAKE_CREDENTIALS)) expect(reply.body).not.toContain(secret)
    const status = await send({ port, path: '/credentials/okx', headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(JSON.parse(status.body)).toMatchObject({ vault: { state: 'unavailable' }, configured: false })
    manager.close()
  })
})

describe('DELETE /credentials/okx：删密钥', () => {
  it('删掉并断开，状态回到 not_configured', async () => {
    const { call, rig } = await start()
    await call('PUT', FAKE_CREDENTIALS)
    await until(() => rig.manager.status().link === 'live', '连上')
    const reply = await call('DELETE')
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toMatchObject({ configured: false, link: 'not_configured' })
    expect(rig.vault.names()).toEqual([])
  })

  it('不认的方法：405', async () => {
    const { call } = await start()
    expect((await call('POST', {})).status).toBe(405)
  })
})
