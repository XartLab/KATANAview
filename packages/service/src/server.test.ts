// SPDX-License-Identifier: AGPL-3.0-only
import { networkInterfaces } from 'node:os'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from './access.ts'
import { PROTOCOL_VERSION, SERVICE_NAME } from './protocol.ts'
import { createService, type Service } from './server.ts'
import { goodHeaders, send } from './test-support.ts'

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const running: Service[] = []
/** 本机的非回环 IPv4 地址（沙箱里可能没有，没有就跳过那条测试）。 */
const lanAddress = Object.values(networkInterfaces())
  .flat()
  .find((entry) => entry?.family === 'IPv4' && !entry.internal)?.address

async function start(origins: readonly string[] = [ORIGIN]) {
  const service = createService({ token: TOKEN, allowedOrigins: origins, version: '1.2.3' })
  running.push(service)
  return { service, port: await service.listen() }
}

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

describe('本机服务的 HTTP 服务器', () => {
  it('健康检查：三关都过，回服务名、协议版本和版本号', async () => {
    const { port } = await start()
    const reply = await send({ port, headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toEqual({
      ok: true,
      service: SERVICE_NAME,
      protocol: PROTOCOL_VERSION,
      version: '1.2.3',
    })
    expect(reply.headers['access-control-allow-origin']).toBe(ORIGIN)
    expect(reply.headers['cache-control']).toBe('no-store')
  })

  it('没带 token：401，但回 CORS 头，界面才读得到「token 不对」', async () => {
    const { port } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    delete headers.authorization
    const reply = await send({ port, headers })
    expect(reply.status).toBe(401)
    expect(JSON.parse(reply.body)).toEqual({ error: 'unauthorized' })
    expect(reply.headers['access-control-allow-origin']).toBe(ORIGIN)
  })

  it('token 错了、token 放在查询串里：都是 401，查询串里的对 token 也不认', async () => {
    const { port } = await start()
    const wrong = await send({ port, headers: { ...goodHeaders(port, ORIGIN, TOKEN), authorization: 'Bearer nope' } })
    expect(wrong.status).toBe(401)
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    delete headers.authorization
    const inQuery = await send({ port, path: `/health?token=${TOKEN}`, headers })
    expect(inQuery.status).toBe(401)
  })

  it('Host 不对：403，不带 CORS 头，也不泄露健康检查的内容', async () => {
    const { port } = await start()
    for (const host of ['evil.example', `localhost:${port}`, `127.0.0.1:${port + 1}`]) {
      const reply = await send({ port, headers: { ...goodHeaders(port, ORIGIN, TOKEN), host } })
      expect(reply.status, host).toBe(403)
      expect(reply.headers['access-control-allow-origin']).toBeUndefined()
      expect(reply.body).not.toContain(SERVICE_NAME)
    }
  })

  it('Origin 不对或没有：403，不带 CORS 头', async () => {
    const { port } = await start()
    const wrongOrigin = await send({ port, headers: goodHeaders(port, 'http://evil.example', TOKEN) })
    expect(wrongOrigin.status).toBe(403)
    expect(wrongOrigin.headers['access-control-allow-origin']).toBeUndefined()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    delete headers.origin
    const none = await send({ port, headers })
    expect(none.status).toBe(403)
  })

  it('预检：Host 与 Origin 对就回 204 与 CORS 头，不要 token；来源不对照样 403', async () => {
    const { port } = await start()
    const headers = { host: `127.0.0.1:${port}`, origin: ORIGIN, 'access-control-request-method': 'GET' }
    const ok = await send({ port, method: 'OPTIONS', headers })
    expect(ok.status).toBe(204)
    expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN)
    expect(String(ok.headers['access-control-allow-headers'])).toContain('Authorization')
    const bad = await send({ port, method: 'OPTIONS', headers: { ...headers, origin: 'http://evil.example' } })
    expect(bad.status).toBe(403)
  })

  it('认证之后：没有的路径 404，GET 以外的方法 405', async () => {
    const { port } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    expect((await send({ port, path: '/nope', headers })).status).toBe(404)
    expect((await send({ port, method: 'POST', headers })).status).toBe(405)
    // 没认证的请求连路径存不存在都问不出来。
    expect((await send({ port, path: '/nope', headers: { ...headers, authorization: 'Bearer x' } })).status).toBe(401)
  })

  it('只听 127.0.0.1，端口每次不同', async () => {
    const first = await start()
    const second = await start()
    expect(first.port).not.toBe(second.port)
    expect(first.service.port()).toBe(first.port)
  })

  it.runIf(lanAddress)('只绑回环地址：同一个端口从本机的别的地址连不上，回环地址连得上', async () => {
    const { port } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    await expect(
      send({ port, address: lanAddress, headers: { ...headers, host: `${lanAddress}:${port}` } }),
    ).rejects.toThrow()
    expect((await send({ port, headers })).status).toBe(200)
  })

  it('关掉之后端口不再应答', async () => {
    const { service, port } = await start()
    await service.close()
    await expect(send({ port, headers: goodHeaders(port, ORIGIN, TOKEN) })).rejects.toThrow()
    expect(service.port()).toBeNull()
  })

  it('配置不合格起不来：token 太短', () => {
    expect(() => createService({ token: 'short', allowedOrigins: [ORIGIN], version: '0' })).toThrow('token 太短')
  })
})
