// SPDX-License-Identifier: AGPL-3.0-only
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import { HISTORY_MAX_AGE_MS, readingAt, segmentsOf } from '@katanaview/market/wire/engine-history'
import { bridgeFrame } from '../dev/fake-engine.ts'
import { createEngineHistory, type EngineHistoryRecorder } from './engine-history.ts'

const T0 = 1_790_000_000_000
let root: string
let dir: string
let now: number
const open: EngineHistoryRecorder[] = []

beforeEach(() => {
  vi.useFakeTimers()
  root = mkdtempSync(join(tmpdir(), 'engine-history-'))
  dir = join(root, 'engine-history')
  now = T0
})
afterEach(() => {
  for (const item of open.splice(0)) item.close()
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true })
})

type Patch = {
  state?: string
  can?: boolean
  reason?: string | null
  engine?: object
  extra?: object
  strategy?: object
}

/** 一个服务：自己推视图、自己走钟。 */
function start(fileBytes?: number) {
  let push: (view: EngineView) => void = () => {}
  let beat = 0
  const recorder = createEngineHistory({
    dir,
    now: () => now,
    watch: (listener) => {
      push = listener
      return () => {
        push = () => {}
      }
    },
    ...(fileBytes ? { fileBytes } : {}),
  })
  open.push(recorder)
  const view = (patch: Patch | null): EngineView => ({
    link: patch ? 'connected' : 'connecting',
    url: 'ws://127.0.0.1:1',
    budgets: {},
    receivedAt: patch ? now : null,
    snapshot: patch
      ? engineSnapshotSchema.parse(
          bridgeFrame({
            engine: {
              node: 'n',
              exec: 'sandbox',
              venue: 'OKX',
              state: 'running',
              ts: T0 + (beat += 1),
              ...patch.engine,
            },
            strategies: [
              {
                strategy_id: 'a',
                plan_id: null,
                instrument_id: 'BTC-USDT-SWAP.OKX',
                side: 'flat',
                state: 'RUNNING',
                done: false,
                entry_price: null,
                stop_price: null,
                extreme: null,
                errors: [],
                can_open: patch.can ?? true,
                blocked_reason: patch.reason ?? null,
                ...patch.strategy,
              },
            ],
            instances: [
              {
                id: 'a',
                catalog_id: 't',
                catalog_version: '1',
                account: 'OKX-001',
                symbols: ['BTC-USDT-SWAP.OKX'],
                params: {},
                state: patch.state ?? 'running',
                unrealized: '1',
              },
            ],
            positions: [],
            ...patch.extra,
          }),
        )
      : null,
  })
  return {
    recorder,
    frame: (patch: Patch = {}) => push(view(patch)),
    down: () => push(view(null)),
    /** 每半秒一帧，走 ms 毫秒。 */
    run(ms: number, patch: Patch = {}) {
      for (let passed = 0; passed < ms; passed += 500) {
        push(view(patch))
        this.wait(500)
      }
    },
    /** 只走服务自己的钟，不来帧。 */
    wait(ms: number) {
      for (let passed = 0; passed < ms; passed += 500) {
        now += 500
        vi.advanceTimersByTime(500)
      }
    },
  }
}

async function read(recorder: EngineHistoryRecorder, from = T0 - 1000, to = now + 1000) {
  const history = await recorder.read(from, to)
  return { history, instance: history.instances.find((row) => row.id === 'a') }
}
const stateAt = (history: Awaited<ReturnType<typeof read>>, at: number) => {
  const reading = readingAt(history.history, history.instance, at)
  return typeof reading === 'object' ? reading.state : reading
}

describe('引擎运行记录', () => {
  it('同一状态只有一段；变了另起一段；只差数字的原因不算变', async () => {
    const s = start()
    s.run(20_000)
    s.run(5000, { can: false, reason: '行情断着: 缺 13:01' })
    s.run(5000, { can: false, reason: '行情断着: 缺 13:02' })
    s.run(5000, { state: 'paused', can: false, reason: '实例 paused' })
    const { instance } = await read(s.recorder)
    expect(instance?.spans.map((row) => [row.state, row.canOpen, row.reason])).toEqual([
      ['running', true, null],
      ['running', false, '行情断着: 缺 13:01'],
      ['paused', false, '实例 paused'],
    ])
    // 首尾相接：上一段到下一段开始为止。
    expect(instance?.spans[0].until).toBe(instance?.spans[1].since)
  })

  it('引擎连不上的时段是不知道，不是在跑；连上后的头一帧不算数', async () => {
    const s = start()
    s.run(5000)
    s.down()
    const lost = now
    s.wait(20_000)
    s.frame()
    s.wait(20_000)
    s.run(3000)
    const all = await read(s.recorder)
    expect(stateAt(all, lost - 1000)).toBe('running')
    expect(stateAt(all, lost + 5000)).toBe('no-engine')
    expect(stateAt(all, lost + 21_000)).toBe('no-engine')
    expect(stateAt(all, now - 1000)).toBe('running')
    expect(all.instance?.spans).toHaveLength(2)
  })

  it('连着但不回话超过 3 秒，也断开', async () => {
    const s = start()
    s.run(5000)
    s.wait(4000)
    s.run(5000)
    const all = await read(s.recorder)
    expect(all.instance?.spans).toHaveLength(2)
    expect(stateAt(all, T0 + 7000)).toBe('no-engine')
  })

  it('服务关掉的时段没有记录；重开后接着记，旧的还在', async () => {
    const first = start()
    first.run(5000)
    first.recorder.close()
    const closed = now
    now += 60_000
    const second = start()
    second.run(5000, { state: 'paused' })
    const all = await read(second.recorder)
    expect([closed - 1000, closed + 30_000, now - 1000].map((at) => stateAt(all, at))).toEqual([
      'running',
      'no-record',
      'paused',
    ])
  })

  it('服务被强行关掉最多少记十秒，不多记', async () => {
    const s = start()
    s.run(24_000)
    const killed = now
    // 不 close：另起一个直接读盘上的。
    open.splice(0)
    const saved = readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8'))
    rmSync(dir, { recursive: true })
    now += 60_000
    const next = start()
    writeFileSync(join(dir, '000000-1.jsonl'), saved.join(''))
    const all = await read(next.recorder)
    const until = all.instance!.spans.at(-1)!.until
    expect(until).toBeLessThanOrEqual(killed)
    expect(until).toBeGreaterThanOrEqual(killed - 10_500)
  })

  it('时钟往回拨：另起一段，旧的不改，重叠处后写的为准', async () => {
    const s = start()
    s.run(60_000)
    now -= 30_000
    s.run(10_000, { state: 'paused' })
    const all = await read(s.recorder, T0 - 1000, T0 + 70_000)
    expect([10_000, 35_000, 50_000].map((ms) => stateAt(all, T0 + ms))).toEqual(['running', 'paused', 'running'])
  })

  it('两个服务同时记：各写各的，读出来不重复算时间', async () => {
    const a = start()
    const b = start()
    for (let i = 0; i < 20; i += 1) {
      a.frame()
      b.frame()
      a.wait(500)
    }
    const all = await read(b.recorder)
    expect(readdirSync(dir)).toHaveLength(2)
    const known = segmentsOf(all.history, all.instance, T0, now).filter((row) => typeof row.reading === 'object')
    expect(known).toHaveLength(1)
    expect(known[0].until - known[0].since).toBeLessThanOrEqual(now - T0)
  })

  it('换文件不把一段切成两段；坏了一行，后面的不会把它续上', async () => {
    const s = start(900)
    s.run(200_000)
    expect(readdirSync(dir).length).toBeGreaterThan(1)
    expect((await read(s.recorder)).instance?.spans).toHaveLength(1)

    const last = join(dir, readdirSync(dir).sort().at(-1)!)
    s.recorder.close()
    const broken = now
    appendFileSync(last, '{"x":3\n{"f":' + (broken + 500_000) + '}\n')
    now += 10_000
    const next = start()
    expect(stateAt(await read(next.recorder, T0, broken + 600_000), broken + 300_000)).toBe('no-record')
  })

  it('实例没了就停在最后看到的那一刻', async () => {
    const s = start()
    s.run(5000)
    const gone = now
    s.run(5000, { extra: { instances: [] } })
    const all = await read(s.recorder)
    expect(stateAt(all, gone + 3000)).toBe('not-there')
  })

  it('仓位、决定、报错、权益', async () => {
    const s = start()
    const decision = (bar_ts: number, reason: string) => ({ decision: { bar_ts, reason } })
    s.run(2000, { strategy: { ...decision(1, 'no_signal'), errors: ['早就有的'] } })
    s.run(2000, { strategy: { ...decision(2, 'no_signal'), errors: ['早就有的', '新的'] } })
    s.run(62_000, {
      strategy: { ...decision(3, 'risk_too_small'), errors: ['早就有的', '新的'] },
      engine: { drawdown_gate: { warn_pct: '5', stop_pct: '10', missing: [], equity: '10001', currency: 'USDT' } },
      extra: {
        positions: [
          {
            instrument_id: 'BTC-USDT-SWAP.OKX',
            strategy_id: 'a',
            position_side: 'LONG',
            quantity: '2',
            avg_px_open: '1',
            realized_pnl: '0',
            unrealized_pnl: '0',
            ts_opened: 1,
          },
        ],
      },
    })
    const { history, instance } = await read(s.recorder)
    expect(instance?.positions.map((row) => row.legs.length)).toEqual([0, 1])
    expect(instance?.decisions.map((row) => row.decision.reason)).toEqual(['no_signal', 'risk_too_small'])
    expect(instance?.errors.map((row) => row.text)).toEqual(['新的'])
    expect(history.equity.map((row) => row.equity)).toEqual([null, '10001'])
  })

  it('断开半分钟内又连上，头一个数照给，不当成重复的抽掉', async () => {
    const s = start()
    s.run(5000)
    s.down()
    now += 20_000
    s.run(5000)
    expect((await read(s.recorder)).instance?.pnl).toHaveLength(2)
  })

  it('整台引擎停了是停机；面板因为回撤暂停的是风控暂停', async () => {
    const s = start()
    s.run(3000, { engine: { state: 'stopped', halted: '面板停的' } })
    expect((await read(s.recorder)).instance?.spans.at(-1)).toMatchObject({
      state: 'engine_stopped',
      canOpen: false,
      reason: '面板停的',
    })
  })

  it('太旧的整份删掉，正在写的留着', () => {
    const s = start()
    s.recorder.close()
    const [old] = readdirSync(dir)
    utimesSync(join(dir, old), T0 / 1000, T0 / 1000)
    now = T0 + HISTORY_MAX_AGE_MS + 60_000
    const next = start()
    expect(readdirSync(dir)).toHaveLength(1)
    expect(readdirSync(dir)).not.toContain(old)
    next.recorder.close()
  })

  it('写不进去不抛错，停记录并说明；好了以后接着记，中间不补', async () => {
    writeFileSync(dir, '这里本该是目录')
    const s = start()
    s.run(5000)
    expect((await read(s.recorder)).history.broken).not.toBeNull()
    rmSync(dir)
    s.run(62_000)
    const all = await read(s.recorder)
    expect(all.history.broken).toBeNull()
    expect(stateAt(all, T0 + 3000)).toBe('no-record')
    expect(stateAt(all, now - 1000)).toBe('running')
  })
})
