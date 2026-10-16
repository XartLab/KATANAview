import { describe, expect, it } from 'vite-plus/test'
import { createAccess, generateToken, MIN_TOKEN_LENGTH, type AccessRequest } from './access.ts'

const TOKEN = generateToken()
const ORIGIN = 'katana://app'
const PORT = 51234

const access = createAccess({ token: TOKEN, allowedOrigins: [ORIGIN, 'http://localhost:5173'] })

/** 一个本来该放行的请求，每个用例改坏其中一项。 */
const good = (patch: Partial<AccessRequest> = {}): AccessRequest => ({
  method: 'GET',
  host: `127.0.0.1:${PORT}`,
  origin: ORIGIN,
  authorization: `Bearer ${TOKEN}`,
  ...patch,
})

describe('本机服务的访问控制', () => {
  it('Host、Origin、token 都对才放行', () => {
    expect(access.check(good(), PORT)).toEqual({ ok: true, preflight: false })
    expect(access.check(good({ origin: 'http://localhost:5173' }), PORT)).toEqual({ ok: true, preflight: false })
  })

  it('Host 不是 127.0.0.1:<实际端口>就拒：域名（DNS 重绑定）、localhost、别的端口、没有 Host', () => {
    for (const host of [
      'evil.example:51234',
      'localhost:51234',
      '127.0.0.1:51235',
      '127.0.0.1',
      '[::1]:51234',
      undefined,
    ])
      expect(access.check(good({ host }), PORT)).toEqual({ ok: false, status: 403, reason: 'host' })
  })

  it('Origin 不在清单里就拒：别的来源、前缀相同的来源、null、没有 Origin', () => {
    for (const origin of [
      'http://evil.example',
      'http://localhost:5173.evil.example',
      'katana://app/',
      'katana://other',
      'null',
      '',
      undefined,
    ])
      expect(access.check(good({ origin }), PORT)).toEqual({ ok: false, status: 403, reason: 'origin' })
  })

  it('token 不对就拒：没带、空的、错的、多一位、少一位、不是 Bearer', () => {
    for (const authorization of [
      undefined,
      '',
      'Bearer ',
      'Bearer wrong',
      `Bearer ${TOKEN}x`,
      `Bearer ${TOKEN.slice(1)}`,
      TOKEN,
      `Basic ${TOKEN}`,
    ])
      expect(access.check(good({ authorization }), PORT)).toEqual({ ok: false, status: 401, reason: 'token' })
  })

  it('先查 Host，再查 Origin，最后才是 token：前面的关没过，不泄露后面的结果', () => {
    expect(access.check(good({ host: 'x', origin: 'x', authorization: undefined }), PORT)).toMatchObject({
      reason: 'host',
    })
    expect(access.check(good({ origin: 'x', authorization: undefined }), PORT)).toMatchObject({ reason: 'origin' })
  })

  it('预检（OPTIONS）带不了凭据，只过 Host 与 Origin 两关', () => {
    expect(access.check(good({ method: 'OPTIONS', authorization: undefined }), PORT)).toEqual({
      ok: true,
      preflight: true,
    })
    expect(access.check(good({ method: 'OPTIONS', origin: 'http://evil.example' }), PORT)).toMatchObject({ ok: false })
    expect(access.check(good({ method: 'OPTIONS', host: 'evil.example' }), PORT)).toMatchObject({ ok: false })
  })

  it('配置不合格就不让建：token 太短、没有来源、来源写得不规矩', () => {
    expect(() => createAccess({ token: 'a'.repeat(MIN_TOKEN_LENGTH - 1), allowedOrigins: [ORIGIN] })).toThrow(
      'token 太短',
    )
    expect(() => createAccess({ token: TOKEN, allowedOrigins: [] })).toThrow('不能为空')
    for (const origin of [
      '*',
      'null',
      'katana://app/',
      'http://localhost:5173/x',
      'http://*.example',
      'localhost:5173',
      '',
    ])
      expect(() => createAccess({ token: TOKEN, allowedOrigins: [origin] }), origin).toThrow('不是合法的来源')
  })

  it('token 每次不同、长度够', () => {
    const tokens = new Set(Array.from({ length: 50 }, generateToken))
    expect(tokens.size).toBe(50)
    for (const token of tokens) expect(token.length).toBeGreaterThanOrEqual(MIN_TOKEN_LENGTH)
  })
})
