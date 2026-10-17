import { describe, expect, it } from 'vite-plus/test'
import { generateToken } from './access.ts'
import { runChild, type ParentPort } from './child.ts'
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

  // #325：正式入口的数据源清单里有内置的币安公开行情，没有模拟市场（模拟市场只在开发入口）。
  it('服务里的数据源清单：有内置的币安，没有模拟市场；没人订阅时不会去连交易所', async () => {
    const { port, sent, emit } = fakePort()
    runChild(port, { exit: () => {} })
    const token = generateToken()
    emit({ type: 'init', token, allowedOrigins: ['katana://app'], version: '9' })
    await until(() => sent.length === 1)
    const { core, ws } = await connectLink((sent[0] as { port: number }).port, 'katana://app', token)
    const seen: string[] = []
    core.link.open(
      'sources.watch',
      {},
      { data: (payload) => void seen.push(JSON.stringify(payload)), status: () => {}, done: () => {}, error: () => {} },
    )
    await until(() => seen.length > 0)
    expect(seen.join()).toContain('"id":"binance"')
    expect(seen.join()).not.toContain('@sim')
    expect(seen.join()).not.toContain('"id":"sim"')
    ws.close()
    emit({ type: 'shutdown' })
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

  it('init 来了第二次：不再起第二个服务，报告并以 1 退出', async () => {
    const { port, sent, emit } = fakePort()
    const exits: number[] = []
    const reports: string[] = []
    runChild(port, { exit: (code) => void exits.push(code), report: (message) => void reports.push(message) })
    const init = { type: 'init', token: generateToken(), allowedOrigins: ['katana://app'], version: '1' }
    emit(init)
    await until(() => sent.length === 1)
    emit(init)
    await until(() => exits.length === 1)
    expect(exits).toEqual([1])
    expect(reports).toEqual(['重复收到 init'])
    expect(sent).toHaveLength(1)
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
