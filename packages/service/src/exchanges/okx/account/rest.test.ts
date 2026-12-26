// SPDX-License-Identifier: AGPL-3.0-only
import { listenHttp } from '../../../listen-http.ts'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { FAKE_CREDENTIALS } from '../../../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../../../dev/fake-okx.ts'
import { OkxApiError, classifyFailure, createOkxPrivateRest, sanitizeFailure } from './rest.ts'

// 私有 REST 对着带验签的假 OKX：签名对了读得到，密钥各段错一段就被拒，失败时抛出来的东西里没有密钥。

let fake: FakeOkx | null = null
afterEach(async () => {
  await fake?.close()
  fake = null
})
const start = async () => (fake = await startFakeOkx())
const asText = (error: unknown) =>
  JSON.stringify(error, Object.getOwnPropertyNames(error as object)) + String((error as Error).stack)

describe('私有 REST', () => {
  it('签名、口令、模拟盘请求头都对：七个读接口都读得到', async () => {
    const okx = await start()
    const rest = createOkxPrivateRest({ env: 'demo', credentials: FAKE_CREDENTIALS, baseUrl: okx.url })
    okx.account.placeOrder({ ordId: 'O1', instId: 'BTC-USDT' }, { push: false })
    okx.account.fill('O1', { tradeId: 'T1', px: '59000', sz: '1' }, { push: false })
    okx.account.placeOrder({ ordId: 'O2', instId: 'BTC-USDT' }, { push: false })

    expect((await rest.config())[0]).toMatchObject({ posMode: 'net_mode' })
    expect((await rest.balance())[0]?.details.map((item) => item.ccy).sort()).toEqual(['BTC', 'USDT'])
    expect(await rest.positions()).toEqual([])
    expect((await rest.pendingOrders()).map((item) => item.ordId)).toEqual(['O2'])
    expect((await rest.recentOrders('SPOT')).map((item) => item.ordId)).toEqual(['O1'])
    expect((await rest.fills({ limit: 100 })).map((item) => item.tradeId)).toEqual(['T1'])
    // 近 3 个月的成交：产品类型必填，begin 按时刻截
    const old = { type: 'SPOT', limit: 100 } as const
    expect((await rest.fillsHistory({ ...old, begin: 0 })).map((item) => item.tradeId)).toEqual(['T1'])
    expect(okx.account.counts).toMatchObject({ restOk: 7, restRejected: 0 })
    // 全是 GET
    expect(okx.requests.map((item) => item.method)).toEqual(Array(7).fill('GET'))
  })

  for (const [label, patch, code] of [
    ['API Key 不对', { apiKey: 'WRONGKEY-aaaa-bbbb-cccc-0123456789' }, '50111'],
    ['口令不对', { passphrase: 'Wrong-Pass-1' }, '50105'],
    ['Secret 不对（签名对不上）', { apiSecret: 'WRONGSECRET0123456789ABCDEF012345' }, '50113'],
  ] as const) {
    it(`${label}：被拒，错误码是 ${code}，归为密钥被拒，错误里没有密钥`, async () => {
      const okx = await start()
      const credentials = { ...FAKE_CREDENTIALS, ...patch }
      const rest = createOkxPrivateRest({ env: 'demo', credentials, baseUrl: okx.url })
      const error = await rest.config().catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(OkxApiError)
      expect(error).toMatchObject({ code, kind: 'auth' })
      for (const secret of Object.values(credentials)) expect(asText(error)).not.toContain(secret)
      expect(okx.account.counts.restRejected).toBe(1)
    })
  }

  it('连不上（没有响应）：抛出来的不是 axios 的原始错误，里面没有请求头里的密钥', async () => {
    const closed = createServer()
    await listenHttp(closed)
    const { port } = closed.address() as AddressInfo
    await new Promise((resolve) => closed.close(resolve))
    const rest = createOkxPrivateRest({
      env: 'demo',
      credentials: FAKE_CREDENTIALS,
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 500,
    })
    const error = await rest.config().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(OkxApiError)
    expect((error as OkxApiError).kind).toBe('other')
    for (const secret of Object.values(FAKE_CREDENTIALS)) expect(asText(error)).not.toContain(secret)
    expect(asText(error)).not.toMatch(/OK-ACCESS|headers/i)
  })

  it('响应超时同样不带密钥', async () => {
    const silent = createServer(() => {})
    await listenHttp(silent)
    const { port } = silent.address() as AddressInfo
    try {
      const rest = createOkxPrivateRest({
        env: 'demo',
        credentials: FAKE_CREDENTIALS,
        baseUrl: `http://127.0.0.1:${port}`,
        timeoutMs: 100,
      })
      const error = await rest.config().catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(OkxApiError)
      for (const secret of Object.values(FAKE_CREDENTIALS)) expect(asText(error)).not.toContain(secret)
    } finally {
      silent.closeAllConnections()
      await new Promise((resolve) => silent.close(resolve))
    }
  })

  it('请求没有带模拟盘标记的话假 OKX 回环境不符（说明我们发的请求头里确实有它）', async () => {
    const okx = await start()
    const rest = createOkxPrivateRest({ env: 'demo', credentials: FAKE_CREDENTIALS, baseUrl: okx.url })
    await rest.config()
    const bare = await fetch(`${okx.url}/api/v5/account/config`)
    expect(await bare.json()).toMatchObject({ code: '50101' })
  })

  it('假 OKX 不收写请求：我们没有发过一个', async () => {
    const okx = await start()
    const rest = createOkxPrivateRest({ env: 'demo', credentials: FAKE_CREDENTIALS, baseUrl: okx.url })
    await Promise.all([rest.config(), rest.balance(), rest.positions(), rest.pendingOrders()])
    expect(okx.requests.every((item) => item.method === 'GET')).toBe(true)
    // 交易端点要签名：未签名的写请求一律被拒（401），不会被当作订单收下
    const write = await fetch(`${okx.url}/api/v5/trade/order`, { method: 'POST', body: '{}' })
    expect(write.status).toBe(401)
  })
})

describe('错误分类与清洗', () => {
  it('密钥被拒的错误码归 auth，限频归 rate，别的归 other（不把网络问题说成密钥被拒）', () => {
    for (const code of ['50111', '50113', '50105', '50101', '60005', '60022', '60024'])
      expect(classifyFailure(code), code).toBe('auth')
    expect(classifyFailure('50011')).toBe('rate')
    expect(classifyFailure('51000')).toBe('other')
    expect(classifyFailure('unknown')).toBe('other')
  })

  it('各种形状的失败都变成不含密钥的 OkxApiError', () => {
    const raw = {
      message: `Request failed ${FAKE_CREDENTIALS.apiKey}`,
      config: {
        headers: { 'OK-ACCESS-KEY': FAKE_CREDENTIALS.apiKey, 'OK-ACCESS-PASSPHRASE': FAKE_CREDENTIALS.passphrase },
      },
      code: 'ECONNRESET',
      isAxiosError: true,
    }
    const cleaned = sanitizeFailure(raw, FAKE_CREDENTIALS)
    expect(cleaned).toMatchObject({ code: 'ECONNRESET', kind: 'other' })
    expect(asText(cleaned)).not.toContain(FAKE_CREDENTIALS.apiKey)

    const body = sanitizeFailure({ code: '50111', msg: `Invalid key ${FAKE_CREDENTIALS.apiKey}` }, FAKE_CREDENTIALS)
    expect(body).toMatchObject({ code: '50111', kind: 'auth' })
    expect(asText(body)).not.toContain(FAKE_CREDENTIALS.apiKey)

    expect(sanitizeFailure(`oops ${FAKE_CREDENTIALS.passphrase}`, FAKE_CREDENTIALS).message).not.toContain(
      FAKE_CREDENTIALS.passphrase,
    )
    expect(sanitizeFailure(undefined, FAKE_CREDENTIALS)).toBeInstanceOf(OkxApiError)
  })
})
