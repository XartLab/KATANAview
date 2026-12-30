// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { newConnection, newPublicConnection } from './connection'
import { createConnectionVault, deleteConnection, saveConnection } from './connection-vault'

const endpoint = { url: 'http://127.0.0.1:1', token: 'tok' }
const secrets = { apiKey: 'KEY-123', apiSecret: 'SECRET-456', passphrase: 'PASS-789' }
const okx = newConnection({ id: 'c1', provider: 'okx', env: 'demo' })

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }))

describe('连接的保险箱调用', () => {
  it('BIT 测试和保存提交相同的 API 模式与公开字段；UTA 不得带入残留的 Access Token', async () => {
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => reply(200, { ok: true, warnings: [] }))
    const vault = createConnectionVault(endpoint, fetchImpl as unknown as typeof fetch)
    for (const bitApi of ['securities', 'uta']) {
      fetchImpl.mockClear()
      const fields = { bitApi, symbols: 'AAPL.US,MSFT.US' }
      const bit = newConnection({ id: 'bit1', provider: 'bit', fields })
      expect(bit.env).toBe('live')
      expect(bit.autoConnect).toBe(false)
      await vault.validate(bit, secrets)
      const result = await saveConnection(vault, bit, secrets, () => {})
      expect(result.ok).toBe(true)
      expect(JSON.stringify(result)).not.toContain('SECRET-456')
      expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
        endpoint.url + '/connections/validate',
        endpoint.url + '/connections/bit1',
      ])
      for (const [, init] of fetchImpl.mock.calls) {
        expect(JSON.parse(init?.body as string)).toEqual({
          provider: 'bit',
          env: 'live',
          ...fields,
          apiKey: secrets.apiKey,
          apiSecret: secrets.apiSecret,
          passphrase: bitApi === 'uta' ? '' : secrets.passphrase,
        })
      }
    }
  })

  it('保存：PUT /connections/<id>，请求体带提供方、环境和三段密钥，Authorization 是服务的 token', async () => {
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) =>
      reply(200, { connection: {}, warnings: ['key 有交易权限'] }),
    )
    const vault = createConnectionVault(endpoint, fetchImpl as unknown as typeof fetch)
    expect(await vault.save(okx, secrets)).toEqual({ ok: true, warnings: ['key 有交易权限'] })
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe('http://127.0.0.1:1/connections/c1')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(init?.body as string)).toEqual({ provider: 'okx', env: 'demo', ...secrets })
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok')
  })

  it.each(['service.okx.readOnlyNote', 'service.exchange.readOnlyNote'])(
    '只能看的那句由行里说，不重复：%s',
    async (id) => {
      const answer = () => reply(200, { warnings: [{ id, message: '只能看，不能下单' }] })
      const vault = createConnectionVault(endpoint, answer as unknown as typeof fetch)
      expect(await vault.save(okx, secrets)).toEqual({ ok: true, warnings: [] })
    },
  )

  it('按提供方声明交字段：QMT 只有 command，不带 OKX 的三段密钥', async () => {
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => reply(200, { warnings: [] }))
    const vault = createConnectionVault(endpoint, fetchImpl as unknown as typeof fetch)
    const qmt = newConnection({ id: 'q1', provider: 'qmt' })
    await vault.save(qmt, { command: 'qmtcli', apiKey: 'stray' })
    expect(JSON.parse(fetchImpl.mock.calls[0]![1]?.body as string)).toEqual({
      provider: 'qmt',
      env: qmt.env,
      command: 'qmtcli',
    })
  })

  it('策略引擎：只填文件夹时可选项不交，服务用默认值；服务指回的字段原样给表单', async () => {
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) =>
      reply(422, { error: 'rejected', message: 'no scripts/katana.py', field: 'folder' }),
    )
    const vault = createConnectionVault(endpoint, fetchImpl as unknown as typeof fetch)
    const engine = newConnection({ id: 'e1', provider: 'engine' })
    const result = await vault.save(engine, { folder: 'D:/k-atana', config: '', python: '' })
    expect(JSON.parse(fetchImpl.mock.calls[0]![1]?.body as string)).toEqual({
      provider: 'engine',
      env: 'live',
      folder: 'D:/k-atana',
    })
    expect(result).toMatchObject({ ok: false, error: 'rejected', field: 'folder' })
  })

  it('验不过不存：服务回 422 的分类和原因原样给表单，连接不返回', async () => {
    const vault = createConnectionVault(endpoint, (() =>
      reply(422, { error: 'permission', message: '这把 key 没有读取权限' })) as unknown as typeof fetch)
    const outcome = await saveConnection(vault, okx, secrets)
    expect(outcome).toEqual({ ok: false, error: 'permission', message: '这把 key 没有读取权限' })
  })

  it('保存成功的连接默认是断开的；验证期间 onVerifying 为真，结束为假（出错也是）', async () => {
    const seen: boolean[] = []
    const ok = createConnectionVault(endpoint, (() => reply(200, { warnings: [] })) as unknown as typeof fetch)
    const outcome = await saveConnection(ok, { ...okx, on: true }, secrets, (v) => seen.push(v))
    expect(outcome).toMatchObject({ ok: true, connection: { on: false, manual: false } })
    const bad = createConnectionVault(endpoint, (() =>
      reply(409, { message: '保险箱用不了' })) as unknown as typeof fetch)
    await saveConnection(bad, okx, secrets, (v) => seen.push(v))
    expect(seen).toEqual([true, false, true, false])
  })

  it('公开行情那一条收到密钥：存不下就不报成功', async () => {
    const fetchImpl = vi.fn()
    const vault = createConnectionVault(endpoint, fetchImpl as unknown as typeof fetch)
    const open = newPublicConnection('okx')!
    expect(await saveConnection(vault, open, secrets)).toMatchObject({ ok: false, error: 'invalid' })
    expect(await saveConnection(vault, open, {})).toMatchObject({ ok: true })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('免 key 的连接不碰服务', async () => {
    const fetchImpl = vi.fn()
    const vault = createConnectionVault(endpoint, fetchImpl as unknown as typeof fetch)
    const open = newConnection({ id: 'binance-public', provider: 'binance' })
    expect(await saveConnection(vault, open, { apiKey: '', apiSecret: '', passphrase: '' })).toMatchObject({ ok: true })
    expect(await deleteConnection(vault, open)).toEqual({ ok: true })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('只验不存：POST /connections/validate；失败的分类原样带回', async () => {
    const vault = createConnectionVault(endpoint, (() =>
      reply(200, { ok: false, error: 'clock_skew', message: '本机时间对不上' })) as unknown as typeof fetch)
    expect(await vault.validate(okx, secrets)).toEqual({ ok: false, error: 'clock_skew', message: '本机时间对不上' })
  })

  it('连不上服务是 network；错误里没有密钥', async () => {
    const vault = createConnectionVault(endpoint, (() =>
      Promise.reject(new Error('boom KEY-123'))) as unknown as typeof fetch)
    const result = await vault.save(okx, secrets)
    expect(result).toMatchObject({ ok: false, error: 'network' })
    expect(JSON.stringify(result)).not.toContain('KEY-123')
  })

  it('删除：DELETE /connections/<id>，失败时连接留着（删除返回失败）', async () => {
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => reply(401, { error: 'unauthorized', message: 'no' }))
    const vault = createConnectionVault(endpoint, fetchImpl as unknown as typeof fetch)
    expect(await deleteConnection(vault, okx)).toMatchObject({ ok: false, error: 'unauthorized' })
    expect(fetchImpl.mock.calls[0]![1]?.method).toBe('DELETE')
  })

  it('列表：GET /connections，只认形状对的回答，没有密钥字段', async () => {
    const body = {
      vault: { state: 'ready' },
      connections: [
        {
          id: 'c1',
          stored: 'ok',
          active: true,
          connected: true,
          link: 'live',
          uid: '7700123456',
          warnings: ['有交易权限'],
          config: null,
        },
        {
          id: 'c2',
          stored: 'ok',
          active: false,
          connected: true,
          link: 'idle',
          uid: 7,
          warnings: [],
          capabilities: { account: { ok: true }, trading: { ok: false, reason: { code: 'error', text: '只读' } } },
        },
      ],
    }
    const vault = createConnectionVault(endpoint, (() => reply(200, body)) as unknown as typeof fetch)
    expect(await vault.list()).toEqual({
      ok: true,
      vault: { state: 'ready' },
      rows: [
        {
          id: 'c1',
          stored: 'ok',
          active: true,
          connected: true,
          link: 'live',
          uid: '7700123456',
          warnings: ['有交易权限'],
        },
        {
          id: 'c2',
          stored: 'ok',
          active: false,
          connected: true,
          link: 'idle',
          warnings: [],
          capabilities: { account: { ok: true }, trading: { ok: false, reason: { code: 'error', text: '只读' } } },
        },
      ],
    })
    const odd = createConnectionVault(endpoint, (() => reply(200, { vault: 1 })) as unknown as typeof fetch)
    expect(await odd.list()).toMatchObject({ ok: false })
  })
})
