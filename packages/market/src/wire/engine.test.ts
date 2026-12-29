// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createReplayRegistry } from './clock.ts'
import {
  engineFresh,
  engineSnapshotSchema,
  plainDecimal,
  ENGINE_STALE_MS,
  ENGINE_STOP_REASON_MAX,
  checkCreate,
  checkSetParams,
  engineAckSchema,
  engineCatalogFrameSchema,
  enginePreviewFrameSchema,
  ENGINE_CLAIM_OPS,
  ENGINE_INSTANCE_OPS,
  ENGINE_OPS,
  ENGINE_PROSE_MAX,
  shownInstanceState,
  type EngineHost,
  type EngineView,
} from './engine.ts'
import type { ServerFrame } from './protocol.ts'
import { createChannelServer } from './serve.ts'
import { manualClock, START } from './test-support.ts'
import type { Role } from './trading.ts'

// 引擎这一族 op（#409）：只给 ui、没配引擎回 unavailable、watch 推现状、stop 带回执；以及桥的帧怎么校验。

const PARAMS_SCHEMA = {
  type: 'object',
  properties: { risk: { type: 'string' }, entry_period: { type: 'integer', minimum: 2, maximum: 200 } },
}

const VIEW: EngineView = {
  link: 'connecting',
  url: 'ws://127.0.0.1:47710',
  snapshot: null,
  receivedAt: null,
  records: {},
}

function setup(role: Role, engine?: EngineHost) {
  const clock = manualClock(START)
  const frames: ServerFrame[] = []
  const server = createChannelServer({
    version: 'test',
    role,
    clock,
    replays: createReplayRegistry(clock),
    sources: { list: () => [], subscribe: () => () => {} },
    resolve: () => null,
    send: (text) => frames.push(JSON.parse(text) as ServerFrame),
    protocolError: () => {},
    ...(engine ? { engine } : {}),
  })
  const open = (id: string, op: string, params: Record<string, unknown> = {}) =>
    server.receive(JSON.stringify({ type: 'open', id, op, params }))
  return { frames, open }
}

const noInstance: Pick<
  EngineHost,
  | 'instance'
  | 'claim'
  | 'setParams'
  | 'tradeLocked'
  | 'catalog'
  | 'create'
  | 'release'
  | 'resolve'
  | 'preview'
  | 'setPlanLevels'
  | 'volumes'
  | 'setLimits'
  | 'confirmLimits'
  | 'cancelLimits'
  | 'setDrawdownGate'
> = {
  preview: async () => ({ ok: false as const, message: 'no preview' }),
  setPlanLevels: async () => ({ ok: true }),
  volumes: async () => ({ ok: false as const, message: 'no volumes' }),
  setLimits: async () => ({ ok: true }),
  confirmLimits: async () => ({ ok: true }),
  cancelLimits: async () => ({ ok: true }),
  release: async () => ({ ok: true }),
  resolve: async () => ({ ok: true }),
  setDrawdownGate: async () => ({ ok: true }),
  catalog: async () => ({ ok: false as const, message: 'no catalog' }),
  create: async () => ({ ok: false as const, message: 'no create' }),
  tradeLocked: async () => {},
  instance: async () => ({ ok: true }),
  claim: async () => ({ ok: true }),
  setParams: async () => ({ ok: true }),
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('engine.watch / engine.stop', () => {
  it('agent 角色调不了（停引擎、看引擎账户都只给界面）', () => {
    const { frames, open } = setup('agent', { watch: () => () => {}, stop: async () => ({ ok: true }), ...noInstance })
    open('a', 'engine.watch')
    open('b', 'engine.stop')
    expect(frames.map((frame) => frame.type === 'error' && frame.code)).toEqual(['forbidden', 'forbidden'])
  })

  it('服务没配引擎：回 unavailable', () => {
    const { frames, open } = setup('ui')
    open('a', 'engine.watch')
    expect(frames[0]).toMatchObject({ type: 'error', code: 'unavailable' })
  })

  it('watch 推现状，stop 带回回执并结束通道', async () => {
    let push: (view: EngineView) => void = () => {}
    let stops = 0
    const { frames, open } = setup('ui', {
      ...noInstance,
      watch(on) {
        push = on
        on(VIEW)
        return () => {}
      },
      stop: async () => {
        stops += 1
        return { ok: false, message: '引擎没有连上' }
      },
    })
    open('w', 'engine.watch')
    push({ ...VIEW, link: 'connected' })
    expect(frames.filter((frame) => frame.type === 'data').map((frame) => frame.type === 'data' && frame.body)).toEqual(
      [[VIEW], [{ ...VIEW, link: 'connected' }]],
    )
    open('s', 'engine.stop')
    await flush()
    expect(stops).toBe(1)
    expect(frames.slice(-2)).toEqual([
      { type: 'data', id: 's', body: { ok: false, message: '引擎没有连上' } },
      { type: 'done', id: 's' },
    ])
  })

  it('stop 把人填的原因去掉首尾空白交给引擎；空的、只有空白的当没填', async () => {
    const reasons: (string | undefined)[] = []
    const { frames, open } = setup('ui', {
      ...noInstance,
      watch: () => () => {},
      stop: async (reason) => {
        reasons.push(reason)
        return { ok: true }
      },
    })
    open('a', 'engine.stop', { reason: ' 核对仓位 ' })
    open('b', 'engine.stop', { reason: '  ' })
    open('c', 'engine.stop')
    open('d', 'engine.stop', { reason: 'x'.repeat(ENGINE_STOP_REASON_MAX + 1) })
    open('e', 'engine.stop', { why: '多出来的键' })
    await flush()
    expect(reasons).toEqual(['核对仓位', undefined, undefined])
    expect(frames.filter((frame) => frame.type === 'error').map((frame) => frame.type === 'error' && frame.id)).toEqual(
      ['d', 'e'],
    )
  })
})

describe('桥的帧', () => {
  it('版本不对的帧不收', () => {
    expect(engineSnapshotSchema.safeParse({ v: 1, type: 'snapshot' }).success).toBe(false)
  })

  it('等信号的策略（没有计划、空仓）也收', () => {
    const idle = {
      strategy_id: 'Trend-btc',
      plan_id: null,
      instrument_id: 'BTC-USDT-SWAP.OKX',
      side: 'flat',
      state: 'RUNNING',
      done: false,
      entry_price: null,
      stop_price: null,
      extreme: null,
      errors: [],
    }
    const frame = {
      v: 2,
      type: 'snapshot',
      engine: { node: 'katana-engine', exec: 'okx-demo', venue: 'OKX', state: 'running', ts: START },
      account: { account_id: null, balances: [] },
      strategies: [idle],
      orders: [],
      fills: [],
      positions: [],
      instances: [],
    }
    const parsed = engineSnapshotSchema.parse(frame)
    expect(parsed.strategies[0]).toMatchObject({ planId: null, side: 'flat' })
    // 不认识的方向写成不明，不当空仓，也不丢整帧
    expect(
      engineSnapshotSchema.parse({ ...frame, strategies: [{ ...idle, side: 'sideways' }] }).strategies[0],
    ).toMatchObject({ side: 'unknown' })
    // 旧引擎不带行情字段：解析出来也没有这三项。
    expect(parsed.strategies[0]).not.toHaveProperty('canOpen')
    const fed = engineSnapshotSchema.parse({
      ...frame,
      strategies: [
        {
          ...idle,
          data_feeds: [{ waiting_for: 'funding:BTC', every_secs: 28_800, last_received_ms: null, ok: false }],
          can_open: false,
          blocked_reason: null,
        },
      ],
    })
    expect(fed.strategies[0]).toMatchObject({
      dataFeeds: [{ waitingFor: 'funding:BTC', everySecs: 28_800, lastReceivedMs: null, ok: false }],
      canOpen: false,
      blockedReason: null,
    })
  })

  it('例外单行带实例号和账户；没带或读不懂的当 null，不丢整帧', () => {
    const row = {
      id: 'ex-1',
      kind: 'fill_throttle',
      market: 'OKX',
      why: '超频成交',
      since: 1,
      action: 'confirm',
      todo: '确认超频成交已经停了',
      releases: '放开这个市场的加仓单',
      missing: null,
      releasable: true,
      token: 'k1',
    }
    const parse = (patch: object) =>
      engineSnapshotSchema.parse({
        v: 2,
        type: 'snapshot',
        engine: {
          node: 'katana-engine',
          exec: 'okx-demo',
          venue: 'OKX',
          state: 'running',
          ts: START,
          exceptions: [{ ...row, ...patch }],
        },
        account: { account_id: null, balances: [] },
        strategies: [],
        orders: [],
        fills: [],
        positions: [],
        instances: [],
      }).engine.exceptions![0]!
    expect(parse({ strategy_id: 'trend-btc', account: 'OKX-001' })).toMatchObject({
      strategy_id: 'trend-btc',
      account: 'OKX-001',
      releasable: true,
    })
    expect(parse({ strategy_id: null, account: null })).toMatchObject({ strategy_id: null, account: null })
    expect(parse({})).toMatchObject({ strategy_id: null, account: null, releasable: true })
    expect(parse({ strategy_id: 7 })).toMatchObject({ strategy_id: null, releasable: true })
    // 队列读不出那一行 since 是 null：原样收下，不当成读不懂的行。
    expect(parse({ kind: 'exception_queue_unreadable', since: null, action: 'none', releasable: false })).toMatchObject(
      {
        kind: 'exception_queue_unreadable',
        since: null,
        why: '超频成交',
        todo: '确认超频成交已经停了',
      },
    )
  })

  it('实例行的 close_unfinished 只在 true 时带出来；没带、false、读不懂都当没有', () => {
    const row = {
      id: 'trend-btc',
      catalog_id: 'trend_donchian',
      catalog_version: '1.0.0',
      account: 'OKX-001',
      symbols: ['BTC-USDT-SWAP.OKX'],
      params: {},
      state: 'running',
    }
    const parse = (patch: object) =>
      engineSnapshotSchema.parse({
        v: 2,
        type: 'snapshot',
        engine: { node: 'katana-engine', exec: 'okx-demo', venue: 'OKX', state: 'running', ts: START },
        account: { account_id: null, balances: [] },
        strategies: [],
        orders: [],
        fills: [],
        positions: [],
        instances: [{ ...row, ...patch }],
      }).instances[0]!
    expect(parse({ close_unfinished: true }).closeUnfinished).toBe(true)
    for (const patch of [{}, { close_unfinished: false }, { close_unfinished: 'yes' }])
      expect(parse(patch)).not.toHaveProperty('closeUnfinished')
    expect(parse({ close_unfinished: 'yes' }).id).toBe('trend-btc')
  })

  it('AI 最近的回答照读；没有这个键、或形状不对就没有列表，帧照收', () => {
    const answers = (ai_answers?: unknown) =>
      engineSnapshotSchema.parse({
        v: 2,
        type: 'snapshot',
        engine: { node: 'katana-engine', exec: 'sandbox', venue: 'OKX', state: 'running', ts: START },
        account: { account_id: null, balances: [] },
        strategies: [
          {
            strategy_id: 'TvSignal-btc',
            plan_id: null,
            instrument_id: 'BTC-USDT-SWAP.OKX',
            side: 'flat',
            state: 'RUNNING',
            done: false,
            entry_price: null,
            stop_price: null,
            extreme: null,
            errors: [],
            ...(ai_answers === undefined ? {} : { ai_answers }),
          },
        ],
        orders: [],
        fills: [],
        positions: [],
        instances: [],
      }).strategies[0]?.aiAnswers
    const row = { time: 2000, bar_ts: 1000, action: null, ordered: null, why: '没拿到' }
    expect(answers([row, { ...row, action: 'buy', ordered: true, why: null }])).toEqual([
      { time: 2000, barTs: 1000, action: null, ordered: null, why: '没拿到' },
      { time: 2000, barTs: 1000, action: 'buy', ordered: true, why: null },
    ])
    expect(answers()).toBeUndefined()
    expect(answers([{ ...row, action: 'short' }])).toBeUndefined()
  })

  it('常驻节点停着时带停止原因；老引擎不带这个字段时当作没停', () => {
    const frame = {
      v: 2,
      type: 'snapshot',
      engine: { node: 'katana-engine', exec: 'okx-demo', venue: 'OKX', state: 'stopped', ts: START },
      account: { account_id: null, balances: [] },
      strategies: [],
      orders: [],
      fills: [],
      positions: [],
      instances: [],
    }
    expect(engineSnapshotSchema.parse(frame).engine.halted).toBeNull()
    const halted = { ...frame, engine: { ...frame.engine, halted: '面板发来停止 (2026-10-22T23:00:00+00:00)' } }
    expect(engineSnapshotSchema.parse(halted).engine.halted).toBe('面板发来停止 (2026-10-22T23:00:00+00:00)')
    // 回撤闸：老引擎不带就没有这一项
    expect(engineSnapshotSchema.parse(frame).engine.drawdownGate).toBeUndefined()
    const gate = { warn_pct: '5', stop_pct: '10', missing: [] }
    expect(
      engineSnapshotSchema.parse({ ...frame, engine: { ...frame.engine, drawdown_gate: gate } }).engine.drawdownGate,
    ).toMatchObject({ warnPct: '5', stopPct: '10', missing: [], status: null, at: null })
    const live = {
      ...gate,
      status: 'stopped',
      drawdown_pct: '12.00',
      peak_equity: '1000',
      equity: '880',
      currency: 'USD',
      at: START,
    }
    expect(
      engineSnapshotSchema.parse({ ...frame, engine: { ...frame.engine, drawdown_gate: live } }).engine.drawdownGate,
    ).toMatchObject({ status: 'stopped', drawdownPct: '12.00', peakEquity: '1000', equity: '880', at: START })
    // k-atana#4097：enabled / since 只有新引擎带；不带就没有这两个键
    const parse = (value: Record<string, unknown>) =>
      engineSnapshotSchema.parse({ ...frame, engine: { ...frame.engine, drawdown_gate: value } }).engine.drawdownGate
    expect(parse(live)).not.toHaveProperty('enabled')
    expect(parse({ ...live, enabled: false, since: START })).toMatchObject({ enabled: false, since: START })
  })

  it('策略库（k-atana #197）：收整个库，运行中的策略带编号和版本；老引擎不带这两样也收', () => {
    const base = {
      v: 2,
      type: 'snapshot',
      engine: { node: 'katana-engine', exec: 'sandbox', venue: 'OKX', state: 'running', ts: START },
      account: { account_id: null, balances: [] },
      orders: [],
      fills: [],
      positions: [],
      instances: [],
    }
    const strategy = {
      strategy_id: 'Trend-trend_donchian',
      plan_id: null,
      instrument_id: 'BTC-USDT-SWAP.OKX',
      side: 'flat',
      state: 'RUNNING',
      done: false,
      entry_price: null,
      stop_price: null,
      extreme: null,
      errors: [],
    }
    const entry = {
      id: 'trend_donchian',
      name: '唐奇安突破趋势跟随',
      version: '1.0.0',
      status: 'research',
      markets: ['crypto'],
      entry: 'strategy:TrendStrategy',
      config: 'strategy:TrendConfig',
      summary: '收盘突破前 N 根通道入场',
      sources: ['Way of the Turtle'],
      params: { risk: '30', entry_period: 20 },
      params_schema: PARAMS_SCHEMA,
      path: 'backend/app/execution/strategies/trend_donchian',
    }
    const parsed = engineSnapshotSchema.parse({
      ...base,
      strategies: [{ ...strategy, catalog_id: 'trend_donchian', catalog_version: '1.0.0' }],
      catalog: [entry],
    })
    expect(parsed.strategies[0]).toMatchObject({ catalogId: 'trend_donchian', catalogVersion: '1.0.0' })
    expect(parsed.catalog).toEqual([
      {
        id: 'trend_donchian',
        name: '唐奇安突破趋势跟随',
        version: '1.0.0',
        status: 'research',
        markets: ['crypto'],
        summary: '收盘突破前 N 根通道入场',
        sources: ['Way of the Turtle'],
        params: { risk: '30', entry_period: 20 },
        paramsSchema: PARAMS_SCHEMA,
        path: 'backend/app/execution/strategies/trend_donchian',
      },
    ])
    const old = engineSnapshotSchema.parse({ ...base, strategies: [strategy] })
    expect(old.catalog).toEqual([])
    expect(old.strategies[0]).toMatchObject({ catalogId: null, catalogVersion: null })
  })

  it('人工干预记录（#708）：带了换成驼峰、ISO 时间换成毫秒；不带是 null（引擎未提供），读不出的时间是 null', () => {
    const base = {
      v: 2,
      type: 'snapshot',
      engine: { node: 'katana-engine', exec: 'okx-demo', venue: 'OKX', state: 'running', ts: START },
      account: { account_id: null, balances: [] },
      strategies: [],
      orders: [],
      fills: [],
      positions: [],
      instances: [],
    }
    expect(engineSnapshotSchema.parse(base).interventions).toBeNull()
    expect(engineSnapshotSchema.parse({ ...base, interventions: [] }).interventions).toEqual([])
    const parsed = engineSnapshotSchema.parse({
      ...base,
      interventions: [
        {
          recorded_at: '2026-10-25T01:02:03.456789+00:00',
          action: 'stop',
          source: 'panel',
          reason: '核对仓位',
          before: { stop_requested: false },
          after: { stop_requested: true },
          outcome: 'requested',
        },
        { recorded_at: START, action: 'resume', source: 'cli', reason: '已核对' },
        { recorded_at: 'yesterday', action: 'stop', source: 'panel', reason: 'panel stop (未填)' },
      ],
    })
    expect(parsed.interventions).toEqual([
      {
        recordedAt: Date.UTC(2026, 9, 25, 1, 2, 3, 456),
        action: 'stop',
        source: 'panel',
        reason: '核对仓位',
        outcome: 'requested',
      },
      // 旧引擎不带 outcome：按 succeeded（k-atana interventions.py 的默认值，#1261）
      { recordedAt: START, action: 'resume', source: 'cli', reason: '已核对', outcome: 'succeeded' },
      { recordedAt: null, action: 'stop', source: 'panel', reason: 'panel stop (未填)', outcome: 'succeeded' },
    ])
    // outcome 三种值原样收（引擎的词，不收窄成枚举，认不得的也收）
    const outcomes = engineSnapshotSchema.parse({
      ...base,
      interventions: ['requested', 'failed', 'succeeded', 'something_new'].map((outcome) => ({
        recorded_at: START,
        action: 'stop',
        source: 'panel',
        reason: 'r',
        outcome,
      })),
    })
    expect(outcomes.interventions?.map((row) => row.outcome)).toEqual([
      'requested',
      'failed',
      'succeeded',
      'something_new',
    ])
    // 读不懂的一行丢掉，别的照收
    const good = { recorded_at: START, action: 'stop', source: 'panel', reason: 'x' }
    expect(
      engineSnapshotSchema.parse({ ...base, interventions: [{ recorded_at: START, action: 'stop' }, good] })
        .interventions,
    ).toHaveLength(1)
  })

  it('连着、而且最近收到过一帧才算活着', () => {
    const at = 1_000_000
    expect(engineFresh({ ...VIEW, link: 'connected', receivedAt: at, records: {} }, at + ENGINE_STALE_MS)).toBe(true)
    expect(engineFresh({ ...VIEW, link: 'connected', receivedAt: at, records: {} }, at + ENGINE_STALE_MS + 1)).toBe(
      false,
    )
    expect(engineFresh({ ...VIEW, link: 'connecting', receivedAt: at, records: {} }, at)).toBe(false)
  })
})

// ---- 实例（#1475，ADR 0042） ----

const INSTANCE_FRAME = {
  v: 2,
  type: 'snapshot',
  engine: { node: 'katana-engine', exec: 'sandbox', venue: 'OKX', state: 'running', ts: START },
  account: { account_id: null, balances: [] },
  strategies: [],
  catalog: [
    {
      id: 'trend_donchian',
      name: 'Donchian',
      version: '1.0.0',
      status: 'research',
      markets: ['crypto'],
      summary: 's',
      sources: [],
      params: { risk: '30' },
      params_schema: PARAMS_SCHEMA,
      path: 'p',
    },
  ],
  instances: [
    {
      id: 'i-1',
      catalog_id: 'trend_donchian',
      catalog_version: '1.0.0',
      account: 'OKX-001',
      symbols: ['BTC-USDT-SWAP.OKX'],
      params: { risk: '30', entry_period: 20 },
      state: 'paused',
    },
  ],
  orders: [],
  fills: [],
  positions: [],
}

describe('桥 v2 的帧：实例与参数 schema', () => {
  it('人话字段超长只截断，整帧照样读得出来', () => {
    const long = '长'.repeat(5000)
    const parsed = engineSnapshotSchema.parse({
      ...INSTANCE_FRAME,
      engine: { ...INSTANCE_FRAME.engine, halted: long },
      instances: [{ ...INSTANCE_FRAME.instances[0], note: long }],
    })
    expect(parsed.instances[0]!.note).toHaveLength(2000)
    expect(parsed.instances[0]!.note!.endsWith('…')).toBe(true)
    expect(parsed.engine.halted).toHaveLength(2000)
  })

  it('实例的 note：超长只截断，整帧照样读得出来；null 和空串不带', () => {
    const at = (note: unknown) =>
      engineSnapshotSchema.parse({ ...INSTANCE_FRAME, instances: [{ ...INSTANCE_FRAME.instances[0], note }] })
        .instances[0]!.note
    const cut = at('长'.repeat(5000))
    expect(cut).toHaveLength(2000)
    expect(cut!.endsWith('…')).toBe(true)
    expect(at('撤单中')).toBe('撤单中')
    expect(at(null)).toBeUndefined()
    expect(at('')).toBeUndefined()
  })

  it('实例换成驼峰；不认识的状态写成不明、原词留着；instances 必带', () => {
    const parsed = engineSnapshotSchema.parse(INSTANCE_FRAME)
    expect(parsed.instances).toEqual([
      {
        id: 'i-1',
        catalogId: 'trend_donchian',
        catalogVersion: '1.0.0',
        account: 'OKX-001',
        symbols: ['BTC-USDT-SWAP.OKX'],
        params: { risk: '30', entry_period: 20 },
        state: 'paused',
        fillsToday: null,
        pnlToday: null,
      },
    ])
    const today = engineSnapshotSchema.parse({
      ...INSTANCE_FRAME,
      instances: [{ ...INSTANCE_FRAME.instances[0], fills_today: 3, pnl_today: '-1.5' }],
      instruments: [
        { instrument_id: 'BTC-USDT-SWAP.OKX', multiplier: '0.01', price_increment: '0.1', size_increment: '0.01' },
      ],
    })
    expect([today.instances[0]?.fillsToday, today.instances[0]?.pnlToday]).toEqual([3, '-1.5'])
    expect(today.instruments).toEqual([
      { instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: '0.01', priceIncrement: '0.1', sizeIncrement: '0.01' },
    ])
    for (const state of ['running', 'paused', 'entries_stopped', 'risk_paused', 'stopped', 'error'])
      expect(
        engineSnapshotSchema.safeParse({ ...INSTANCE_FRAME, instances: [{ ...INSTANCE_FRAME.instances[0], state }] })
          .success,
      ).toBe(true)
    const bad = { ...INSTANCE_FRAME.instances[0], state: 'entries-stopped' }
    expect(engineSnapshotSchema.parse({ ...INSTANCE_FRAME, instances: [bad] }).instances[0]).toMatchObject({
      state: 'unknown',
      stateRaw: bad.state,
    })
    expect(engineSnapshotSchema.safeParse({ ...INSTANCE_FRAME, instances: undefined }).success).toBe(false)
  })

  it('策略库条目的 params_schema 不在子集里：只丢这一条，别的和实例照收', () => {
    const entry = {
      ...INSTANCE_FRAME.catalog[0],
      id: 'newer',
      params_schema: { type: 'object', properties: { x: { type: 'string', pattern: 'a' } } },
    }
    const parsed = engineSnapshotSchema.parse({ ...INSTANCE_FRAME, catalog: [entry, INSTANCE_FRAME.catalog[0]] })
    expect(parsed.catalog.map((item) => item.id)).toEqual([INSTANCE_FRAME.catalog[0]!.id])
    expect(parsed.instances).toHaveLength(INSTANCE_FRAME.instances.length)
  })

  it('挂策略清单里参数表读不懂的：留着写原因、不能启动，别的照常', () => {
    const item = (id: string, properties: object) => ({
      id,
      name: id,
      version: '1',
      status: 'research',
      markets: ['crypto'],
      summary: '',
      params_schema: { type: 'object', properties },
      instrument_param: null,
      attachable: true,
    })
    const catalog = engineCatalogFrameSchema.parse({
      v: 2,
      type: 'catalog',
      strategies: [item('old', {}), item('newer', { x: { type: 'string', pattern: 'a' } })],
      venues: [],
    })
    expect(catalog.strategies.map((row) => [row.id, row.attachable])).toEqual([
      ['old', true],
      ['newer', false],
    ])
    expect(catalog.strategies[1]!.reason).toContain('pattern')
    expect(checkCreate(catalog, { catalogId: 'newer', name: 'a', params: {} })).toHaveProperty('catalogId')
  })

  it('读不懂的回撤闸、决定、等确认的放宽只降级自己：闸当没有，别的留空', () => {
    const [instance] = INSTANCE_FRAME.instances
    const parsed = engineSnapshotSchema.parse({
      ...INSTANCE_FRAME,
      engine: { ...INSTANCE_FRAME.engine, drawdown_gate: { warn_pct: 5, mode: 'new' } },
      instances: [{ ...instance, limits_pending: { max_notional: 'soon' }, setup_missing: 'all' }],
    })
    expect(parsed.engine.drawdownGate).toMatchObject({ status: 'unknown', missing: [expect.any(String)] })
    expect(parsed.instances[0]).not.toHaveProperty('limitsPending')
  })
})

describe('没挂保护止损的品种', () => {
  it('原因原样带出；空数组留着，旧引擎缺这个键就不带', () => {
    const [base] = INSTANCE_FRAME.instances
    const noStop = (patch: object) =>
      engineSnapshotSchema.parse({ ...INSTANCE_FRAME, instances: [{ ...base, ...patch }] }).instances[0]!.noStop
    const reason = '币本位反向合约的盈亏口径不同, 不支持'
    expect(noStop({ no_stop: [{ instrument_id: 'BTC-USD-SWAP.OKX', reason }] })).toEqual([
      { instrumentId: 'BTC-USD-SWAP.OKX', reason, byDesign: false },
    ])
    for (const [given, byDesign] of [
      [true, true],
      [false, false],
      ['yes', false],
    ] as const)
      expect(noStop({ no_stop: [{ instrument_id: 'X.OKX', reason, by_design: given }] })).toEqual([
        { instrumentId: 'X.OKX', reason, byDesign },
      ])
    expect(noStop({ no_stop: [] })).toEqual([])
    expect(noStop({})).toBeUndefined()
  })
})

describe('实例的 op', () => {
  it('九个 op 只给 ui；每个都是 request', () => {
    const ops = Object.keys({ ...ENGINE_INSTANCE_OPS, ...ENGINE_CLAIM_OPS }).concat(
      'engine.instance.setParams',
    ) as (keyof typeof ENGINE_OPS)[]
    expect(ops).toHaveLength(9)
    for (const op of ops) {
      expect(ENGINE_OPS[op].kind).toBe('request')
      expect(ENGINE_OPS[op].roles).toEqual(['ui'])
    }
    const { frames, open } = setup('agent', { watch: () => () => {}, stop: async () => ({ ok: true }), ...noInstance })
    for (const [index, op] of ops.entries()) open(`a${index}`, op, { id: 'i-1', params: {} })
    expect(frames.map((frame) => frame.type === 'error' && frame.code)).toEqual(Array(9).fill('forbidden'))
  })

  it('pause / stopEntries / resume / stop：原因去空白，指令名对得上；参数 .strict()', async () => {
    const calls: unknown[] = []
    const { frames, open } = setup('ui', {
      watch: () => () => {},
      stop: async () => ({ ok: true }),
      claim: async () => ({ ok: true }),
      setParams: async () => ({ ok: true }),
      preview: async () => ({ ok: false as const, message: 'no preview' }),
      setPlanLevels: async () => ({ ok: true }),
      volumes: async () => ({ ok: false as const, message: 'no volumes' }),
      setLimits: async () => ({ ok: true }),
      confirmLimits: async () => ({ ok: true }),
      cancelLimits: async () => ({ ok: true }),
      release: async () => ({ ok: true }),
      resolve: async () => ({ ok: true }),
      setDrawdownGate: async () => ({ ok: true }),
      catalog: async () => ({ ok: false as const, message: 'no catalog' }),
      create: async () => ({ ok: false as const, message: 'no create' }),
      tradeLocked: async () => {},
      instance: async (...args) => {
        calls.push(args)
        return { ok: true }
      },
    })
    open('a', 'engine.instance.pause', { id: 'i-1', reason: ' 核对 ' })
    open('b', 'engine.instance.stopEntries', { id: 'i-1' })
    open('c', 'engine.instance.resume', { id: 'i-2', reason: '  ' })
    open('d', 'engine.instance.stop', { id: 'i-3', reason: '收盘' })
    open('e', 'engine.instance.pause', { id: 'i-1', extra: 1 })
    open('f', 'engine.instance.pause', {})
    open('g', 'engine.instance.pause', { id: '' })
    open('h', 'engine.instance.stop', { id: 'i-1', reason: 'x'.repeat(ENGINE_STOP_REASON_MAX + 1) })
    await flush()
    expect(calls).toEqual([
      ['pause', 'i-1', '核对'],
      ['stop_entries', 'i-1', undefined],
      ['resume', 'i-2', undefined],
      ['stop', 'i-3', '收盘'],
    ])
    expect(frames.filter((frame) => frame.type === 'error').map((frame) => frame.type === 'error' && frame.id)).toEqual(
      ['e', 'f', 'g', 'h'],
    )
  })

  it('setParams：带 id 和 params，其余键拒收，结果原样带回', async () => {
    const calls: unknown[] = []
    const { frames, open } = setup('ui', {
      ...noInstance,
      watch: () => () => {},
      stop: async () => ({ ok: true }),
      setParams: async (id, params) => {
        calls.push([id, params])
        return { ok: false, error: 'not_paused', message: 'running' }
      },
    })
    open('a', 'engine.instance.setParams', { id: 'i-1', params: { risk: '10' } })
    open('b', 'engine.instance.setParams', { id: 'i-1' })
    open('c', 'engine.instance.setParams', { id: 'i-1', params: {}, reason: 'x' })
    await flush()
    expect(calls).toEqual([['i-1', { risk: '10' }]])
    expect(frames.find((frame) => frame.type === 'data')).toMatchObject({
      body: { ok: false, error: 'not_paused', message: 'running' },
    })
    expect(frames.filter((frame) => frame.type === 'error').map((frame) => frame.type === 'error' && frame.id)).toEqual(
      ['b', 'c'],
    )
  })
})

describe('checkSetParams', () => {
  const snapshot = (state: string) =>
    engineSnapshotSchema.parse({
      ...INSTANCE_FRAME,
      instances: [{ ...INSTANCE_FRAME.instances[0], state }],
    })

  it('paused 且参数合法：放行', () => {
    expect(checkSetParams(snapshot('paused'), 'i-1', { entry_period: 30 })).toBeNull()
  })

  it('不在 paused、实例不存在、还没有帧：not_paused', () => {
    for (const state of ['running', 'entries_stopped', 'risk_paused', 'stopped', 'error'])
      expect(checkSetParams(snapshot(state), 'i-1', {})).toMatchObject({ ok: false, error: 'not_paused' })
    expect(checkSetParams(snapshot('paused'), 'nope', {})).toMatchObject({ error: 'not_paused' })
    expect(checkSetParams(null, 'i-1', {})).toMatchObject({ error: 'not_paused' })
  })

  it('参数不符合 schema：invalid_params，写明哪个键', () => {
    expect(checkSetParams(snapshot('paused'), 'i-1', { entry_period: 1000 })).toEqual({
      ok: false,
      error: 'invalid_params',
      message: 'entry_period: must be <= 200',
    })
    expect(checkSetParams(snapshot('paused'), 'i-1', { leverage: 3 })).toMatchObject({ error: 'invalid_params' })
  })
})

describe('引擎的指数写法换成普通十进制', () => {
  it.each([
    ['1E+2', '100'],
    ['4.572E+4', '45720'],
    ['1.5E+3', '1500'],
    ['-2.5E-3', '-0.0025'],
    ['1.23E+1', '12.3'],
    ['0E-8', '0'],
    ['-0E+2', '0'],
    ['12.30', '12.30'],
    ['abc', 'abc'],
  ])('%s → %s', (text, plain) => expect(plainDecimal(text)).toBe(plain))

  it('快照里的数到界面前已经是普通写法', () => {
    const parsed = engineSnapshotSchema.parse({
      ...INSTANCE_FRAME,
      account: { account_id: 'A', balances: [{ currency: 'USDT', total: '1E+4', free: '9.9E+3', locked: '1E+2' }] },
    })
    expect(parsed.account.balances[0]).toMatchObject({ total: '10000', free: '9900', locked: '100' })
  })
})

// 挂策略（k-atana attach.py 的 catalog 帧、instance.create）：样子取自 k-atana contracts/engine-bridge/examples/catalog.json（删减）
const CATALOG_FRAME = {
  v: 2,
  type: 'catalog',
  strategies: [
    {
      id: 'trend_donchian',
      name: '唐奇安突破趋势跟随',
      version: '1.0.53',
      status: 'research',
      markets: ['crypto'],
      summary: 'breakout',
      params_schema: {
        type: 'object',
        properties: {
          instrument_id: { type: 'string', default: 'BTC-USDT-SWAP.OKX', description: 'Nautilus 写法' },
          risk: { type: 'string', default: '30', description: '每笔打到初始止损亏多少 (计价币)' },
          entry_period: { type: 'integer', default: 20, description: '突破前多少根的最高/最低' },
          sides: { type: 'string', default: 'both', enum: ['both', 'long'] },
        },
      },
      instrument_param: 'instrument_id',
      attachable: true,
    },
    {
      id: 'funding_arb',
      name: '资金费套利',
      version: '1.0.48',
      status: 'research',
      markets: ['crypto'],
      summary: 'arb',
      params_schema: { type: 'object', properties: { spot_id: { type: 'string', default: 'BTC-USDT.OKX' } } },
      instrument_param: null,
      attachable: true,
    },
    {
      id: 'gold_tsmom',
      name: '黄金 ETF',
      version: '1.0.45',
      status: 'research',
      markets: ['ashare'],
      summary: 'gold',
      params_schema: { type: 'object', properties: {} },
      instrument_param: 'instrument_id',
      attachable: false,
      reason: '策略 gold_tsmom 的市场是 ashare, 这个节点 (sandbox) 只挂 crypto',
    },
  ],
  venues: [
    {
      account: 'OKX-SANDBOX-001',
      exec: 'sandbox',
      venue: 'OKX',
      market: 'crypto',
      instruments: ['BTC-USDT-SWAP.OKX', 'ETH-USDT-SWAP.OKX'],
    },
  ],
}

describe('挂策略', () => {
  const catalog = engineCatalogFrameSchema.parse(CATALOG_FRAME)

  it('catalog 帧换成驼峰；参数 schema 带说明与可选值；挂不了的带原因', () => {
    expect(catalog.strategies[0]).toMatchObject({
      id: 'trend_donchian',
      instrumentParam: 'instrument_id',
      attachable: true,
      reason: null,
    })
    expect(catalog.strategies[0]!.paramsSchema.properties.sides).toEqual({
      type: 'string',
      default: 'both',
      enum: ['both', 'long'],
    })
    expect(catalog.strategies[2]!.reason).toContain('ashare')
    expect(engineCatalogFrameSchema.safeParse({ ...CATALOG_FRAME, venues: [{ account: 'x' }] }).success).toBe(false)
  })

  const base = {
    catalogId: 'trend_donchian',
    name: 'td_btc',
    instrument: 'BTC-USDT-SWAP.OKX',
    params: { risk: '10', entry_period: 5 },
  }

  it('合规的过；品种参数在单独一栏，参数里再写一遍不算错', () => {
    expect(checkCreate(catalog, base)).toBeNull()
    expect(checkCreate(catalog, { ...base, params: { ...base.params, instrument_id: 'x' } })).toBeNull()
    expect(
      checkCreate(catalog, { catalogId: 'funding_arb', name: 'fa', params: { spot_id: 'ETH-USDT.OKX' } }),
    ).toBeNull()
  })

  it('按字段说哪里不对：实例名、品种、账户、参数类型与可选值、不认识的键', () => {
    expect(
      checkCreate(catalog, {
        ...base,
        name: 'bad name',
        instrument: 'SOL-USDT-SWAP.OKX',
        account: 'OKX-001',
        params: { risk: 10, sides: 'short', nope: 1 },
      }),
    ).toEqual({
      name: expect.any(String),
      instrument: expect.stringContaining('not tradable'),
      account: expect.stringContaining('OKX-SANDBOX-001'),
      risk: 'must be a string',
      sides: expect.stringContaining('one of'),
      nope: 'unknown parameter',
    })
    expect(checkCreate(catalog, { ...base, instrument: undefined })).toEqual({ instrument: 'pick an instrument' })
    expect(
      checkCreate(catalog, { catalogId: 'funding_arb', name: 'fa', instrument: 'BTC-USDT-SWAP.OKX', params: {} }),
    ).toMatchObject({ instrument: expect.stringContaining('parameters') })
  })

  it('挂不了的策略、库里没有的策略整单拒', () => {
    expect(checkCreate(catalog, { ...base, catalogId: 'gold_tsmom' })).toEqual({
      catalogId: expect.stringContaining('ashare'),
    })
    expect(checkCreate(catalog, { ...base, catalogId: 'nope' })).toMatchObject({ catalogId: expect.any(String) })
  })

  it('回执：instance.create 带新实例编号，instance.remove 照实例指令', () => {
    expect(
      engineAckSchema.parse({
        v: 2,
        type: 'ack',
        cmd: 'instance.create',
        id: 'td_btc',
        ok: true,
        instance: 'Trend-td_btc',
      }),
    ).toMatchObject({ instance: 'Trend-td_btc' })
    expect(
      engineAckSchema.safeParse({ v: 2, type: 'ack', cmd: 'instance.remove', id: 'Trend-x', ok: true }).success,
    ).toBe(true)
  })

  it('实例行的 unclaimed：带着就解析，已停止的行和旧引擎不带这个键', () => {
    const frame = (patch: object) =>
      engineSnapshotSchema.parse({ ...INSTANCE_FRAME, instances: [{ ...INSTANCE_FRAME.instances[0], ...patch }] })
        .instances[0]
    const unclaimed = [{ instrument_id: 'BTC-USDT-SWAP.OKX', quantity: '-1E+2', avg_price: '45720.1' }]
    expect(frame({ unclaimed })?.unclaimed).toEqual([
      { instrumentId: 'BTC-USDT-SWAP.OKX', quantity: '-100', avgPrice: '45720.1' },
    ])
    expect(frame({ unclaimed: [{ ...unclaimed[0], account: 'OKX-001', live: false }] })?.unclaimed).toEqual([
      { instrumentId: 'BTC-USDT-SWAP.OKX', quantity: '-100', avgPrice: '45720.1', account: 'OKX-001', live: false },
    ])
    expect(frame({ unclaimed: [] })?.unclaimed).toEqual([])
    expect(frame({})).not.toHaveProperty('unclaimed')
  })

  it('回执：认领仓位的两条指令认得，拒绝原因原样保留', () => {
    for (const cmd of ['instance.adopt_position', 'instance.leave_position']) {
      const ack = { v: 2, type: 'ack', cmd, id: 'Trend-x', ok: false, message: '实例 Trend-x 没有待认领的仓位' }
      expect(engineAckSchema.parse(ack)).toEqual(ack)
    }
  })

  it('op：认领带着仓位原样交给宿主，不带、空的、数量不是字符串都不收', async () => {
    const calls: unknown[] = []
    const { frames, open } = setup('ui', {
      ...noInstance,
      watch: () => () => {},
      stop: async () => ({ ok: true }),
      claim: async (command, id, positions) => {
        calls.push([command, id, positions])
        return { ok: true }
      },
    })
    const positions = [{ instrumentId: 'BTC-USDT-SWAP.OKX', quantity: '-0.50' }]
    open('a', 'engine.instance.adoptPosition', { id: 'i-1', positions })
    open('b', 'engine.instance.leavePosition', { id: 'i-1', positions })
    open('c', 'engine.instance.adoptPosition', { id: 'i-1' })
    open('d', 'engine.instance.adoptPosition', { id: 'i-1', positions: [] })
    open('e', 'engine.instance.adoptPosition', { id: 'i-1', positions: [{ ...positions[0], quantity: -0.5 }] })
    await flush()
    expect(calls).toEqual([
      ['adopt_position', 'i-1', positions],
      ['leave_position', 'i-1', positions],
    ])
    expect(frames.flatMap((frame) => (frame.type === 'error' ? [frame.id] : []))).toEqual(['c', 'd', 'e'])
  })

  it('op：catalog 与 create 只给 ui；ui 的 create 校验形状后原样交给宿主', async () => {
    const calls: unknown[] = []
    const host: EngineHost = {
      ...noInstance,
      watch: () => () => {},
      stop: async () => ({ ok: true }),
      catalog: async () => ({ ok: true, catalog }),
      create: async (input) => {
        calls.push(input)
        return { ok: true, id: 'Trend-td_btc' }
      },
    }
    const agent = setup('agent', host)
    agent.open('a', 'engine.catalog')
    agent.open('b', 'engine.instance.create', base)
    expect(agent.frames.map((frame) => frame.type === 'error' && frame.code)).toEqual(['forbidden', 'forbidden'])
    const ui = setup('ui', host)
    ui.open('c', 'engine.instance.create', base)
    ui.open('d', 'engine.instance.create', { ...base, name: 'has space' })
    ui.open('e', 'engine.catalog')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toEqual([base])
    expect(ui.frames.some((frame) => frame.type === 'error' && frame.id === 'd')).toBe(true)
    expect(ui.frames.some((frame) => frame.type === 'data' && frame.id === 'e')).toBe(true)
  })
})

describe('engine.lock.release', () => {
  const lock = {
    lock: 'halt',
    id: null,
    why: '面板停止',
    effect: '清掉停止记号',
    since: null,
    token: 't1',
    releasable: true,
  }

  it('只给界面；参数原样交给引擎一侧', async () => {
    const seen: unknown[] = []
    const host: EngineHost = {
      ...noInstance,
      watch: () => () => {},
      stop: async () => ({ ok: true }),
      release: async (input) => {
        seen.push(input)
        return { ok: true }
      },
    }
    const params = { lock: 'drawdown', id: 'trend-btc', token: 't1' }
    const agent = setup('agent', host)
    agent.open('a', 'engine.lock.release', params)
    expect(agent.frames[0]).toMatchObject({ type: 'error', code: 'forbidden' })
    const ui = setup('ui', host)
    ui.open('b', 'engine.lock.release', params)
    ui.open('c', 'engine.lock.release', { lock: 'halt', id: null })
    await flush()
    expect(seen).toEqual([params])
  })

  it('快照带锁原样转；引擎的长文字截断，不丢整帧；老引擎不带就没有这个键', () => {
    const long = '长'.repeat(ENGINE_PROSE_MAX + 50)
    const engine = { node: 'katana-engine', exec: 'replay', venue: 'OKX', state: 'running', ts: START }
    const frame = {
      v: 2,
      type: 'snapshot',
      engine,
      account: { account_id: null, balances: [] },
      strategies: [],
      orders: [],
      fills: [],
      positions: [],
      instances: [],
    }
    const parsed = engineSnapshotSchema.parse({
      ...frame,
      engine: { ...engine, halted: long, locks: [lock, { ...lock, lock: 'daily_loss', why: long, effect: long }] },
    })
    expect(parsed.engine.locks?.[0]).toEqual(lock)
    expect(parsed.engine.locks?.[1]?.why).toHaveLength(ENGINE_PROSE_MAX)
    expect(parsed.engine.locks?.[1]?.effect.endsWith('…')).toBe(true)
    expect(parsed.engine.halted).toHaveLength(ENGINE_PROSE_MAX)
    expect(engineSnapshotSchema.parse(frame).engine).not.toHaveProperty('locks')
    expect(
      engineAckSchema.parse({ v: 2, type: 'ack', cmd: 'lock.release', ok: false, message: long }).message,
    ).toHaveLength(ENGINE_PROSE_MAX)
  })

  it('连亏暂停、不认识的锁、缺字段的锁都留着；缺字段的解不了', () => {
    const engine = { node: 'katana-engine', exec: 'replay', venue: 'OKX', state: 'running', ts: START }
    const parsed = engineSnapshotSchema.parse({
      ...INSTANCE_FRAME,
      engine: {
        ...engine,
        locks: [
          { ...lock, lock: 'loss_streak', id: 'trend-btc' },
          { ...lock, lock: 'moon_phase' },
          { lock: 'half' },
          7,
        ],
      },
    })
    expect(parsed.instances).toHaveLength(INSTANCE_FRAME.instances.length)
    expect(parsed.engine.locks).toMatchObject([
      { lock: 'loss_streak', releasable: true },
      { lock: 'moon_phase', releasable: true },
      { lock: 'half', releasable: false },
      { lock: 'unknown', releasable: false },
    ])
    expect(
      ENGINE_OPS['engine.lock.release'].params.safeParse({ lock: 'moon_phase', id: null, token: 't1' }).success,
    ).toBe(true)
  })
})

describe('实例上限与启动预估的帧', () => {
  const frame = () => ({
    ...INSTANCE_FRAME,
    strategies: [
      {
        strategy_id: 'trend-btc',
        plan_id: null,
        instrument_id: 'BTC-USDT-SWAP.OKX',
        side: 'flat',
        state: 'RUNNING',
        done: false,
        entry_price: null,
        stop_price: null,
        extreme: null,
        errors: [],
        limits: { max_notional: '1E+3', max_position_notional: null },
        places_stop: false,
      },
    ],
    instances: [
      {
        id: 'trend-btc',
        catalog_id: 'trend_donchian',
        catalog_version: '1.0.0',
        account: 'OKX-001',
        symbols: ['BTC-USDT-SWAP.OKX'],
        params: {},
        state: 'needs_setup',
        fills_today: 0,
        pnl_today: '0',
        own_limits: { max_notional: null, max_position_notional: '5E+3' },
        setup_missing: [
          {
            code: 'max_notional_missing',
            message: '没设单笔额度 max_notional',
            param: 'max_notional',
            shortfall: null,
          },
        ],
        limits_pending: {
          max_position_notional: {
            value: '8000',
            confirmable_at: '2026-12-27T00:00:00+00:00',
            expires_at: '2027-01-03T00:00:00+00:00',
          },
        },
      },
    ],
  })

  it('快照：待设置、缺什么、自身与生效上限、没有止损、待确认的放宽', () => {
    const snapshot = engineSnapshotSchema.parse(frame())
    expect(snapshot.strategies[0]).toMatchObject({
      limits: { maxNotional: '1000', maxPositionNotional: null },
      placesStop: false,
    })
    expect(snapshot.instances[0]).toMatchObject({
      state: 'needs_setup',
      ownLimits: { maxNotional: null, maxPositionNotional: '5000' },
      setupMissing: [{ code: 'max_notional_missing', message: '没设单笔额度 max_notional' }],
      limitsPending: [
        {
          field: 'maxPositionNotional',
          value: '8000',
          confirmableAt: Date.parse('2026-12-27T00:00:00Z'),
          expiresAt: Date.parse('2027-01-03T00:00:00Z'),
        },
      ],
    })
    expect(snapshot.engine).not.toHaveProperty('realMoney')
  })

  it('引擎给人看的话超长就截断，整帧照样收下', () => {
    const long = '长'.repeat(5000)
    const base = frame()
    const [instance] = base.instances
    const snapshot = engineSnapshotSchema.parse({
      ...base,
      instances: [{ ...instance, note: long, setup_missing: [{ ...instance.setup_missing[0], message: long }] }],
    })
    const cut = `${'长'.repeat(1999)}…`
    expect(snapshot.instances[0]).toMatchObject({ note: cut, setupMissing: [{ message: cut }] })
    expect(
      enginePreviewFrameSchema.parse({ v: 2, type: 'preview', ok: false, message: long, reason: long }),
    ).toMatchObject({ message: cut, preview: { reason: cut } })
  })

  it('回执认实例上限的三条指令与 loosens；预估 ok=false 只带原因', () => {
    for (const cmd of ['instance.limits', 'instance.limits.confirm', 'instance.limits.cancel'])
      expect(engineAckSchema.safeParse({ v: 2, type: 'ack', cmd, id: 'a', ok: true }).success).toBe(true)
    expect(
      engineAckSchema.parse({ v: 2, type: 'ack', cmd: 'instance.limits', ok: false, loosens: ['max_notional'] })
        .loosens,
    ).toEqual(['max_notional'])
    expect(
      enginePreviewFrameSchema.parse({ v: 2, type: 'preview', id: null, ok: false, message: '要给 catalog_id' }),
    ).toMatchObject({ ok: false, message: '要给 catalog_id', preview: { estimate: null, suggested: null } })
  })

  it('改上限的 op：至少一项、只认这两项、金额大于 0', () => {
    const params = ENGINE_OPS['engine.instance.setLimits'].params
    const base = { id: 'a', confirmed: false }
    expect(params.safeParse({ ...base, values: { maxNotional: '10' } }).success).toBe(true)
    for (const values of [{}, { maxNotional: '0' }, { max_daily_loss: '1' }])
      expect(params.safeParse({ ...base, values }).success).toBe(false)
  })
})

describe('平仓并停止（k-atana#3764）', () => {
  const row = {
    id: 'trend-btc',
    catalog_id: 'trend_donchian',
    catalog_version: '1.0.0',
    account: 'OKX-001',
    symbols: ['BTC-USDT-SWAP.OKX'],
    params: {},
    state: 'entries_stopped',
  }
  const parse = (extra: Record<string, unknown>) =>
    engineSnapshotSchema.parse({
      v: 2,
      type: 'snapshot',
      engine: { node: 'n', exec: 'sandbox', venue: 'OKX', state: 'running', ts: 1 },
      account: { account_id: null, balances: [] },
      strategies: [],
      instances: [{ ...row, ...extra }],
      orders: [],
      fills: [],
      positions: [],
    }).instances[0]!

  it.each(['', ' ', 'abc', '-1', 'Infinity', '1e309', '0x10'])('数量 %j 无效时整张平仓清单不可用', (quantity) => {
    const row = { instrument_id: 'BTC-USDT-SWAP.OKX', side: 'LONG', quantity: '1E-2' }
    const bad = { ...row, quantity }
    const mixed = parse({ own_positions: [row, bad] })
    expect(mixed.ownPositions).toBeUndefined()
    expect(mixed.invalidClosePositions).toBe(true)
    const unconfirmed = parse({ own_positions: [row], unconfirmed_positions: [bad] })
    expect(unconfirmed.ownPositions).toBeUndefined()
    expect(unconfirmed.invalidClosePositions).toBe(true)
  })

  it('清单接受零和引擎的十进制指数写法', () => {
    const row = { instrument_id: 'BTC-USDT-SWAP.OKX', side: 'LONG', quantity: '1E-2' }
    expect(parse({ own_positions: [row, { ...row, quantity: '0' }] }).ownPositions?.map((p) => p.quantity)).toEqual([
      '0.01',
      '0',
    ])
  })

  it('own_positions 原样带出；没带、有一行读不懂都当没带', () => {
    const own = { instrument_id: 'BTC-USDT-SWAP.OKX', side: 'LONG', quantity: '2E-2' }
    expect(parse({ own_positions: [own] }).ownPositions).toEqual([
      { instrumentId: 'BTC-USDT-SWAP.OKX', side: 'LONG', quantity: '0.02' },
    ])
    expect(parse({ own_positions: [] }).ownPositions).toEqual([])
    expect(parse({}).ownPositions).toBeUndefined()
    expect(parse({ own_positions: [own, { instrument_id: 'x' }] }).ownPositions).toBeUndefined()
    expect(parse({ own_positions: [{ ...own, side: 'FLAT' }] }).ownPositions).toBeUndefined()
  })

  it('unconfirmed_positions 单独带出；读不懂时连 own_positions 也不认', () => {
    const row = { instrument_id: 'BTC-USDT-SWAP.OKX', side: 'SHORT', quantity: '1' }
    expect(parse({ own_positions: [], unconfirmed_positions: [row] })).toMatchObject({
      ownPositions: [],
      unconfirmedPositions: [{ instrumentId: 'BTC-USDT-SWAP.OKX', side: 'SHORT', quantity: '1' }],
    })
    expect(parse({ own_positions: [], unconfirmed_positions: [] })).not.toHaveProperty('unconfirmedPositions')
    expect(parse({ own_positions: [row], unconfirmed_positions: [{ side: 'LONG' }] }).ownPositions).toBeUndefined()
  })

  it('指令名与回执', () => {
    expect(ENGINE_INSTANCE_OPS['engine.instance.closeStop']).toBe('close_stop')
    const ack = { v: 2, type: 'ack', cmd: 'instance.close_stop', id: 'trend-btc', ok: false, message: '读不到持仓' }
    expect(engineAckSchema.parse(ack)).toMatchObject({ ok: false, message: '读不到持仓' })
  })
})

it('回撤线锁着写风控暂停，停了、出错的照实写', () => {
  const drawdown = { stop: '100', currency: 'USDT', peakPnl: '0', pnl: '-120', tripped: true, reason: null }
  const shown = (state: 'running' | 'paused' | 'stopped' | 'error', tripped = true) =>
    shownInstanceState({ state, drawdown: { ...drawdown, tripped } })
  expect([shown('running'), shown('paused')]).toEqual(['risk_paused', 'risk_paused'])
  expect([shown('stopped'), shown('error')]).toEqual(['stopped', 'error'])
  expect(shown('running', false)).toBe('running')
  expect(shownInstanceState({ state: 'running' })).toBe('running')
})
