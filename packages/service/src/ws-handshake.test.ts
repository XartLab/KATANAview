// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { SUBPROTOCOL } from '@katanaview/market/wire/protocol'
import { generateToken } from './access.ts'
import { createService, type Service, type ServiceOptions } from './server.ts'
import { createMainHub } from './sources.ts'
import { simAdapter } from './dev/sim-source.ts'
import { closedWith, getTicket, goodHeaders, send, upgrade } from './test-support.ts'

// 真 WebSocket 的握手与鉴权（#324）：升级请求先过 Host、Origin 两关，再验票据（一次性、10 秒、绑来源）；
// 不过的都在握手阶段被拒（HTTP 状态，没有建立连接）。

const ORIGIN = 'katana://app'
const OTHER_ORIGIN = 'http://localhost:5173'
const TOKEN = generateToken()
const running: Service[] = []

async function start(over: Partial<ServiceOptions> = {}) {
  const service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN, OTHER_ORIGIN],
    version: '1.2.3',
    hub: createMainHub([simAdapter()]),
    ...over,
  })
  running.push(service)
  return { service, port: await service.listen() }
}

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

const protocols = (ticket: string) => [SUBPROTOCOL, `ticket.${ticket}`]

describe('POST /ticket', () => {
  it('三关都过才发票据；票据是新的随机串，10 秒有效', async () => {
    const { port } = await start()
    const reply = await send({ port, path: '/ticket', method: 'POST', headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(reply.status).toBe(200)
    expect(reply.headers['access-control-allow-origin']).toBe(ORIGIN)
    const first = JSON.parse(reply.body) as { ticket: string; expiresIn: number }
    expect(first.expiresIn).toBe(10)
    expect(first.ticket.length).toBeGreaterThanOrEqual(43)
    expect(await getTicket(port, ORIGIN, TOKEN)).not.toBe(first.ticket)
  })

  it('没有 token 401（带 CORS 头），Host 或 Origin 不对 403，GET 405；预检放行 POST', async () => {
    const { port } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    const bare = { ...headers }
    delete bare.authorization
    const noToken = await send({ port, path: '/ticket', method: 'POST', headers: bare })
    expect(noToken.status).toBe(401)
    expect(noToken.headers['access-control-allow-origin']).toBe(ORIGIN)
    expect(
      (await send({ port, path: '/ticket', method: 'POST', headers: { ...headers, host: 'localhost' } })).status,
    ).toBe(403)
    expect(
      (await send({ port, path: '/ticket', method: 'POST', headers: { ...headers, origin: 'http://evil.example' } }))
        .status,
    ).toBe(403)
    expect((await send({ port, path: '/ticket', headers })).status).toBe(405)
    const preflight = await send({ port, path: '/ticket', method: 'OPTIONS', headers: bare })
    expect(preflight.status).toBe(204)
    expect(String(preflight.headers['access-control-allow-methods'])).toContain('POST')
  })
})

describe('升级握手', () => {
  it('Host、Origin、票据都对：建立连接，回的子协议只有 katana.v6（不回票据），先收到 hello', async () => {
    const { port } = await start()
    const result = await upgrade({ port, protocols: protocols(await getTicket(port, ORIGIN, TOKEN)) })
    if (!result.opened) throw new Error(`被拒：${result.status}`)
    expect(result.protocol).toBe(SUBPROTOCOL)
    const { frames, until } = result
    await until(() => frames.length > 0)
    expect(frames[0]).toEqual({ type: 'hello', protocol: 6, version: '1.2.3' })
    result.ws.close()
  })

  it('握手矩阵：Host 不对、没有 Origin、Origin 不在清单、没有票据、两张票据、没有 katana 子协议、伪造的票据、路径不对，都在握手阶段被拒', async () => {
    const { port } = await start()
    const ticket = () => getTicket(port, ORIGIN, TOKEN)
    const cases: { name: string; status: number; attempt: () => Promise<Awaited<ReturnType<typeof upgrade>>> }[] = [
      {
        name: 'Host 不对',
        status: 403,
        attempt: async () => upgrade({ port, host: 'localhost', protocols: protocols(await ticket()) }),
      },
      {
        name: 'Host 带别的端口',
        status: 403,
        attempt: async () => upgrade({ port, host: '127.0.0.1:1', protocols: protocols(await ticket()) }),
      },
      {
        name: '没有 Origin',
        status: 403,
        attempt: async () => upgrade({ port, origin: null, protocols: protocols(await ticket()) }),
      },
      {
        name: 'Origin 不在清单',
        status: 403,
        attempt: async () => upgrade({ port, origin: 'http://evil.example', protocols: protocols(await ticket()) }),
      },
      { name: '没有子协议', status: 401, attempt: async () => upgrade({ port }) },
      {
        name: '只有 katana.v6 没有票据',
        status: 401,
        attempt: async () => upgrade({ port, protocols: [SUBPROTOCOL] }),
      },
      {
        name: '只有票据没有 katana.v6',
        status: 401,
        attempt: async () => upgrade({ port, protocols: [`ticket.${await ticket()}`] }),
      },
      {
        name: '两张票据',
        status: 401,
        attempt: async () =>
          upgrade({ port, protocols: [SUBPROTOCOL, `ticket.${await ticket()}`, `ticket.${await ticket()}`] }),
      },
      { name: '伪造的票据', status: 401, attempt: async () => upgrade({ port, protocols: protocols('forged') }) },
      { name: '空票据', status: 401, attempt: async () => upgrade({ port, protocols: protocols('') }) },
      {
        name: 'token 放在查询串里没用',
        status: 401,
        attempt: async () => upgrade({ port, path: `/ws?token=${TOKEN}`, protocols: [SUBPROTOCOL] }),
      },
      {
        name: '路径不对',
        status: 404,
        attempt: async () => upgrade({ port, path: '/nope', protocols: protocols(await ticket()) }),
      },
    ]
    for (const { name, status, attempt } of cases) {
      const result = await attempt()
      expect(result, name).toMatchObject({ opened: false, status })
    }
  })

  it('票据只能用一次：重放被拒', async () => {
    const { port } = await start()
    const ticket = await getTicket(port, ORIGIN, TOKEN)
    const first = await upgrade({ port, protocols: protocols(ticket) })
    expect(first.opened).toBe(true)
    expect(await upgrade({ port, protocols: protocols(ticket) })).toMatchObject({ opened: false, status: 401 })
    if (first.opened) first.ws.close()
  })

  it('票据 10 秒过期（时钟注入）；过期的被拒', async () => {
    let now = 1_000_000
    const { port } = await start({ tuning: { now: () => now } })
    const fresh = await getTicket(port, ORIGIN, TOKEN)
    now += 9_999
    const ok = await upgrade({ port, protocols: protocols(fresh) })
    expect(ok.opened).toBe(true)
    if (ok.opened) ok.ws.close()
    const stale = await getTicket(port, ORIGIN, TOKEN)
    now += 10_001
    expect(await upgrade({ port, protocols: protocols(stale) })).toMatchObject({ opened: false, status: 401 })
  })

  it('票据绑定来源：A 来源换的票据，B 来源（同样在清单里）拿去用被拒', async () => {
    const { port } = await start()
    const ticket = await getTicket(port, ORIGIN, TOKEN)
    expect(await upgrade({ port, origin: OTHER_ORIGIN, protocols: protocols(ticket) })).toMatchObject({
      opened: false,
      status: 401,
    })
  })

  it('Host 或 Origin 没过时不去碰票据：改对以后同一张票据还能用', async () => {
    const { port } = await start()
    const ticket = await getTicket(port, ORIGIN, TOKEN)
    expect(await upgrade({ port, host: 'localhost', protocols: protocols(ticket) })).toMatchObject({ status: 403 })
    const result = await upgrade({ port, protocols: protocols(ticket) })
    expect(result.opened).toBe(true)
    if (result.opened) result.ws.close()
  })

  it('同时的连接有上限：超了在握手阶段 503，不烧票据', async () => {
    const { port } = await start({ tuning: { maxConnections: 2 } })
    const open = async () => upgrade({ port, protocols: protocols(await getTicket(port, ORIGIN, TOKEN)) })
    const [a, b] = [await open(), await open()]
    expect([a.opened, b.opened]).toEqual([true, true])
    const spare = await getTicket(port, ORIGIN, TOKEN)
    expect(await upgrade({ port, protocols: protocols(spare) })).toMatchObject({ opened: false, status: 503 })
    if (a.opened) {
      const closed = closedWith(a.ws)
      a.ws.close()
      await closed
    }
    // 有空位了，刚才没烧掉的票据还能用。
    await new Promise((resolve) => setTimeout(resolve, 50))
    const again = await upgrade({ port, protocols: protocols(spare) })
    expect(again.opened).toBe(true)
    for (const item of [again, b]) if (item.opened) item.ws.close()
  })

  it('服务没有任何数据源时，sources.watch 回空清单（正式入口的样子）', async () => {
    const { port } = await start({ hub: undefined })
    const result = await upgrade({ port, protocols: protocols(await getTicket(port, ORIGIN, TOKEN)) })
    if (!result.opened) throw new Error('被拒')
    const { frames, until } = result
    result.ws.send(JSON.stringify({ type: 'open', id: '1', op: 'sources.watch', params: {} }))
    await until(() => frames.some((frame) => frame.type === 'data'))
    expect(frames.find((frame) => frame.type === 'data')).toEqual({ type: 'data', id: '1', body: { sources: [] } })
    result.ws.close()
  })

  it('没有 dev 扩展时 /__test/ 路径不存在（正式入口没有测试控制）', async () => {
    const { port } = await start()
    const reply = await send({ port, path: '/__test/lanes', headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(reply.status).toBe(404)
  })
})
