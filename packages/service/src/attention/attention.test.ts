// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createState, DEFAULT_PARAMS, nudge, observeInterrupt, observeOutcome } from '@katanaview/attention'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { mainOnly } from '../monitor/route.ts'
import type { MonitorService } from '../monitor/service.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createActivityTracker } from './context.ts'
import { sessionOfVenues } from './session.ts'
import { createAttentionStore, LOG_MAX_ROWS, STATE_DEBOUNCE_MS } from './store.ts'

// 注意力路由在服务里的几块：用户状态（上报与 5 分钟没报算 away）、交易时段、状态与决策日志的落盘、POST /attention/context。

const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kc-attention-'))
  dirs.push(dir)
  return dir
}
const running: Service[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('用户状态', () => {
  it('从没报过是 away；报了就是报的那个；超过 5 分钟没更新回到 away，刚好 5 分钟还算', () => {
    let now = 1_000_000
    const tracker = createActivityTracker(() => now)
    expect(tracker.current()).toBe('away')
    tracker.report('ordering')
    expect(tracker.current()).toBe('ordering')
    now += 5 * 60_000
    expect(tracker.current()).toBe('ordering')
    now += 1
    expect(tracker.current()).toBe('away')
    tracker.report('idle')
    expect(tracker.current()).toBe('idle')
  })
})

describe('交易时段', () => {
  // 2026-11-23 周一，上海时间。
  const at = (hhmm: string, day = 23) => Date.parse(`2026-11-${day}T${hhmm}:00+08:00`)

  it('没有 A 股连接：一直 intraday（加密货币一直在交易），深夜也是', () => {
    expect(sessionOfVenues(['OKX', 'BINANCE'], at('03:00'))).toBe('intraday')
    expect(sessionOfVenues([], at('03:00'))).toBe('intraday')
  })

  it('有 A 股连接：集合竞价 open，连续竞价 intraday，收盘集合竞价 close，午休、盘后、夜里、周末 closed', () => {
    const venues = ['OKX', 'XSHG']
    expect(sessionOfVenues(venues, at('09:20'))).toBe('open')
    expect(sessionOfVenues(venues, at('10:00'))).toBe('intraday')
    expect(sessionOfVenues(venues, at('12:00'))).toBe('closed')
    expect(sessionOfVenues(venues, at('14:58'))).toBe('close')
    expect(sessionOfVenues(venues, at('15:10'))).toBe('closed')
    expect(sessionOfVenues(venues, at('21:00'))).toBe('closed')
    expect(sessionOfVenues(venues, at('10:00', 21))).toBe('closed')
    expect(sessionOfVenues(['xshe'], at('10:00'))).toBe('intraday')
  })
})

describe('状态与决策日志落盘', () => {
  const never = () => () => {}

  it('状态写盘再读回，前后一样（含打断、一键反馈、隐式反馈、已升起的门槛价）', () => {
    const dir = tempDir()
    const timers: (() => void)[] = []
    const first = createAttentionStore({ dir, after: (_ms, run) => (timers.push(run), () => {}) })
    let state = createState(DEFAULT_PARAMS)
    state = observeInterrupt(state, { session: 'intraday', activity: 'idle', now: 5 }, 5)
    state = nudge(state, 'alert.price', 'less')
    state = observeOutcome(state, 'alert.price', 'intraday:idle', 1)
    state = { ...state, lambda: { ...state.lambda, intraday: 1.5 } }
    first.update(state)
    expect(timers).toHaveLength(1) // 防抖：再改一次不会再起一个定时器
    first.update(state)
    expect(timers).toHaveLength(1)
    timers[0]!()
    const second = createAttentionStore({ dir, after: never })
    expect(second.state()).toEqual(state)
    expect(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf-8'))).toEqual(JSON.parse(JSON.stringify(state)))
  })

  it('防抖的间隔是起步值；关服务时没写的状态会立刻写掉', () => {
    const dir = tempDir()
    const delays: number[] = []
    const store = createAttentionStore({ dir, after: (ms) => (delays.push(ms), () => {}) })
    const state = nudge(createState(DEFAULT_PARAMS), 'x', 'more')
    store.update(state)
    expect(delays).toEqual([STATE_DEBOUNCE_MS])
    store.close()
    expect(createAttentionStore({ dir, after: never }).state()).toEqual(state)
  })

  it('persist 为 false 只改内存，不写盘', () => {
    const dir = tempDir()
    const store = createAttentionStore({ dir, after: never })
    store.update(nudge(createState(DEFAULT_PARAMS), 'x', 'more'), false)
    store.close()
    expect(createAttentionStore({ dir, after: never }).state()).toEqual(createState(DEFAULT_PARAMS))
  })

  it('状态文件坏了或形状不对：从头开始并记日志，不带着坏数据', () => {
    const dir = tempDir()
    const logged: string[] = []
    writeFileSync(join(dir, 'state.json'), '{"lambda":{"intraday":-3},"interrupts":[]}')
    const store = createAttentionStore({ dir, after: never, log: (message) => logged.push(message) })
    expect(store.state()).toEqual(createState(DEFAULT_PARAMS))
    expect(logged).toHaveLength(1)
    writeFileSync(join(dir, 'state.json'), '{not json')
    expect(createAttentionStore({ dir, after: never, log: () => {} }).state()).toEqual(createState(DEFAULT_PARAMS))
  })

  it('决策日志一行一条，超过上限滚掉最旧的，重开后接着数', () => {
    const dir = tempDir()
    const row = (n: number) => ({ at: n }) as never
    const store = createAttentionStore({ dir, after: never, logMaxRows: 3 })
    for (let n = 1; n <= 5; n += 1) store.append(row(n))
    const read = () =>
      readFileSync(join(dir, 'log.jsonl'), 'utf-8')
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { at: number }).at)
    expect(read()).toEqual([3, 4, 5])
    const reopened = createAttentionStore({ dir, after: never, logMaxRows: 3 })
    reopened.append(row(6))
    expect(read()).toEqual([4, 5, 6])
    expect(LOG_MAX_ROWS).toBeGreaterThan(0)
  })

  it('写不进盘：不抛，只记日志，内存里的状态照用', () => {
    const dir = tempDir()
    const blocker = join(dir, 'file')
    writeFileSync(blocker, 'x')
    const logged: string[] = []
    const store = createAttentionStore({
      dir: join(blocker, 'attention'),
      after: never,
      log: (message) => logged.push(message),
    })
    const state = nudge(createState(DEFAULT_PARAMS), 'x', 'less')
    expect(() => {
      store.update(state)
      store.append({ at: 1 } as never)
      store.flush()
    }).not.toThrow()
    expect(store.state()).toEqual(state)
    expect(logged.length).toBeGreaterThanOrEqual(2)
  })
})

describe('POST /attention/context', () => {
  const ORIGIN = 'katana://app'
  const TOKEN = generateToken()

  async function start() {
    let now = 1_000_000
    const tracker = createActivityTracker(() => now)
    const fake = { attention: { report: tracker.report } } as unknown as MonitorService
    const service = createService({
      token: TOKEN,
      allowedOrigins: [ORIGIN],
      version: 't',
      monitor: mainOnly(fake),
    })
    running.push(service)
    const port = await service.listen()
    const call = async (body: unknown, method = 'POST', path = '/attention/context') => {
      const reply = await send({
        port,
        path,
        method,
        headers: { ...goodHeaders(port, ORIGIN, TOKEN), 'content-type': 'application/json' },
        ...(method === 'GET' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      })
      return { status: reply.status, json: reply.body ? (JSON.parse(reply.body) as Record<string, unknown>) : null }
    }
    return { call, tracker, advance: (ms: number) => (now += ms) }
  }

  it('上报能改 activity；超过 5 分钟没报就是 away', async () => {
    const { call, tracker, advance } = await start()
    expect(tracker.current()).toBe('away')
    expect(await call({ activity: 'ordering' })).toMatchObject({ status: 200, json: { ok: true } })
    expect(tracker.current()).toBe('ordering')
    expect((await call({ activity: 'background' })).status).toBe(200)
    expect(tracker.current()).toBe('background')
    advance(5 * 60_000 + 1)
    expect(tracker.current()).toBe('away')
  })

  it('away 与不认得的状态、坏请求体、别的方法与路径都拒绝，状态不动', async () => {
    const { call, tracker } = await start()
    await call({ activity: 'active' })
    expect((await call({ activity: 'away' })).status).toBe(400)
    expect((await call({ activity: 'dancing' })).status).toBe(400)
    expect((await call({})).status).toBe(400)
    expect((await call('{not json')).status).toBeGreaterThanOrEqual(400)
    expect((await call({ activity: 'idle' }, 'GET')).status).toBe(405)
    expect((await call({ activity: 'idle' }, 'POST', '/attention/other')).status).toBe(404)
    expect(tracker.current()).toBe('active')
  })

  it('没有监控服务的运行（测试车道）是 404', async () => {
    const bare = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: 't' })
    running.push(bare)
    const port = await bare.listen()
    const reply = await send({
      port,
      path: '/attention/context',
      method: 'POST',
      headers: { ...goodHeaders(port, ORIGIN, TOKEN), 'content-type': 'application/json' },
      body: JSON.stringify({ activity: 'idle' }),
    })
    expect(reply.status).toBe(404)
  })
})
