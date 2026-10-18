import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { createLinkCore } from './link.ts'
import type { ClientFrame, ServerFrame } from './protocol.ts'
import { createRemoteSource, endReplay } from './remote.ts'
import { SIM1, sourceInfo } from './test-support.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup() {
  const sent: ClientFrame[] = []
  const core = createLinkCore((text) => sent.push(JSON.parse(text) as ClientFrame))
  core.up()
  const remote = createRemoteSource(core.link, sourceInfo())
  return {
    core,
    sent,
    receive: (frame: ServerFrame) => core.receive(JSON.stringify(frame)),
    query: (signal = new AbortController().signal) =>
      remote.feed.getTrades!({ symbol: SIM1, start: 0, end: 59_999, limit: 50_000, signal }),
  }
}

it('历史请求限流后等完整窗口，用相同范围重开；失败通道的片段不混入结果', async () => {
  const t = setup()
  const result = t.query().catch((error: unknown) => error)
  t.receive({ type: 'data', id: '1', body: ['旧片段'] })
  t.receive({ type: 'error', id: '1', code: 'rate_limited', message: '稍后再试' })
  await vi.advanceTimersByTimeAsync(999)
  expect(t.sent).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]).toEqual({ ...t.sent[0], id: '2' })
  t.receive({ type: 'data', id: '2', body: ['完整结果'] })
  t.receive({ type: 'done', id: '2' })
  expect(await result).toEqual(['完整结果'])
})

it('重开后仍限流：报错结束，不无限重试', async () => {
  const t = setup()
  const result = t.query().catch((error: unknown) => error)
  t.receive({ type: 'error', id: '1', code: 'rate_limited', message: '第一次' })
  await vi.advanceTimersByTimeAsync(1000)
  expect(t.sent).toHaveLength(2)
  t.receive({ type: 'error', id: '2', code: 'rate_limited', message: '仍然限流' })
  expect(await result).toMatchObject({ code: 'rate_limited', message: '仍然限流' })
  await vi.advanceTimersByTimeAsync(5000)
  expect(t.sent).toHaveLength(2)
})

it('等待限流窗口时取消：马上拒绝，之后不再发请求', async () => {
  const t = setup()
  const abort = new AbortController()
  const result = t.query(abort.signal).catch((error: unknown) => error)
  t.receive({ type: 'error', id: '1', code: 'rate_limited', message: '稍后再试' })
  const reason = new Error('换品种了')
  abort.abort(reason)
  expect(await result).toBe(reason)
  await vi.advanceTimersByTimeAsync(5000)
  expect(t.sent).toHaveLength(1)
})

it('历史请求的其他错误直接拒绝，不重开', async () => {
  const t = setup()
  const result = t.query().catch((error: unknown) => error)
  t.receive({ type: 'error', id: '1', code: 'source_error', message: '源出错' })
  expect(await result).toMatchObject({ code: 'source_error', message: '源出错' })
  await vi.advanceTimersByTimeAsync(5000)
  expect(t.sent).toHaveLength(1)
})

it('回放控制请求限流：直接拒绝，不自动重发控制命令', async () => {
  const t = setup()
  const result = endReplay(t.core.link, 1).catch((error: unknown) => error)
  t.receive({ type: 'error', id: '1', code: 'rate_limited', message: '稍后再试' })
  expect(await result).toMatchObject({ code: 'rate_limited' })
  await vi.advanceTimersByTimeAsync(5000)
  expect(t.sent).toHaveLength(1)
})
