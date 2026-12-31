// SPDX-License-Identifier: AGPL-3.0-only
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import {
  blockKind,
  HISTORY_MAX_AGE_MS,
  joinHistory,
  readingAt,
  segmentsOf,
} from '@katanaview/market/wire/engine-history'
import { bridgeFrame } from '../dev/fake-engine.ts'
import { createEngineHistory, type EngineHistoryRecorder } from './engine-history.ts'

/** 磁盘满：文件照样读得出，只是写不进去。 */
const disk = vi.hoisted(() => ({ full: false }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return {
    ...real,
    appendFile: (...args: Parameters<typeof real.appendFile>) =>
      disk.full ? Promise.reject(new Error('ENOSPC: no space left on device')) : real.appendFile(...args),
  }
})

const T0 = 1_790_000_000_000
const realSetTimeout = setTimeout
let root: string
let dir: string
let now: number
const open: EngineHistoryRecorder[] = []

beforeEach(() => {
  vi.useFakeTimers()
  root = mkdtempSync(join(tmpdir(), 'engine-history-'))
  dir = join(root, 'engine-history')
  now = T0
  disk.full = false
})
afterEach(async () => {
  for (const item of open.splice(0)) await item.close()
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true })
})

/** 等盘上写完：不经 read，免得它自己先存一次。 */
async function settled() {
  let before = ''
  for (let same = 0; same < 5;) {
    await new Promise<void>((resolve) => realSetTimeout(resolve, 5))
    const names = existsSync(dir) ? readdirSync(dir) : []
    const after = names.map((name) => readFileSync(join(dir, name)).length).join()
    same = after !== '' && after === before ? same + 1 : 0
    before = after
  }
}

type Patch = {
  state?: string
  can?: boolean
  reason?: string | null
  engine?: object
  extra?: object
  account?: string
  guards?: EngineView['accountGuards']
  strategy?: object
}

/** 一个服务：自己推视图、自己走钟。 */
function start(fileBytes?: number, pageChars?: number) {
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
    ...(pageChars ? { pageChars } : {}),
  })
  open.push(recorder)
  const view = (patch: Patch | null): EngineView => ({
    link: patch ? 'connected' : 'connecting',
    url: 'ws://127.0.0.1:1',
    records: {},
    accountGuards: patch?.guards,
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
                account: patch.account ?? 'OKX-001',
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
    await first.recorder.close()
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
    await settled()
    // 不 close：另起一个直接读盘上的。
    open.splice(0)
    const saved = readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8'))
    rmSync(dir, { recursive: true })
    now += 60_000
    mkdirSync(dir)
    writeFileSync(join(dir, '000000-1.jsonl'), saved.join(''))
    const next = start()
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
    for (let i = 0; i < 20; i += 1) {
      s.run(10_000)
      await settled()
    }
    expect(readdirSync(dir).length).toBeGreaterThan(1)
    expect((await read(s.recorder)).instance?.spans).toHaveLength(1)

    const last = join(dir, readdirSync(dir).sort().at(-1)!)
    await s.recorder.close()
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

  it.each([
    { exec: 'sandbox', unit: { multiplier: '0.01' } },
    { exec: 'gateway', unit: 'base' },
    { exec: 'unknown', unit: 'unknown' },
  ])('$exec 的持仓单位重开后仍能读到，不受同名账户闸门影响', async ({ exec, unit }) => {
    const s = start()
    const extra = {
      positions: [
        {
          instrument_id: 'BTC-USDT-SWAP.OKX',
          strategy_id: 'a',
          position_side: 'LONG',
          quantity: '0.02',
          avg_px_open: '1',
          realized_pnl: '0',
          unrealized_pnl: '0',
          ts_opened: 1,
        },
      ],
      instruments: [
        { instrument_id: 'BTC-USDT-SWAP.OKX', multiplier: '0.01', price_increment: '0.1', size_increment: '1' },
      ],
    }
    s.run(2000, { extra, engine: { exec }, guards: { 'OKX-001': 'before' } })
    await s.recorder.close()
    const { instance } = await read(start().recorder)
    expect(instance?.positions.map((row) => row.legs[0])).toMatchObject([{ quantity: '0.02', unit }])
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

  it('太旧的整份删掉，正在写的留着', async () => {
    const s = start()
    await s.recorder.close()
    const [old] = readdirSync(dir)
    utimesSync(join(dir, old), T0 / 1000, T0 / 1000)
    now = T0 + HISTORY_MAX_AGE_MS + 60_000
    const next = start()
    await next.recorder.close()
    expect(readdirSync(dir)).toHaveLength(1)
    expect(readdirSync(dir)).not.toContain(old)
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

  it('引擎没给时刻：分不清是不是重发，不算依据', async () => {
    const s = start()
    s.run(6500, { engine: { ts: null } })
    const { history } = await read(s.recorder)
    expect(history.instances).toEqual([])
    expect(history.engine).toEqual([])
  })

  it('实例没了两帧又回来：仓位重新记一条', async () => {
    const s = start()
    const positions = [
      {
        instrument_id: 'BTC-USDT-SWAP.OKX',
        strategy_id: 'a',
        position_side: 'LONG',
        quantity: '1',
        avg_px_open: '1',
        realized_pnl: '0',
        unrealized_pnl: '0',
        ts_opened: 1,
      },
    ]
    s.run(3000, { extra: { positions } })
    s.run(1000, { extra: { instances: [] } })
    const back = now
    s.run(3000, { extra: { positions } })
    const { instance } = await read(s.recorder)
    expect(instance?.spans).toHaveLength(2)
    expect(instance?.positions.map((row) => row.at)).toEqual([T0 + 500, back])
  })

  it('换了账户：同名实例、权益都不接在一起', async () => {
    const gate = (equity: string) => ({
      drawdown_gate: { warn_pct: '5', stop_pct: '10', missing: [], equity, currency: 'USDT' },
    })
    const first = start()
    first.run(5000, { account: 'A', engine: gate('100') })
    await first.recorder.close()
    const second = start()
    const since = now
    second.run(5000, { account: 'B', engine: gate('900') })
    const { history, instance } = await read(second.recorder)
    expect(history.equity.map((row) => row.equity)).toEqual(['900'])
    // 那时连着的是另一台：对这台来说是没连上，不是「引擎在但没有这个实例」。
    expect(history.engine).toHaveLength(1)
    expect(instance?.spans.every((row) => row.account === 'B' && row.since >= since)).toBe(true)
  })

  it('换了账户、新账户只来过不算依据的帧：也不给上一个账户的', async () => {
    const first = start()
    first.run(5000, { account: 'A' })
    await first.recorder.close()
    const second = start()
    second.run(5000, { account: 'B', engine: { ts: T0 } })
    const { history } = await read(second.recorder)
    expect(history.instances).toEqual([])
    expect(history.equity).toEqual([])
  })

  it('换了账户又写不进盘：不给上一个账户的，说得出没存上', async () => {
    const first = start()
    const gate = { drawdown_gate: { warn_pct: '5', stop_pct: '10', missing: [], equity: '100', currency: 'USDT' } }
    first.run(5000, { account: 'A', engine: gate })
    await first.recorder.close()
    disk.full = true
    const second = start()
    await vi.waitFor(async () => expect((await read(second.recorder)).history.broken).toContain('ENOSPC'))
    second.run(9000, { account: 'B' })
    const { history } = await read(second.recorder)
    expect(history.source).toContain('"B"')
    expect(history.instances).toEqual([])
    expect(history.equity).toEqual([])
    expect(history.broken).toContain('ENOSPC')
  })

  describe('一个实例做几个品种', () => {
    const row = (instrument_id: string, patch: object = {}) => ({
      strategy_id: 'a',
      plan_id: null,
      instrument_id,
      side: 'flat',
      state: 'RUNNING',
      done: false,
      entry_price: null,
      stop_price: null,
      extreme: null,
      errors: [],
      can_open: true,
      blocked_reason: null,
      ...patch,
    })
    const both = (btc: object, eth: object) => ({
      extra: { strategies: [row('BTC-USDT-SWAP.OKX', btc), row('ETH-USDT-SWAP.OKX', eth)] },
    })

    it('有一个被拦就不算能开仓，写出是哪个；报错也按全部品种记', async () => {
      const s = start()
      s.run(2000, both({}, {}))
      s.run(3000, both({}, { can_open: false, blocked_reason: '行情断着: 缺 13:01', errors: ['下单失败'] }))
      const { instance } = await read(s.recorder)
      expect(instance?.spans.map((item) => [item.canOpen, item.reason])).toEqual([
        [true, null],
        [false, '行情断着: 缺 13:01 (ETH-USDT-SWAP.OKX)'],
      ])
      expect(blockKind(instance!.spans[1])).toBe('data')
      expect(instance?.errors.map((item) => item.text)).toEqual(['ETH-USDT-SWAP.OKX: 下单失败'])
    })

    it('全被同一条拦着、报同一条错：只写一遍，不列品种', async () => {
      const s = start()
      const same = { can_open: false, blocked_reason: '实例 paused', errors: ['引擎的错'] }
      s.run(2000, both({}, {}))
      s.run(2000, both(same, same))
      const { instance } = await read(s.recorder)
      expect(instance?.spans.at(-1)?.reason).toBe('实例 paused')
      expect(instance?.errors.map((item) => item.text)).toEqual(['引擎的错'])
    })

    it('有一个没说能不能开仓、别的都能：不知道', async () => {
      const s = start()
      s.run(2000, both({}, { can_open: undefined }))
      expect((await read(s.recorder)).instance?.spans.at(-1)?.canOpen).toBeNull()
    })
  })

  it('换了文件：同一个决定只有一条，时刻不变', async () => {
    const s = start(900)
    const ordered = { strategy: { decision: { bar_ts: 1, reason: 'ordered', target_qty: '1', position_qty: '0' } } }
    for (let i = 0; i < 20; i += 1) {
      s.run(10_000, ordered)
      await settled()
    }
    const names = readdirSync(dir).sort()
    expect(names.length).toBeGreaterThan(1)
    expect((await read(s.recorder)).instance?.decisions.map((item) => item.at)).toEqual([T0 + 500])
    // 旧的那几份删了，也还说得出它是什么时候的。
    const last = join(dir, names.at(-1)!)
    await s.recorder.close()
    for (const name of readdirSync(dir)) if (join(dir, name) < last) rmSync(join(dir, name))
    const next = start()
    expect((await read(next.recorder)).instance?.decisions.map((item) => item.at)).toEqual([T0 + 500])
  })

  it('连着两次都是下单：各记一条，数是各自的', async () => {
    const s = start()
    const ordered = (bar_ts: number, target_qty: string, position_qty: string) => ({
      strategy: { decision: { bar_ts, reason: 'ordered', target_qty, position_qty } },
    })
    s.run(2000, ordered(1, '1', '0'))
    s.run(2000, ordered(2, '3', '1'))
    const { instance } = await read(s.recorder)
    expect(instance?.decisions.map((row) => row.decision.target_qty)).toEqual(['1', '3'])
  })

  it('记录很多时一页有上限，接着问能问全、不重不漏', async () => {
    const PAGE = 20_000
    const s = start(undefined, PAGE)
    const long = (i: number) => `${i}:${'错'.repeat(1800)}`
    for (let i = 0; i < 300; i += 1)
      s.run(500, {
        strategy: { errors: [long(i - 1), long(i)] },
        can: i % 40 < 20,
        reason: i % 40 < 20 ? null : '对账',
      })
    const to = now
    let all = await s.recorder.read(T0, to)
    let pages = 1
    expect(all.from).toBeGreaterThan(T0)
    while (all.from > T0) {
      const older = await s.recorder.read(T0, all.from - 1)
      expect(JSON.stringify(older).length).toBeLessThan(PAGE * 1.2)
      all = joinHistory(older, all)
      pages += 1
    }
    expect(pages).toBeGreaterThan(3)
    const [row] = all.instances
    // 头一帧不算依据，第二帧里已经有的不列。
    expect(row.errors.map((item) => Number(item.text.split(':')[0]))).toEqual(
      Array.from({ length: 298 }, (_, i) => i + 2),
    )
    expect(row.spans).toHaveLength(15)
    expect(all.engine).toHaveLength(1)
  })
})

it('权重不变也逐根记，模型滚动回答只记一次，前一页不混入下一页', async () => {
  const s = start()
  const patch = (bar: number) => ({
    strategy: {
      decision: { bar_ts: bar, reason: 'on_target', weight: 0.1 },
      ai_answers: [{ bar_ts: T0 - 1000, time: T0, action: 'sell', ordered: false, why: '不写回答正文' }],
    },
  })
  s.run(2000, patch(T0))
  s.run(2000, patch(T0 + 2000))
  const { instance } = await read(s.recorder)
  expect(instance?.decisions).toHaveLength(1)
  expect(instance?.forecasts).toEqual([
    { instrument: 'BTC-USDT-SWAP.OKX', source: 'answers', at: T0, bar: T0 - 1000, score: -1, ordered: false },
    { instrument: 'BTC-USDT-SWAP.OKX', source: 'signal', at: T0 + 500, bar: T0, score: 0.1, ordered: false },
    { instrument: 'BTC-USDT-SWAP.OKX', source: 'signal', at: T0 + 2000, bar: T0 + 2000, score: 0.1, ordered: false },
  ])
  expect((await read(s.recorder, T0 + 2000)).instance?.forecasts).toEqual(instance?.forecasts?.slice(-1))
})
