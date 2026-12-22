// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import * as chat from '../agent/builtin-chat'
import { localService } from '../service/local-service'
import { createTasksClient, parseRun, parseTask, startRunHost } from './tasks'

// 无人值守任务的前端这一头（#1915 第五刀）：响应解析（缺上限不认，不编）、客户端请求、运行宿主按身份执行、只执行一次。

const ENDPOINT = { url: 'http://127.0.0.1:9', token: 'tok' }
const CAPS = { maxSteps: 2, maxTokens: 9, maxDurationSec: 3 }

describe('解析', () => {
  it('任务没有上限三项就不认；坏的运行跳过', () => {
    const good = { id: 't', name: 'n', caps: CAPS, trigger: { kind: 'manual' } }
    expect(parseTask(good)).toMatchObject({ id: 't', writes: false, missed: 'skip', enabled: true })
    expect(parseTask({ ...good, caps: { maxSteps: 1 } })).toBeNull()
    expect(parseTask({ ...good, trigger: null })).toBeNull()
    expect(parseRun({ id: 'r', taskId: 't', status: 'weird', caps: CAPS })).toBeNull()
    expect(parseRun({ id: 'r', taskId: 't', status: 'stopped', caps: CAPS, stop: { code: 'maxSteps' } })).toMatchObject(
      {
        status: 'stopped',
        stop: { code: 'maxSteps' },
      },
    )
  })
})

describe('客户端', () => {
  it('请求带 token；没连服务读是 null、发是 status 0', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ tasks: [], runs: [] }))
    }
    const client = createTasksClient(async () => ENDPOINT, fetchImpl)
    expect(await client.list()).toEqual({ tasks: [], runs: [], channels: [], pushAvailable: false })
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/tasks')
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    const offline = createTasksClient(async () => null, fetchImpl)
    expect(await offline.list()).toBeNull()
    expect(await offline.stop('r')).toEqual({ ok: false, status: 0 })
  })
})

describe('运行宿主', () => {
  afterEach(() => vi.restoreAllMocks())

  // 「功能不在就会失败」：去掉 unattended、身份或 handled 去重，下面几项断言立刻红。
  it('取走服务等着的调用，按调用带的身份与 unattended 执行，结果交回；同一个调用只执行一次', async () => {
    vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    const run = vi.fn(async () => ({ text: 'ok', isError: false }))
    vi.spyOn(chat, 'getBuiltinToolHost').mockReturnValue({ run, specs: () => [], allSpecs: () => [] } as never)
    const calls = [
      {
        callId: 'c1',
        caller: { kind: 'builtin', name: 'a/b' },
        name: 'watchlist',
        args: { args: [{ type: 'clear' }] },
        unattended: true,
      },
      {
        callId: 'c2',
        caller: { kind: 'cli', name: 'claude-code' },
        name: 'describe',
        args: { args: [] },
        unattended: false,
      },
    ]
    const pageCallResult = vi.fn(async () => ({ status: 200 }))
    const pageCallBegin = vi.fn(async (_id: string) => true)
    const publishTools = vi.fn(async () => ({ status: 200 }))
    const stop = startRunHost(
      { pageCalls: async () => calls, pageCallBegin, pageCallResult, publishTools } as never,
      10,
    )
    await vi.waitFor(() => expect(pageCallResult).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve, 60))
    stop()
    expect(run).toHaveBeenCalledTimes(2)
    expect(pageCallBegin.mock.calls.map(([id]) => id)).toEqual(['c1', 'c2'])
    expect(run).toHaveBeenCalledWith({ kind: 'builtin', name: 'a/b' }, 'watchlist', [{ type: 'clear' }], {
      unattended: true,
    })
    expect(run).toHaveBeenCalledWith({ kind: 'cli', name: 'claude-code' }, 'describe', [], { unattended: false })
    expect(pageCallResult).toHaveBeenCalledWith('c1', { text: 'ok', isError: false })
    expect(pageCallResult).toHaveBeenCalledWith('c2', { text: 'ok', isError: false })
    // 工具说明交给服务一次（同一次服务不重复交）
    expect(publishTools).toHaveBeenCalledTimes(1)
  })

  // 「功能不在就会失败」：去掉 begin 这一问，调用超时后页面仍会执行，下面 run 就会被调到。
  it('服务说这个调用已经没了（begin 回不行：超时或被取消）：不执行、不交结果', async () => {
    vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    const run = vi.fn(async () => ({ text: 'ok', isError: false }))
    vi.spyOn(chat, 'getBuiltinToolHost').mockReturnValue({ run, specs: () => [], allSpecs: () => [] } as never)
    const calls = [
      { callId: 'gone', caller: { kind: 'cli', name: 'a' }, name: 'addPanel', args: {}, unattended: false },
    ]
    const pageCallBegin = vi.fn(async () => false)
    const pageCallResult = vi.fn(async () => ({ status: 200 }))
    const stop = startRunHost(
      {
        pageCalls: async () => calls,
        pageCallBegin,
        pageCallResult,
        publishTools: async () => ({ status: 200 }),
      } as never,
      10,
    )
    await vi.waitFor(() => expect(pageCallBegin).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 60))
    stop()
    expect(pageCallBegin).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
    expect(pageCallResult).not.toHaveBeenCalled()
  })

  // 「功能不在就会失败」：执行抛错若跳出整轮，c1 已 begin 却没有结果，同批的 c2 也不再执行（服务已把整批标为取走）。
  it('一个调用执行时抛错：交回错误结果，同批后面的调用照常执行', async () => {
    vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    const run = vi.fn(async (caller: { name: string }) => {
      if (caller.name === 'boom') throw new Error('too many agents')
      return { text: 'ok', isError: false }
    })
    vi.spyOn(chat, 'getBuiltinToolHost').mockReturnValue({ run, specs: () => [], allSpecs: () => [] } as never)
    const calls = [
      { callId: 'c1', caller: { kind: 'cli', name: 'boom' }, name: 'describe', args: { args: [] }, unattended: false },
      { callId: 'c2', caller: { kind: 'cli', name: 'fine' }, name: 'describe', args: { args: [] }, unattended: false },
    ]
    const pageCallResult = vi.fn(async () => ({ status: 200 }))
    const stop = startRunHost(
      {
        pageCalls: async () => calls,
        pageCallBegin: async () => true,
        pageCallResult,
        publishTools: async () => ({ status: 200 }),
      } as never,
      10,
    )
    await vi.waitFor(() => expect(pageCallResult).toHaveBeenCalledTimes(2))
    stop()
    expect(pageCallResult).toHaveBeenCalledWith('c1', { text: 'too many agents', isError: true })
    expect(pageCallResult).toHaveBeenCalledWith('c2', { text: 'ok', isError: false })
  })

  // 「功能不在就会失败」：不重交的话，begin 过的调用交不回就一直挂到调用方超时。
  it.each([
    ['没连上', null, 2],
    ['5xx', { status: 503 }, 2],
    ['404（调用已经没了）', { status: 404 }, 1],
  ])('交回结果失败（%s）：没连上与 5xx 再交一次，404 不重交', async (_label, first, times) => {
    vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    const run = vi.fn(async () => ({ text: 'ok', isError: false }))
    vi.spyOn(chat, 'getBuiltinToolHost').mockReturnValue({ run, specs: () => [], allSpecs: () => [] } as never)
    const calls = [{ callId: 'c1', caller: { kind: 'cli', name: 'a' }, name: 'describe', args: {}, unattended: false }]
    const pageCallResult = vi.fn().mockResolvedValueOnce(first).mockResolvedValue({ status: 200 })
    const stop = startRunHost(
      {
        pageCalls: async () => calls,
        pageCallBegin: async () => true,
        pageCallResult,
        publishTools: async () => ({ status: 200 }),
      } as never,
      10,
    )
    await vi.waitFor(() => expect(pageCallResult).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 60))
    stop()
    expect(pageCallResult).toHaveBeenCalledTimes(times)
  })

  // 2xx 与 404（老服务没有这个接口）记为已交；400（形状不对）、5xx、没连上下一轮重交。
  it.each([200, 404])('工具说明交给服务回 %i：记为已交，不重复交', async (status) => {
    vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    vi.spyOn(chat, 'getBuiltinToolHost').mockReturnValue({
      run: vi.fn(),
      specs: () => [],
      allSpecs: () => [{ name: 'describe', description: 'v1', inputSchema: {} }],
    } as never)
    const publishTools = vi.fn(async () => ({ status }))
    const stop = startRunHost({ pageCalls: async () => [], pageCallResult: vi.fn(), publishTools } as never, 10)
    await vi.waitFor(() => expect(publishTools).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 80))
    stop()
    expect(publishTools).toHaveBeenCalledTimes(1)
  })

  it.each([400, 500])('工具说明交给服务回 %i：没记为已交，下一轮重交', async (status) => {
    vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    vi.spyOn(chat, 'getBuiltinToolHost').mockReturnValue({
      run: vi.fn(),
      specs: () => [],
      allSpecs: () => [{ name: 'describe', description: 'v1', inputSchema: {} }],
    } as never)
    const publishTools = vi.fn(async () => ({ status }))
    const stop = startRunHost({ pageCalls: async () => [], pageCallResult: vi.fn(), publishTools } as never, 10)
    await vi.waitFor(() => expect(publishTools.mock.calls.length).toBeGreaterThanOrEqual(3))
    stop()
  })

  it('工具说明变了（页面换了版本）就重交；没变不重复交', async () => {
    vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    let specs = [{ name: 'describe', description: 'v1', inputSchema: {} }]
    vi.spyOn(chat, 'getBuiltinToolHost').mockReturnValue({
      run: vi.fn(),
      specs: () => [],
      allSpecs: () => specs,
    } as never)
    const publishTools = vi.fn(async () => ({ status: 200 }))
    const stop = startRunHost({ pageCalls: async () => [], pageCallResult: vi.fn(), publishTools } as never, 10)
    await vi.waitFor(() => expect(publishTools).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(publishTools).toHaveBeenCalledTimes(1)
    specs = [{ name: 'describe', description: 'v2', inputSchema: {} }]
    await vi.waitFor(() => expect(publishTools).toHaveBeenCalledTimes(2))
    stop()
    expect(publishTools).toHaveBeenLastCalledWith(specs)
  })

  it('客户端取调用读 /page-calls，认身份；交结果走 /page-calls/<id>/result', async () => {
    const seen: { url: string; method: string | undefined; body: unknown }[] = []
    const fetchImpl = async (url: string, init: RequestInit = {}) => {
      seen.push({ url, method: init.method, body: init.body })
      return new Response(
        JSON.stringify({
          calls: [
            {
              callId: 'x',
              identity: { kind: 'cli', name: 'codex' },
              name: 'describe',
              arguments: { args: [] },
              unattended: false,
            },
            { callId: 'y', identity: { kind: 'weird', name: 'n' }, name: 'describe', arguments: {}, unattended: false },
          ],
        }),
      )
    }
    const client = createTasksClient(async () => ENDPOINT, fetchImpl)
    expect(await client.pageCalls()).toEqual([
      { callId: 'x', caller: { kind: 'cli', name: 'codex' }, name: 'describe', args: { args: [] }, unattended: false },
    ])
    await client.pageCallResult('x', { text: 't', isError: true })
    expect(seen[0]?.url).toBe('http://127.0.0.1:9/page-calls')
    expect(seen[1]).toMatchObject({ url: 'http://127.0.0.1:9/page-calls/x/result', method: 'POST' })
    expect(JSON.parse(String(seen[1]!.body))).toEqual({ text: 't', isError: true })
    // begin：服务回 200 才是 true，回 404 与没连上都是 false
    expect(await client.pageCallBegin('x')).toBe(true)
    expect(seen[2]).toMatchObject({ url: 'http://127.0.0.1:9/page-calls/x/begin', method: 'POST' })
    const notFound = createTasksClient(
      async () => ENDPOINT,
      async () => new Response('{}', { status: 404 }),
    )
    expect(await notFound.pageCallBegin('x')).toBe(false)
    expect(await createTasksClient(async () => null, fetch).pageCallBegin('x')).toBe(false)
  })
})
