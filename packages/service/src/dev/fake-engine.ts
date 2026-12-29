// SPDX-License-Identifier: AGPL-3.0-only
// 假的引擎桥（测试用）：本机一个真的 WebSocket，照 k-atana engine_node 的协议 v2 推快照、收停止与实例指令。
// 真引擎是 Python 的 Nautilus 节点（不在这个仓库）；这里只模仿它的线上行为，帧的样子取自它的 snapshot.py。
// 停止指令照 k-atana #220 的 bridge.py 记一条人工干预（原因去空白，没填记「panel stop (未填)」），并随之后的快照发出（interventions）：
// 现在的真引擎只写进自己的 interventions.jsonl、快照里不带（#708）；要模仿它，推的帧里自己写 interventions: undefined。

import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { checkParams, parseParamsSchema } from '@katanaview/market/wire/engine-params'
import { plainDecimal, type EngineInstanceCommand, type EngineInstanceState } from '@katanaview/market/wire/engine'

type Frame = Record<string, unknown>

/** 参数 schema（JSON Schema 子集），默认策略库条目带它。 */
export const FAKE_PARAMS_SCHEMA = {
  type: 'object',
  properties: {
    risk: { type: 'string', title: 'Risk per trade', default: '30' },
    entry_period: { type: 'integer', title: 'Entry period', minimum: 2, maximum: 200, default: 20 },
    atr_period: { type: 'integer', title: 'ATR period', minimum: 2, maximum: 200, default: 20 },
  },
}

/**
 * 实例的状态迁移表（ADR 0042 第 2、3 条，照 Freqtrade /pause /stopbuy /start /stop）：指令 → 当前状态 → 之后的状态。
 * 表里没有的就是非法迁移，假引擎回失败。风控暂停只由服务切进去，指令切不进。
 */
export const INSTANCE_TRANSITIONS: Record<
  EngineInstanceCommand,
  Partial<Record<EngineInstanceState, EngineInstanceState>>
> = {
  pause: { running: 'paused', entries_stopped: 'paused' },
  stop_entries: { running: 'entries_stopped' },
  resume: { paused: 'running', entries_stopped: 'running', risk_paused: 'running' },
  stop: {
    running: 'stopped',
    paused: 'stopped',
    entries_stopped: 'stopped',
    risk_paused: 'stopped',
    error: 'stopped',
    needs_setup: 'stopped',
  },
  // 平仓并停止：受理后是 entries_stopped 加一句说明（k-atana 没有专门的状态），之后由 closeOut 走到 stopped 或留着。
  close_stop: {
    running: 'entries_stopped',
    paused: 'entries_stopped',
    entries_stopped: 'entries_stopped',
    error: 'entries_stopped',
    needs_setup: 'entries_stopped',
  },
  // 删：只删停了的；删掉后实例从帧里消失（applyInstance 里特办）
  remove: { stopped: 'stopped', error: 'stopped' },
}

/** tv_signal 参数表里问模型的那几项和必填项，照 k-atana attach.form_schema 的样子（d56c27afb）。 */
const TV_SIGNAL_PARAMS_SCHEMA = {
  type: 'object',
  properties: {
    instrument_id: { type: 'string', default: 'BTC-USDT-SWAP.OKX', title: '品种' },
    amount: { type: 'string', default: '50', title: '每次金额', unit: 'USDT' },
    model_url: {
      type: 'string',
      default: '',
      title: 'AI 接口地址',
      description: 'OpenAI 兼容接口, 到 /v1; 留空不问模型',
    },
    model: { type: 'string', default: '', title: 'AI 模型名', description: '和接口地址一起填' },
    model_key_env: {
      type: 'string',
      default: '',
      title: 'AI 密钥环境变量名',
      description: '放接口密钥的环境变量名, 这里不填密钥本身; 接口不要密钥就留空',
    },
    model_every_secs: {
      type: 'integer',
      default: 3600,
      title: 'AI 询问间隔',
      unit: '秒',
      description: '多久问一次模型',
    },
  },
}

/** 挂策略的 catalog 回答（k-atana attach.catalog_reply 的样子）：一个能挂、一个市场不对挂不了。 */
export function catalogFrame(): Frame {
  return {
    v: 2,
    type: 'catalog',
    strategies: [
      {
        id: 'trend_donchian',
        name: 'Donchian breakout trend',
        version: '1.0.0',
        status: 'research',
        markets: ['crypto'],
        summary: 'Close breaks the prior N-bar channel; initial stop 2 ATR, trailing stop 3 ATR',
        params_schema: FAKE_PARAMS_SCHEMA,
        instrument_param: 'instrument_id',
        attachable: true,
      },
      {
        id: 'tv_signal',
        name: 'TradingView 信号触发',
        version: '1.0.0',
        status: 'research',
        markets: ['crypto'],
        summary: '本机收件目录里出现登记过的告警信号 (或配了模型时模型给出方向) 时买一份或全部卖出',
        params_schema: TV_SIGNAL_PARAMS_SCHEMA,
        instrument_param: 'instrument_id',
        attachable: true,
      },
      {
        id: 'gold_tsmom',
        name: 'Gold ETF momentum',
        version: '1.0.0',
        status: 'research',
        markets: ['ashare'],
        summary: 'Hold the gold ETF while its N-day return is positive',
        params_schema: { type: 'object', properties: {} },
        instrument_param: 'instrument_id',
        attachable: false,
        reason: 'market is ashare, this node only attaches crypto',
      },
    ],
    venues: [
      {
        account: 'OKX-001',
        exec: 'replay',
        venue: 'OKX',
        market: 'crypto',
        instruments: ['BTC-USDT-SWAP.OKX', 'ETH-USDT-SWAP.OKX', 'SOL-USDT-SWAP.OKX'],
      },
    ],
  }
}

/** market.volumes 的回答：数是编的，照 k-atana attach.volumes_reply 从大到小。 */
export function volumesFrame(): Frame {
  return {
    v: 2,
    type: 'market.volumes',
    ok: true,
    instruments: [
      { instrument: 'BTC-USDT-SWAP.OKX', quote_volume_24h: '4200000000' },
      { instrument: 'ETH-USDT-SWAP.OKX', quote_volume_24h: '2100000000' },
      { instrument: 'BTC-USDT.OKX', quote_volume_24h: '900000000' },
      { instrument: 'SOL-USDT-SWAP.OKX', quote_volume_24h: '650000000' },
    ],
  }
}

/** 桥上的实例（snake_case）。 */
export type FakeInstance = {
  id: string
  catalog_id: string
  catalog_version: string
  account: string
  symbols: string[]
  params: Record<string, unknown>
  state: EngineInstanceState
  /** 实例自己的上限；不支持限额的旧引擎（limits 为 false）不带。 */
  own_limits?: {
    max_notional: string | null
    max_position_notional: string | null
    drawdown_stop?: string | null
    max_consecutive_losses?: string | null
    loss_pause_minutes?: string | null
    max_hold_minutes?: string | null
    take_profit_steps?: string | null
    volume_top?: string | null
  }
  /** 实例回撤线（k-atana#3831）；没设线也没锁是 null。 */
  drawdown?: {
    stop: string | null
    currency: string | null
    peak_pnl: string | null
    pnl: string | null
    tripped: boolean
    reason: string | null
  } | null
  consecutive_losses?: number
  take_profit_supported?: boolean
  /** 等确认的放宽（k-atana instance.limits）。 */
  limits_pending?: Record<string, { value: string | null; confirmable_at: string; expires_at: string }>
  holdings?: { instrument_id: string; max_hold_until: number | null; take_profit_done: number }[]
  no_stop?: { instrument_id: string; reason: string; by_design?: boolean }[]
  unclaimed?: { instrument_id: string; quantity: string; avg_price: string; account?: string; live?: boolean }[]
  /** 「平仓并停止」会平掉的仓（k-atana#3764）；旧引擎不带。 */
  own_positions?: { instrument_id: string; side: 'LONG' | 'SHORT'; quantity: string }[]
  close_unfinished?: boolean
  /** 有仓但归属没确认、不会自动平的。 */
  unconfirmed_positions?: { instrument_id: string; side: 'LONG' | 'SHORT'; quantity: string }[]
  note?: string
}

const NO_EXITS = {
  max_consecutive_losses: null,
  loss_pause_minutes: null,
  max_hold_minutes: null,
  take_profit_steps: null,
  volume_top: null,
}
const EXIT_KEYS = Object.keys(NO_EXITS) as (keyof typeof NO_EXITS)[]
const NO_CAPS = { max_notional: null, max_position_notional: null, drawdown_stop: null, ...NO_EXITS }

/** 默认两个实例：一个运行中、一个暂停着（暂停的能直接测改参数）。 */
export const defaultInstances = (): FakeInstance[] => [
  {
    id: 'trend-btc',
    catalog_id: 'trend_donchian',
    catalog_version: '1.0.0',
    account: 'OKX-001',
    symbols: ['BTC-USDT-SWAP.OKX'],
    params: { risk: '30', entry_period: 20, atr_period: 20 },
    state: 'running',
    own_limits: NO_CAPS,
  },
  {
    id: 'trend-eth',
    catalog_id: 'trend_donchian',
    catalog_version: '1.0.0',
    account: 'OKX-001',
    symbols: ['ETH-USDT-SWAP.OKX'],
    params: { risk: '30', entry_period: 55, atr_period: 20 },
    state: 'paused',
    own_limits: NO_CAPS,
  },
]

export type FakeEngine = {
  /** 非空时改价被场所拒：回这句原因，价不变。 */
  planRefusal?: string
  /** planRefusal 回执里带的 outcome（k-atana#4132）；默认 refused，空串是不带。 */
  planOutcome?: string
  url: string
  /** 推一帧快照给所有连着的客户端，并留给之后连上的。 */
  push(frame: Frame): void
  /** 收到的指令（原样）。 */
  commands: unknown[]
  /** 收到的停止记成的人工干预（桥上的样子，snake_case）；推快照时带上，帧里自己有 interventions 键的除外。 */
  interventions: Frame[]
  /**
   * 引擎现在的实例；push 带 instances 的帧会换成那一帧的，之后的指令改它、补推的帧带它。
   * ack.mode 为 fail 时指令照样失败不改状态，silent 不回也不改，idle 回成功但状态没变。
   */
  instances: FakeInstance[]
  /** 「平仓并停止」受理后怎么走（按实例 id，没写的是 closed）：平完停下 / 超时没平完。 */
  closeOutcome: Record<string, 'closed' | 'unfinished'>
  /** 受理到出结果隔多久（毫秒）。 */
  closeDelayMs: number
  /** 引擎说哪一版桥协议：1 推没有 instances / params_schema 的 v1 帧、回执带 v:1（测未升级的引擎）；默认 2。 */
  protocol: 1 | 2
  /** 停止回执怎么回：ok、失败、或者不回（测超时）。 */
  ack: { mode: 'ok' | 'fail' | 'silent' | 'idle'; message?: string; dropInstanceAck?: boolean }
  /** 引擎认不认限额与预估：yes 认；ignored 回执说好、快照里却没记下（测核对）；old 不认识 preview、丢掉限额（25538f88 那样的旧引擎）。 */
  limits: 'yes' | 'ignored' | 'old'
  /** 引擎的全部成交历史（从旧到新）；fills 分页请求按它回答。 */
  fillHistory: Frame[]
  /** 引擎发一个下单帧（order.submit / amend / cancel）给本机服务（#1490）。 */
  send(frame: Frame): void
  /** 服务回的 order.ack / order.reject（原样）。 */
  orderReplies: Frame[]
  /** 服务发来的 order.update / order.fill（原样，按收到的次序，#1493）。 */
  orderUpdates: Frame[]
  /** catalog 查询回什么（整帧原样发）；默认 catalogFrame()。 */
  catalog: Frame
  /** 断开所有客户端（测重连）。 */
  drop(): void
  close(): Promise<void>
}

/** 一帧快照的样子（k-atana engine_node/snapshot.py 的字段）；overrides 盖在顶层上。 */
export function bridgeFrame(overrides: Frame = {}): Frame {
  return {
    v: 2,
    type: 'snapshot',
    engine: { node: 'katana-engine', exec: 'replay', venue: 'OKX', state: 'running', ts: 1_790_000_000_000, locks: [] },
    account: { account_id: 'OKX-001', balances: [{ currency: 'USDT', total: '10000', free: '9990', locked: '10' }] },
    strategies: [
      {
        strategy_id: 'Plan-demo',
        plan_id: 'demo',
        instrument_id: 'BTC-USDT-SWAP.OKX',
        side: 'long',
        state: 'RUNNING',
        done: false,
        entry_price: '67221',
        stop_price: '68931',
        extreme: '69531',
        errors: [],
        catalog_id: null,
        catalog_version: null,
      },
    ],
    // 策略库（k-atana #197 起每帧都带）；人写的计划不在库里，上面 catalog_id 为 null。
    catalog: [
      {
        id: 'trend_donchian',
        name: 'Donchian breakout trend',
        version: '1.0.0',
        status: 'research',
        markets: ['crypto'],
        entry: 'strategy:TrendStrategy',
        config: 'strategy:TrendConfig',
        summary: 'Close breaks the prior N-bar channel; initial stop 2 ATR, trailing stop 3 ATR',
        sources: ['Curtis Faith, Way of the Turtle, 2007, ch. 5-6'],
        params: { instrument_id: 'BTC-USDT-SWAP.OKX', risk: '30', entry_period: 20, atr_period: 20 },
        params_schema: FAKE_PARAMS_SCHEMA,
        path: 'backend/app/execution/strategies/trend_donchian',
      },
    ],
    instances: defaultInstances(),
    instruments: [
      { instrument_id: 'BTC-USDT-SWAP.OKX', multiplier: '1', price_increment: '0.1', size_increment: '0.001' },
    ],
    orders: [
      {
        client_order_id: 'O-1',
        venue_order_id: 'OKX-1-1',
        strategy_id: 'Plan-demo',
        instrument_id: 'BTC-USDT-SWAP.OKX',
        order_side: 'BUY',
        order_type: 'MARKET',
        order_status: 'FILLED',
        quantity: '0.01',
        filled_qty: '0.01',
        price: null,
        trigger_price: null,
        avg_px: '67221',
        reduce_only: false,
        plan_id: 'demo',
        role: 'entry',
        ts_last: 1_790_000_000_000,
      },
      {
        client_order_id: 'O-2',
        venue_order_id: 'OKX-1-2',
        strategy_id: 'Plan-demo',
        instrument_id: 'BTC-USDT-SWAP.OKX',
        order_side: 'SELL',
        order_type: 'STOP_MARKET',
        order_status: 'ACCEPTED',
        quantity: '0.01',
        filled_qty: '0',
        price: null,
        trigger_price: '68931',
        avg_px: null,
        reduce_only: true,
        plan_id: 'demo',
        role: 'stop',
        ts_last: 1_790_000_000_000,
      },
    ],
    fills: [
      {
        trade_id: 'T-1',
        client_order_id: 'O-1',
        venue_order_id: 'OKX-1-1',
        strategy_id: 'Plan-demo',
        instrument_id: 'BTC-USDT-SWAP.OKX',
        order_side: 'BUY',
        last_qty: '0.01',
        last_px: '67221',
        commission: '0.336105',
        commission_currency: 'USDT',
        ts_event: 1_790_000_000_000,
      },
    ],
    positions: [
      {
        instrument_id: 'BTC-USDT-SWAP.OKX',
        strategy_id: 'Plan-demo',
        position_side: 'LONG',
        quantity: '0.01',
        avg_px_open: '67221',
        realized_pnl: '-0.336105',
        unrealized_pnl: '23.1',
        ts_opened: 1_790_000_000_000,
      },
    ],
    ...overrides,
  }
}

/** v2 的帧退回 v1 的样子：版本号 1，没有 instances，策略库条目没有 params_schema。 */
function toV1(frame: Frame): Frame {
  const { instances: _instances, ...rest } = frame
  const catalog = (frame.catalog as Frame[] | undefined)?.map(({ params_schema: _schema, ...entry }) => entry)
  return { ...rest, v: 1, ...(catalog ? { catalog } : {}) }
}

export async function startFakeEngine(): Promise<FakeEngine> {
  /** 照 k-atana drawdown_settings.apply（#4097）：放宽要确认，真钱不能关，写完换进下一帧快照。 */
  const setDrawdownGate = (engine: Frame, gate: Frame, command: Frame) => {
    const enabled = command.enabled === true
    if (!enabled && engine.real_money === true) return { ok: false, message: '实盘必须有回撤线, 不能关; 可以改线' }
    const loosens = !gate.enabled
      ? []
      : !enabled
        ? ['enabled']
        : (['warn_pct', 'stop_pct'] as const).filter((key) => Number(command[key]) > Number(gate[key]))
    if (loosens.length > 0 && command.confirmed !== true)
      return { ok: false, loosens, message: '这是放宽, 确认后带 confirmed=true 再发一次' }
    const rest = (gate.missing as string[]).filter((reason) => !reason.startsWith('katana.toml 没配'))
    const missing = enabled ? rest : ['katana.toml 没配 [risk.drawdown] warn_pct / stop_pct', ...rest]
    const next = {
      ...gate,
      enabled,
      warn_pct: enabled ? command.warn_pct : null,
      stop_pct: enabled ? command.stop_pct : null,
      missing,
      since: Date.now(),
    }
    lastFrame = { ...lastFrame, engine: { ...engine, drawdown_gate: next } }
    return { ok: true, message: '已写入, 下一次账户快照起生效', ...(loosens.length > 0 ? { loosens } : {}) }
  }
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const clients = new Set<WebSocket>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let last: string | null = null
  let lastFrame: Frame | null = null
  const emit = (frame: Frame) => {
    lastFrame = frame
    const v2 = 'instances' in frame ? { ...frame, instances: fake.instances } : frame
    const withInstances = fake.protocol === 1 ? toV1(v2) : v2
    last = JSON.stringify(
      'interventions' in withInstances ? withInstances : { ...withInstances, interventions: fake.interventions },
    )
    for (const client of clients) client.send(last)
  }
  const record = (action: string, id: string, reason: unknown, extra: Frame = {}) =>
    fake.interventions.push({
      recorded_at: new Date().toISOString(),
      action,
      source: 'panel',
      instance: id,
      reason: (typeof reason === 'string' ? reason.trim() : '') || `panel ${action} (未填)`,
      ...extra,
    })
  /** 挂策略：实例名不重、品种没被占就挂上（编号照真引擎的 <策略类>-<实例名>）。 */
  const create = (
    command: Record<string, unknown>,
  ): { ok: true; instance: string } | { ok: false; message: string } => {
    const id = `Trend-${String(command.id)}`
    const instrument = typeof command.instrument === 'string' ? command.instrument : 'BTC-USDT-SWAP.OKX'
    if (fake.instances.some((item) => item.id === id)) return { ok: false, message: `instance ${id} already exists` }
    const owner = fake.instances.find((item) => item.symbols.includes(instrument))
    if (owner) return { ok: false, message: `${instrument} already belongs to instance ${owner.id}` }
    const listed = (fake.catalog.strategies as { id: string; version: string }[]).find(
      (item) => item.id === command.catalog_id,
    )
    fake.instances.push({
      id,
      catalog_id: String(command.catalog_id),
      catalog_version: listed?.version ?? '1.0.0',
      account: 'OKX-001',
      symbols: [instrument],
      params: { ...(command.params as Record<string, unknown>), instrument_id: instrument },
      state: 'running',
      ...(fake.limits === 'old' ? {} : { own_limits: fake.limits === 'yes' ? capsIn(command, NO_CAPS) : NO_CAPS }),
      ...(fake.limits === 'yes' ? lineOf(capsIn(command, NO_CAPS).drawdown_stop) : {}),
    })
    record('instance.create', id, command.reason)
    return { ok: true, instance: id }
  }
  /** 设了线的实例带上回撤账（刚挂上，盈亏是 0）。 */
  const lineOf = (stop: string | null | undefined) =>
    stop ? { drawdown: { stop, currency: 'USDT', peak_pnl: '0', pnl: '0', tripped: false, reason: null } } : {}
  const capsIn = (from: Record<string, unknown>, base: NonNullable<FakeInstance['own_limits']>) => ({
    max_notional: typeof from.max_notional === 'string' ? from.max_notional : base.max_notional,
    max_position_notional:
      typeof from.max_position_notional === 'string' ? from.max_position_notional : base.max_position_notional,
    drawdown_stop: from.drawdown_stop === undefined ? base.drawdown_stop : (from.drawdown_stop as string | null),
    // 出场设置：字符串是改、null 是撤；现值里没这几个键的实例当旧引擎，照样丢掉。
    ...('max_hold_minutes' in base
      ? Object.fromEntries(
          EXIT_KEYS.map((key) => [key, from[key] === undefined ? base[key] : (from[key] as string | null)]),
        )
      : {}),
  })
  /** 启动预估：数是编的，建议上限固定；字段照 k-atana preview.py。 */
  const preview = (command: Record<string, unknown>): Frame =>
    fake.limits === 'old'
      ? { v: 2, type: 'error', message: `不认识的指令: 'preview'` }
      : fake.ack.mode === 'fail'
        ? { v: 2, type: 'preview', id: command.id, ok: false, message: fake.ack.message ?? 'refused' }
        : {
            v: 2,
            type: 'preview',
            id: command.id,
            ok: true,
            currency: 'USDT',
            equity: '10000',
            price: '67221',
            estimate: {
              quantity: '0.003',
              notional: '201.663',
              equity_pct: '2.01663',
              margin_upper_bound: '201.663',
              // Donchian 挂场所止损（真引擎同此），别让截图写成没有止损
              has_stop: command.catalog_id === 'trend_donchian',
              stop_price: command.catalog_id === 'trend_donchian' ? '66221' : null,
              stop_distance: command.catalog_id === 'trend_donchian' ? '1000' : null,
              max_loss: command.catalog_id === 'trend_donchian' ? '3' : null,
              exceeds_max_notional: Number(command.max_notional ?? 'Infinity') < 201.663,
              no_order_reason: null,
            },
            suggested: {
              max_notional: '1000',
              max_position_notional: '2000',
              max_position_quantity: '0.03',
              drawdown_stop: '1500',
              min_equity: null,
            },
          }
  /** 实例指令：按迁移表改状态，非法迁移回失败原因；成功的记一条干预。 */
  const applyInstance = (
    command: Record<string, unknown>,
  ): { ok: true } | { ok: false; message: string; loosens?: string[]; outcome?: string } => {
    const id = String(command.id)
    const instance = fake.instances.find((item) => item.id === id)
    if (!instance) return { ok: false, message: `unknown instance "${id}"` }
    const name = String(command.type).slice('instance.'.length)
    // 照 k-atana：平仓途中对这个实例的别的指令一律不接。
    if (closing.has(id)) return { ok: false, message: `实例 ${id} 正在平仓, 等它停下再操作` }
    if (name === 'adopt_position' || name === 'leave_position') {
      // 照 k-atana own_position.answer_position：带来的要和场上待认领的逐条一致。
      const current = instance.unclaimed ?? []
      if (!current.length) return { ok: false, message: `实例 ${id} 没有待认领的仓位` }
      if (!['running', 'paused', 'entries_stopped'].includes(instance.state))
        return { ok: false, message: `cannot ${name} instance "${id}" while it is ${instance.state}` }
      const listed = (items: readonly { instrument_id: string; quantity: string }[]) =>
        items
          .map((item) => `${item.instrument_id} ${plainDecimal(item.quantity)}`)
          .sort()
          .join(', ') || '无'
      const shown = listed((command.positions ?? []) as { instrument_id: string; quantity: string }[])
      if (shown !== listed(current))
        return { ok: false, message: `仓位已从 ${shown} 变成 ${listed(current)}, 请重新确认` }
      delete instance.unclaimed
      record(command.type as string, id, undefined)
      return { ok: true }
    }
    if (name === 'limits' && instance.own_limits) {
      // 假引擎是模拟账户：放宽要 confirmed，确认了立刻生效
      const before = instance.own_limits
      const next = capsIn((command.values ?? {}) as Record<string, unknown>, before)
      const loosens: string[] = (['max_notional', 'max_position_notional', 'drawdown_stop'] as const).filter(
        (field) => before[field] != null && (next[field] === null || Number(next[field]) > Number(before[field])),
      )
      // 照 k-atana live_limits.loosened：撤掉、止盈改动、暂停分钟调小、笔数和持仓时间调大都算放宽。
      for (const key of EXIT_KEYS) {
        const [old, now] = [before[key], (next as typeof before)[key]]
        if (old == null || old === now) continue
        const smaller = key === 'loss_pause_minutes'
        if (now == null || key === 'take_profit_steps' || key === 'volume_top' || (smaller ? +now < +old : +now > +old))
          loosens.push(key)
      }
      if (loosens.length > 0 && command.confirmed !== true)
        return { ok: false, message: `放宽要确认: ${loosens.join(', ')}`, loosens }
      instance.own_limits = next
      if (instance.drawdown) instance.drawdown = { ...instance.drawdown, stop: next.drawdown_stop ?? null }
      else Object.assign(instance, lineOf(next.drawdown_stop))
      record('instance.limits', id, command.reason)
      return { ok: true }
    }
    if (name === 'set_plan_levels') {
      // 照 k-atana#4132：价挂在 strategies 里同一个实例号的那一行上。
      const row = (
        lastFrame?.strategies as
          | { strategy_id: string; side?: string; plan_levels?: { stop: string; take_profit: string | null } | null }[]
          | undefined
      )?.find((item) => item.strategy_id === id)
      const levels = row?.plan_levels
      if (!row || !levels) return { ok: false, message: `实例 ${id} 没有计划持仓` }
      const short = row.side?.toUpperCase() === 'SHORT'
      const stop = command.stop as string | undefined
      // 假引擎只按「新止损比现在的远」算放宽
      const wider =
        stop !== undefined && (short ? Number(stop) > Number(levels.stop) : Number(stop) < Number(levels.stop))
      if (wider && command.confirmed !== true)
        return {
          ok: false,
          outcome: 'refused',
          loosens: ['stop'],
          message: `止损从 ${levels.stop} 放宽到 ${stop}, 亏损上限变大, 确认后再改`,
        }
      // 交易所拒掉：旧单原样留着
      if (fake.planRefusal) {
        const outcome = fake.planOutcome ?? 'refused'
        return { ok: false, message: fake.planRefusal, ...(outcome ? { outcome } : {}) }
      }
      row.plan_levels = {
        stop: stop ?? levels.stop,
        take_profit: command.take_profit === undefined ? levels.take_profit : (command.take_profit as string | null),
      }
      return { ok: true }
    }
    if (name === 'set_params') {
      if (instance.state !== 'paused')
        return { ok: false, message: `instance "${id}" is ${instance.state}, not paused` }
      const catalog = (lastFrame?.catalog ?? []) as { id: string; version: string; params_schema: unknown }[]
      const entry = catalog.find((item) => item.id === instance.catalog_id && item.version === instance.catalog_version)
      const schema = entry ? parseParamsSchema(entry.params_schema) : null
      if (!schema?.ok) return { ok: false, message: 'no valid params_schema for this instance' }
      const checked = checkParams(schema.schema, command.params)
      if (!checked.ok) return { ok: false, message: checked.errors.join('; ') }
      const before = instance.params
      instance.params = { ...before, ...checked.params }
      record('instance.set_params', id, undefined, { before: { params: before }, after: { params: instance.params } })
      return { ok: true }
    }
    if (name === 'close_stop') {
      const waiting = [...(instance.unclaimed ?? []), ...(instance.unconfirmed_positions ?? [])]
      if (waiting.length > 0) {
        const which = waiting.map((item) => item.instrument_id).join(', ')
        return { ok: false, message: `实例 ${id} 有仓但归属未确认 (${which}), 不自动平; 认领或核对后再点` }
      }
    }
    const next = INSTANCE_TRANSITIONS[name as EngineInstanceCommand]?.[instance.state]
    if (!next)
      return {
        ok: false,
        message:
          name === 'close_stop'
            ? `实例 ${id} 现在是 ${instance.state}，不能平仓并停止`
            : `cannot ${name} instance "${id}" while it is ${instance.state}`,
      }
    const from = instance.state
    if (name === 'remove') {
      fake.instances = fake.instances.filter((item) => item !== instance)
      record(command.type as string, id, command.reason)
      return { ok: true }
    }
    instance.state = next
    if (name === 'close_stop' || next === 'running' || next === 'stopped') instance.close_unfinished = false
    if (name === 'close_stop') {
      closing.add(id)
      instance.note = '正在平仓, 平完并撤掉挂单后停止'
    }
    record(command.type as string, id, command.reason, { before: { state: from }, after: { state: next } })
    return { ok: true }
  }
  const closing = new Set<string>()
  /** 受理过的「平仓并停止」出结果：改实例、拿掉平掉的仓，补推一帧。 */
  const closeOut = (id: string) => {
    closing.delete(id)
    const instance = fake.instances.find((item) => item.id === id)
    // 中间整台停过、帧里换过实例的就不再动
    if (!instance || instance.state !== 'entries_stopped' || !lastFrame) return
    const outcome = fake.closeOutcome[id] ?? 'closed'
    const positions = (lastFrame.positions ?? []) as { strategy_id: string; quantity: string }[]
    if (outcome === 'closed') {
      instance.state = 'stopped'
      instance.own_positions = []
      delete instance.note
      const orders = (lastFrame.orders ?? []) as { strategy_id: string; order_status: string }[]
      lastFrame = {
        ...lastFrame,
        positions: positions.filter((item) => item.strategy_id !== id),
        orders: orders.filter((item) => item.strategy_id !== id || item.order_status === 'FILLED'),
      }
    } else {
      // 样本：平掉一半，实例不停
      const half = <T extends { quantity: string }>(item: T) => ({
        ...item,
        quantity: String(Number(item.quantity) / 2),
      })
      instance.own_positions = (instance.own_positions ?? []).map(half)
      // 照 k-atana snapshot._finish_closing：同一句话进 note 和这个实例的策略 errors。
      const left = instance.own_positions.map((item) => item.instrument_id).join(', ')
      const reason = `实例 ${id} 60 秒内没平完 (剩 ${left}): 没有停实例, 只停开仓, 止损保留; 处理后再点一次「平仓并停止」`
      instance.note = reason
      instance.close_unfinished = true
      const strategies = (lastFrame.strategies ?? []) as { strategy_id: string; errors: string[] }[]
      lastFrame = {
        ...lastFrame,
        positions: positions.map((row) => (row.strategy_id === id ? half(row) : row)),
        strategies: strategies.map((row) =>
          row.strategy_id === id ? { ...row, errors: [...row.errors, reason] } : row,
        ),
      }
    }
    emit(lastFrame)
  }
  /** 解锁：照 k-atana snapshot._release 查锁在不在、能不能解、token 对不对；返回拒绝原因。 */
  const release = (command: Record<string, unknown>): string | null => {
    const engine = (lastFrame?.engine ?? {}) as Frame
    const locks = (engine.locks ?? []) as {
      lock: string
      id: string | null
      effect: string
      token: string
      releasable: boolean
    }[]
    const row = locks.find((item) => item.lock === command.lock && item.id === (command.id ?? null))
    if (!row) return '这把锁现在没有锁着'
    if (!row.releasable) return row.effect
    if (command.token !== row.token) return '锁的状态变了, 看最新的再确认'
    lastFrame = { ...lastFrame, engine: { ...engine, locks: locks.filter((item) => item !== row) } }
    return null
  }
  /** 照 k-atana#4117 snapshot._resolve_exception：单子在不在、能不能关、token 对不对。 */
  const resolve = (command: Record<string, unknown>): { ok: boolean; message: string } => {
    const engine = (lastFrame?.engine ?? {}) as Frame
    const rows = (engine.exceptions ?? []) as {
      id: string
      missing: string | null
      releases: string
      releasable: boolean
      token: string
    }[]
    const row = rows.find((item) => item.id === command.id)
    if (!row) return { ok: false, message: '这张例外单已经关了, 或不挡开仓' }
    if (!row.releasable) return { ok: false, message: row.missing ?? '' }
    if (command.token !== row.token) return { ok: false, message: '情况变了, 看最新的再确认' }
    lastFrame = { ...lastFrame, engine: { ...engine, exceptions: rows.filter((item) => item !== row) } }
    return { ok: true, message: row.releases }
  }
  const fake: FakeEngine = {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    commands: [],
    interventions: [],
    instances: defaultInstances(),
    protocol: 2,
    closeOutcome: {},
    closeDelayMs: 1500,
    ack: { mode: 'ok' },
    limits: 'yes',
    orderReplies: [],
    orderUpdates: [],
    fillHistory: [],
    catalog: catalogFrame(),
    send(frame) {
      for (const client of clients) client.send(JSON.stringify(frame))
    },
    push(frame) {
      if (Array.isArray(frame.instances)) fake.instances = structuredClone(frame.instances as FakeInstance[])
      emit(frame)
    },
    drop() {
      for (const client of clients) client.terminate()
      clients.clear()
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const timer of timers) clearTimeout(timer)
        for (const client of clients) client.terminate()
        server.close(() => resolve())
      }),
  }
  server.on('connection', (client) => {
    clients.add(client)
    if (last) client.send(last)
    client.on('close', () => clients.delete(client))
    client.on('message', (data: Buffer) => {
      const command = JSON.parse(data.toString('utf8')) as { type?: unknown; reason?: unknown; id?: unknown }
      if (command.type === 'order.update' || command.type === 'order.fill') {
        fake.orderUpdates.push(command as Frame)
        return
      }
      if (command.type === 'order.ack' || command.type === 'order.reject') {
        fake.orderReplies.push(command as Frame)
        return
      }
      fake.commands.push(command)
      if (command.type === 'fills') {
        const { after = 0, limit = 1000 } = command as { after?: number; limit?: number }
        const next = after + limit
        client.send(
          JSON.stringify({
            v: 2,
            type: 'fills',
            fills: fake.fillHistory.slice(after, next),
            after,
            next: next < fake.fillHistory.length ? next : null,
            total: fake.fillHistory.length,
          }),
        )
        return
      }
      if (command.type === 'catalog') {
        client.send(JSON.stringify(fake.catalog))
        return
      }
      if (command.type === 'market.volumes') {
        client.send(
          JSON.stringify(
            fake.limits === 'old' ? { v: 2, type: 'error', message: `不认识的指令: 'market.volumes'` } : volumesFrame(),
          ),
        )
        return
      }
      if (command.type === 'preview') {
        if (fake.ack.mode !== 'silent') client.send(JSON.stringify(preview(command)))
        return
      }
      if (command.type === 'instance.create') {
        const created = fake.ack.mode === 'ok' ? create(command) : null
        if (fake.ack.mode === 'silent') return
        const reply = created ?? { ok: false, message: fake.ack.message ?? 'refused' }
        client.send(JSON.stringify({ v: 2, type: 'ack', cmd: 'instance.create', id: command.id, ...reply }))
        if (lastFrame) emit(lastFrame)
        return
      }
      const isInstance = typeof command.type === 'string' && command.type.startsWith('instance.')
      if (command.type === 'account.set_drawdown_gate') {
        // 老引擎（快照里没有 enabled）不认这条：不回执。
        const engine = lastFrame?.engine as Frame | undefined
        const gate = engine?.drawdown_gate as Frame | null | undefined
        if (fake.ack.mode === 'silent' || !engine || gate?.enabled === undefined) return
        const reply =
          fake.ack.mode === 'ok'
            ? setDrawdownGate(engine, gate, command)
            : { ok: false, message: fake.ack.message ?? 'refused' }
        client.send(JSON.stringify({ v: 2, type: 'ack', cmd: command.type, ...reply }))
        if (lastFrame) emit(lastFrame)
        return
      }
      if (command.type === 'exception.resolve') {
        if (fake.ack.mode === 'silent') return
        const reply = fake.ack.mode === 'ok' ? resolve(command) : { ok: false, message: fake.ack.message ?? 'refused' }
        client.send(JSON.stringify({ v: 2, type: 'ack', cmd: command.type, ...reply }))
        if (lastFrame) emit(lastFrame)
        return
      }
      if (command.type === 'lock.release') {
        if (fake.ack.mode === 'silent') return
        const refused = fake.ack.mode === 'ok' ? release(command) : (fake.ack.message ?? 'refused')
        client.send(
          JSON.stringify({
            v: 2,
            type: 'ack',
            cmd: 'lock.release',
            ok: refused === null,
            ...(refused === null ? {} : { message: refused }),
          }),
        )
        if (lastFrame) emit(lastFrame)
        return
      }
      // v1 的引擎不认实例指令：不改状态也不回执。
      if (isInstance && fake.protocol === 1) return
      let outcome: { ok: boolean; message?: string; loosens?: string[]; outcome?: string } | null = null
      if (isInstance && fake.ack.mode === 'ok') outcome = applyInstance(command)
      if (command.type === 'stop') {
        const reason = typeof command.reason === 'string' ? command.reason.trim() : ''
        fake.interventions.push({
          recorded_at: new Date().toISOString(),
          action: 'stop',
          source: 'panel',
          reason: reason || 'panel stop (未填)',
          // 照 k-atana bridge.py（#965）：回执 ok 记 requested，不 ok 记 failed；不回执（silent）也算没停成。
          outcome: fake.ack.mode === 'ok' ? 'requested' : 'failed',
        })
      }
      if (fake.ack.mode === 'silent') return
      const ok = outcome ? outcome.ok : fake.ack.mode !== 'fail'
      const message = outcome?.message ?? fake.ack.message
      if (!isInstance || !fake.ack.dropInstanceAck)
        client.send(
          JSON.stringify({
            v: fake.protocol,
            type: 'ack',
            cmd: isInstance ? command.type : 'stop',
            ...(isInstance ? { id: command.id } : {}),
            ok,
            ...(message ? { message } : {}),
            ...(outcome?.loosens ? { loosens: outcome.loosens } : {}),
            ...(outcome?.outcome ? { outcome: outcome.outcome } : {}),
          }),
        )
      // 照 k-atana snapshot.py：真停下以后的帧写 stopped（idle 是收到了却没停）
      if (command.type === 'stop' && fake.ack.mode === 'ok' && lastFrame)
        lastFrame = { ...lastFrame, engine: { ...(lastFrame.engine as Frame), state: 'stopped' } }
      // 回执之后的下一帧带上这条干预（真引擎每 0.5 秒推一帧，这里不定时推，收到停止就补推一帧）。
      if (lastFrame) emit(lastFrame)
      if (command.type === 'instance.close_stop' && outcome?.ok) {
        const timer = setTimeout(() => {
          timers.delete(timer)
          closeOut(String(command.id))
        }, fake.closeDelayMs)
        timers.add(timer)
      }
    })
  })
  return fake
}
