// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import * as chat from './builtin-chat'
import { localService } from './local-service'
import { setDisplayZone } from '../time/current'
import { createTasksClient, createZoneSync, parseRun, parseTask, startRunHost } from './tasks'

// 无人值守任务的前端这一头（#1915 第五刀）：响应解析（缺上限不认，不编）、客户端请求、运行宿主只执行一次且带 unattended。

const ENDPOINT = { url: 'http://127.0.0.1:9', token: 'tok' }
const CAPS = { maxSteps: 2, maxTokens: 9, maxDurationSec: 3 }

describe('解析', () => {
  it('任务没有上限三项就不认；坏的运行跳过', () => {
    const good = { id: 't', name: 'n', caps: CAPS, trigger: { kind: 'manual' } }
    expect(parseTask(good)).toMatchObject({ id: 't', writes: false, missed: 'skip', enabled: true })
    expect(parseTask({ ...good, caps: { maxSteps: 1 } })).toBeNull()
    expect(parseTask({ ...good, trigger: null })).toBeNull()
    expect(parseTask(good)?.schedule).toBeNull()
    expect(
      parseTask({ ...good, schedule: { zone: 'Asia/Shanghai', source: 'fallback', unset: true } })?.schedule,
    ).toEqual({
      zone: 'Asia/Shanghai',
      source: 'fallback',
      unset: true,
    })
    expect(parseTask({ ...good, schedule: { zone: 'Asia/Shanghai', source: 'weird' } })?.schedule).toBeNull()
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
    expect(await client.list()).toEqual({ tasks: [], runs: [], zone: null })
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/tasks')
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    const offline = createTasksClient(async () => null, fetchImpl)
    expect(await offline.list()).toBeNull()
    expect(await offline.stop('r')).toEqual({ ok: false, status: 0 })
  })
})

describe('显示时区交给服务（#2220）', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    setDisplayZone('local')
  })

  const okZone = { ok: true, value: 'x' } as const
  it('连上服务就交一次；显示时区改了、服务换了再交；没变不重复交', async () => {
    const endpoint = vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    const setZone = vi.fn(async (_zone: string) => okZone)
    const sync = createZoneSync({ setZone } as never)
    setDisplayZone('Europe/London')
    await sync()
    await sync()
    expect(setZone.mock.calls).toEqual([['Europe/London']])
    setDisplayZone('utc')
    await sync()
    expect(setZone.mock.calls.at(-1)).toEqual(['UTC'])
    endpoint.mockReturnValue({ url: 'http://127.0.0.1:10', token: 'tok2' })
    await sync()
    expect(setZone).toHaveBeenCalledTimes(3)
    // 「本地」交的是这台电脑的 IANA 名，不是字面的 local。
    setDisplayZone('local')
    await sync()
    expect(setZone.mock.calls.at(-1)![0]).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone)
  })

  it('没连上服务不交；没交成（status 0）下次再试，服务说不认（400）不每秒重试', async () => {
    const endpoint = vi.spyOn(localService, 'endpoint').mockReturnValue(null)
    const results = [
      { ok: false, status: 0 },
      { ok: true, value: 'x' },
    ] as const
    const setZone = vi.fn(async (_zone: string) => results[Math.min(setZone.mock.calls.length - 1, 1)]!)
    const sync = createZoneSync({ setZone } as never)
    setDisplayZone('Asia/Tokyo')
    await sync()
    expect(setZone).not.toHaveBeenCalled()
    endpoint.mockReturnValue(ENDPOINT)
    await sync()
    await sync()
    await sync()
    expect(setZone).toHaveBeenCalledTimes(2)

    const refused = vi.fn(async (_zone: string) => ({ ok: false, status: 400 }) as const)
    const again = createZoneSync({ setZone: refused } as never)
    await again()
    await again()
    expect(refused).toHaveBeenCalledTimes(1)
  })
})

describe('运行宿主', () => {
  afterEach(() => vi.restoreAllMocks())

  // 「功能不在就会失败」：去掉 unattended 或者 handled 去重，下面两项断言立刻红。
  it('取走服务等着的调用，带 unattended 执行，结果交回；同一个调用只执行一次', async () => {
    vi.spyOn(localService, 'endpoint').mockReturnValue(ENDPOINT)
    const run = vi.fn(async () => ({ text: 'ok', isError: false }))
    vi.spyOn(chat, 'getBuiltinToolHost').mockReturnValue({ run, specs: () => [] } as never)
    const pending = [{ runId: 'r', callId: 'c1', agent: 'a/b', name: 'watchlist', args: { args: [{ type: 'clear' }] } }]
    const toolResult = vi.fn(async () => null)
    const setZone = vi.fn(async () => ({ ok: true }))
    const stop = startRunHost({ pending: async () => pending, toolResult, setZone } as never, 10)
    await vi.waitFor(() => expect(toolResult).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 60))
    stop()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith('a/b', 'watchlist', [{ type: 'clear' }], { unattended: true })
    expect(toolResult).toHaveBeenCalledWith('r', 'c1', { text: 'ok', isError: false })
  })
})
