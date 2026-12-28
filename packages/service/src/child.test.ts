// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { generateToken } from './access.ts'
import { runChild, type ChildHooks, type ParentPort } from './child.ts'
import { connectLink, goodHeaders, send } from './test-support.ts'

/** 假的 parentPort：测试从外面 emit 消息，看它回了什么。 */
function fakePort() {
  let listener: ((event: { data: unknown }) => void) | null = null
  const sent: unknown[] = []
  const port: ParentPort = {
    on: (_event, next) => void (listener = next),
    postMessage: (message) => void sent.push(message),
  }
  return { port, sent, emit: (data: unknown) => listener?.({ data }) }
}

const until = async (check: () => boolean) => {
  for (let index = 0; index < 200 && !check(); index++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(check()).toBe(true)
}

describe('服务进程入口（utilityProcess 里的那一端）', () => {
  it('收到 init 就监听并回 ready 与端口；收到 shutdown 先关再退出', async () => {
    const { port, sent, emit } = fakePort()
    const exits: number[] = []
    runChild(port, { exit: (code) => void exits.push(code) })
    const token = generateToken()
    emit({ type: 'init', token, allowedOrigins: ['katana://app'], version: '9' })
    await until(() => sent.length === 1)
    const ready = sent[0] as { type: string; port: number }
    expect(ready.type).toBe('ready')
    const reply = await send({ port: ready.port, headers: goodHeaders(ready.port, 'katana://app', token) })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body).version).toBe('9')
    emit({ type: 'shutdown' })
    await until(() => exits.length === 1)
    expect(exits).toEqual([0])
    await expect(send({ port: ready.port, headers: goodHeaders(ready.port, 'katana://app', token) })).rejects.toThrow()
  })

  it('外壳交来的系统代理（init 里的、之后单独发的）就是「跟随系统」实际走的地方（#1609）', async () => {
    const { port, sent, emit } = fakePort()
    const exits: number[] = []
    runChild(port, { exit: (code) => void exits.push(code) })
    const token = generateToken()
    emit({ type: 'init', token, allowedOrigins: ['katana://app'], version: '9', systemProxy: 'http://127.0.0.1:7890' })
    await until(() => sent.length === 1)
    const ready = sent[0] as { port: number }
    const effective = async () => {
      const reply = await send({
        port: ready.port,
        path: '/network/proxy',
        headers: goodHeaders(ready.port, 'katana://app', token),
      })
      return (JSON.parse(reply.body) as { effective: unknown }).effective
    }
    expect(await effective()).toEqual({ source: 'system', scheme: 'http', host: '127.0.0.1', port: 7890 })
    emit({ type: 'system-proxy', url: 'socks5h://127.0.0.1:7891' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await effective()).toEqual({ source: 'system', scheme: 'socks5h', host: '127.0.0.1', port: 7891 })
    emit({ type: 'shutdown' })
    await until(() => exits.length === 1)
  })

  it('正式运行的数据源含 BIT 美股和 Alpaca，未配置时提示设置，不带模拟行情', async () => {
    const { port, sent, emit } = fakePort()
    const exits: number[] = []
    runChild(port, { exit: (code) => void exits.push(code) })
    const token = generateToken()
    emit({ type: 'init', token, allowedOrigins: ['katana://app'], version: '9' })
    await until(() => sent.length === 1)
    const ready = sent[0] as { port: number }
    const { ws, core } = await connectLink(ready.port, 'katana://app', token)
    const lists: { sources: { id: string; venues: string[] }[] }[] = []
    core.link.open(
      'sources.watch',
      {},
      { data: (body) => lists.push(body as (typeof lists)[number]), status: () => {}, done: () => {}, error: () => {} },
    )
    await until(() => lists.length === 1)
    expect(lists[0].sources.map((source) => `${source.id}/${source.venues.join()}`)).toEqual([
      'okx/OKX',
      'binance/BINANCE',
      'ashare/XSHG,XSHE,BJSE',
      'nasdaq/macro',
      'bit/BIT',
      'reference-us/XNAS,XNYS,XASE,ARCX,BATS,TXSE',
      'reference-hk/XHKG',
      'reference-fx/FX',
      'reference-us-yield/UST',
      'reference-cn-yield/CGB',
      'reference-us-bonds/UST',
      'reference-cn-bonds/CGB',
      // 美股 Alpaca 没配密钥也在清单里：状态是 needs_setup（#1995）
      'alpaca/XNAS,XNYS,ARCX,XASE,BATS',
    ])
    expect(lists[0].sources.find((source) => source.id === 'bit')).toMatchObject({ state: 'needs_setup' })
    ws.close()
    emit({ type: 'shutdown' })
    await until(() => exits.length === 1)
  })

  it('init 带着主密钥：保险箱可用，密钥配置接口读得到现状（没填），状态里没有主密钥（#405）', async () => {
    const { port, sent, emit } = fakePort()
    const exits: number[] = []
    runChild(port, { exit: (code) => void exits.push(code) })
    const token = generateToken()
    const directory = mkdtempSync(join(tmpdir(), 'katana-vault-'))
    const masterKey = randomBytes(32).toString('base64')
    try {
      emit({ type: 'init', token, allowedOrigins: ['katana://app'], version: '9', vault: { directory, masterKey } })
      await until(() => sent.length === 1)
      const ready = sent[0] as { port: number }
      const headers = goodHeaders(ready.port, 'katana://app', token)
      const reply = await send({ port: ready.port, path: '/connections', headers })
      expect(reply.status).toBe(200)
      expect(JSON.parse(reply.body)).toEqual({ vault: { state: 'ready' }, connections: [] })
      expect(reply.body).not.toContain(masterKey)
      emit({ type: 'shutdown' })
      await until(() => exits.length === 1)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('init 说钥匙串用不了（或根本没带保险箱）：密钥配置接口说不可用和原因，不会存明文（#405）', async () => {
    for (const vault of [
      { unavailable: { id: 'desktop.vault.keychainUnavailable', message: '系统钥匙串没有可用的加密' } },
      undefined,
    ]) {
      const { port, sent, emit } = fakePort()
      const exits: number[] = []
      runChild(port, { exit: (code) => void exits.push(code) })
      const token = generateToken()
      emit({ type: 'init', token, allowedOrigins: ['katana://app'], version: '9', ...(vault ? { vault } : {}) })
      await until(() => sent.length === 1)
      const ready = sent[0] as { port: number }
      const headers = { ...goodHeaders(ready.port, 'katana://app', token), 'content-type': 'application/json' }
      const status = await send({ port: ready.port, path: '/connections', headers })
      expect(JSON.parse(status.body)).toMatchObject({ vault: { state: 'unavailable' }, connections: [] })
      const put = await send({
        port: ready.port,
        path: '/connections/demo-main',
        method: 'PUT',
        headers,
        body: JSON.stringify({
          provider: 'okx',
          env: 'demo',
          apiKey: 'abcd-1234',
          apiSecret: 'SECRETSECRET01',
          passphrase: 'Pass-9999',
        }),
      })
      expect(put.status).toBe(409)
      expect(put.body).not.toContain('SECRETSECRET01')
      emit({ type: 'shutdown' })
      await until(() => exits.length === 1)
    }
  })

  it('认不得的消息：报告并以 1 退出，报告里没有 token', async () => {
    const { port, emit } = fakePort()
    const exits: number[] = []
    const reports: string[] = []
    runChild(port, { exit: (code) => void exits.push(code), report: (message) => void reports.push(message) })
    emit({ type: 'init', token: 'secret-secret-secret-secret-secret', allowedOrigins: 'oops', version: '1' })
    await until(() => exits.length === 1)
    expect(exits).toEqual([1])
    expect(reports.join('\n')).not.toContain('secret')
  })

  it('init 的 token 太短：起不来，以 1 退出', async () => {
    const { port, sent, emit } = fakePort()
    const exits: number[] = []
    runChild(port, { exit: (code) => void exits.push(code), report: () => {} })
    emit({ type: 'init', token: 'short', allowedOrigins: ['katana://app'], version: '1' })
    await until(() => exits.length === 1)
    expect(exits).toEqual([1])
    expect(sent).toEqual([])
  })

  // A 股异动源（#2236）盘中会把 A 股数据源建起来、向外取数，日序列存档的补报与取数失败都走同一个 report，结果就随跑的钟点与网络变。
  // 这两条都跟钟点和网络无关（production.ts 的 cnWatch）：一条把异动源的钟点钉在周六（盘外：不建数据源、不取数），一条把它关掉。
  // 盘后管道（#2998）开机补跑也会建 A 股数据源，两条都关掉它开机就起的调度（closePipelineAtStart: false）。
  // 反面（人工验过）：把钟点钉在交易日 10:00 而不关它，两条断言都红：出网取数、报告里多出补报与「cn watch: … 连不上」。
  const secondInit = async (production: ChildHooks['production']) => {
    const fetched: string[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = ((input: Parameters<typeof fetch>[0]) => {
      fetched.push(input instanceof Request ? input.url : input.toString())
      return Promise.reject(new Error('测试里不许出网'))
    }) as typeof fetch
    try {
      const { port, sent, emit } = fakePort()
      const exits: number[] = []
      const reports: string[] = []
      runChild(port, {
        exit: (code) => void exits.push(code),
        report: (message) => void reports.push(message),
        production,
      })
      const init = { type: 'init', token: generateToken(), allowedOrigins: ['katana://app'], version: '1' }
      emit(init)
      await until(() => sent.length === 1)
      emit(init)
      await until(() => exits.length === 1)
      expect(exits).toEqual([1])
      expect(reports).toEqual(['重复收到 init'])
      expect(sent).toHaveLength(1)
    } finally {
      globalThis.fetch = realFetch
    }
    expect(fetched).toEqual([])
  }

  it('init 来了第二次：不再起第二个服务，报告并以 1 退出（异动源的钟点在周六盘外）', async () => {
    await secondInit({ cnWatch: { now: () => Date.parse('2026-11-28T10:00:00+08:00') }, closePipelineAtStart: false })
  })

  it('同一条在异动源关着时：盘中也不向外取数，报告里只有这一条', async () => {
    await secondInit({ cnWatch: false, closePipelineAtStart: false })
  })

  it('还没 init 就收到 shutdown：直接以 0 退出', async () => {
    const { port, emit } = fakePort()
    const exits: number[] = []
    runChild(port, { exit: (code) => void exits.push(code) })
    emit({ type: 'shutdown' })
    await until(() => exits.length === 1)
    expect(exits).toEqual([0])
  })
})
