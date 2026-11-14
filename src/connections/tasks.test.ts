// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import * as chat from './builtin-chat'
import { localService } from './local-service'
import { createTasksClient, parseRun, parseTask, startRunHost } from './tasks'

// 无人值守任务的前端这一头（#1915 第五刀）：响应解析（缺上限不认，不编）、客户端请求、运行宿主只执行一次且带 unattended。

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
    expect(await client.list()).toEqual({ tasks: [], runs: [] })
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/tasks')
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    const offline = createTasksClient(async () => null, fetchImpl)
    expect(await offline.list()).toBeNull()
    expect(await offline.stop('r')).toEqual({ ok: false, status: 0 })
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
    const stop = startRunHost({ pending: async () => pending, toolResult } as never, 10)
    await vi.waitFor(() => expect(toolResult).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 60))
    stop()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith('a/b', 'watchlist', [{ type: 'clear' }], { unattended: true })
    expect(toolResult).toHaveBeenCalledWith('r', 'c1', { text: 'ok', isError: false })
  })
})
