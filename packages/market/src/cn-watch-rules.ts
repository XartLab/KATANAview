// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//
// A 股异动规则（#3038，TSP A05 异动告警、M05 全市场异动监控、M06 板块监控、L08 封单监控与炸板预警；复盘吧 Z71 异动提醒）：
// 用户建的规则、它的校验与判定，纯逻辑（不带 Node 与 DOM，以后要 Rust 化）。本机服务只取数、存规则、调这里、写收件箱与走通知路由
// （packages/service/src/watch/cn-watch.ts）。个股异动先由 cn-watch.ts 的探测认出「新发生的事」，这里按规则筛范围、阈值与冷却。
//
// 口径照 tick-stock-panel（shy3130/tick-stock-panel，提交 e86be45，2026-12-24 读）的思路重写，没有拷代码：
// - 规则种类、范围、校验：backend/app/strategy/monitor_rules.py（RULE_TYPES 28 行、SCOPES 29 行、LADDER_METRICS / LADDER_DIRECTIONS 36–38 行、
//   SECTOR_KINDS / SECTOR_TRIGGERS / SECTOR_WINDOWS 39–41 行，板块校验 159–181 行，冷却默认 3600 秒 362 行）；
// - 板块判定：backend/app/strategy/monitor.py 的 _evaluate_sector_rule（864 行起：上升沿触发 885–888 行、冷却键 (rule_id, target, event_type) 891 行）；
//   有效成分与覆盖率、等权平均、动量窗口：backend/app/services/sector_monitor.py（_dimension_snapshot 313–344 行：有效成分 ≥ 5、覆盖 ≥ 80%；
//   _window_change 347–361 行；历史留 31 分钟、窗口容差 90 秒 24–25 行）；
// - 封单：monitor.py 的 _evaluate_ladder（1666 行起：封单 > 0 且 ≤ 阈值才报，冷却默认 600 秒 1679 行，冷却键 (rule_id, symbol, "ladder")）。
// 原许可证：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// 金样例 cn-watch-rules.vectors.json 由 packages/market/scripts/cn_watch_rules_reference.py 照 TSP 的判定思路另写一份跑出，单测逐条对上。
//
// 跟 TSP 有意不同的地方：
// 1. 范围四种都通：TSP 的 scope=sector 直接拒绝（monitor_rules.py:287「板块 JOIN 未实现」）；这里按板块成分（cn.boardMembers）筛，成分取不到就不判，不放宽成全市场。
// 2. 封单可按「相对首封」判：封单额 ÷ 首封时的封单额（cn.seals 的事件里最早一次 seal）不高于几成；TSP 只有绝对的量与额。
// 3. 单位用我们的：涨跌幅是百分数（3.5 是 3.5%，TSP 是小数）；封单量是手（cn.seals 给的是股，除以 100），封单额阈值是万元（数据是元）。
// 4. 板块「全部」：不选具体板块时盯全部概念与行业板块，值用上游的板块指数涨跌幅（cn.boards），有效成分 = 上涨 + 下跌家数（上游没给成分总数，
//    覆盖率不判，事件里写「—」）。选了具体板块才按成分等权平均并判覆盖率，同 TSP。
// 5. 每轮给每条规则一个结论（RuleCheck）：触发、冷却中、覆盖不足、等基线、条件未到、判断不了、不在盘中、取不到数据，规则列表上写最近一次的结论。
//    没法判断时必须说为什么，不写「条件未到」（没有盘口、数据停住、没看到首封、基线不够长……）。
// 6. 封单：封在板价上但排队量是 0 按 0 算、照报（炸板信号）；TSP 是封单 > 0 才报。

import { z } from 'zod'
import { cnContinuousLive, sessionDateOf, CN_WATCH_CODES, type CnWatchEvent, type CnWatchKind } from './cn-watch'
import type { DatasetCell, DatasetRow } from './wire/dataset'

// ---- 规则 ----

/** 三档层级，同事件流（service/monitor/events.ts）：action 要人处理（推送）、notice 请知悉、record 只记录；三档都进收件箱。 */
export const CN_WATCH_TIERS = ['action', 'notice', 'record'] as const
export type CnWatchTier = (typeof CN_WATCH_TIERS)[number]

/** 个股异动规则能选的事件（cn-watch.ts 的探测认的七种）。 */
export const CN_STOCK_EVENTS = [
  'limit_up',
  'limit_broken',
  'resealed',
  'limit_down',
  'limit_down_open',
  'rocket',
  'dive',
] as const satisfies readonly CnWatchKind[]
export type CnStockEvent = (typeof CN_STOCK_EVENTS)[number]

/** 板块的三类（TSP SECTOR_KINDS）：概念、行业是新浪板块（cn.fundFlow 的代码，成分是 cn.boardMembers）；指数是 cn.indices 的品种。 */
export const CN_SECTOR_KINDS = ['concept', 'industry', 'index'] as const
export type CnSectorKind = (typeof CN_SECTOR_KINDS)[number]

/** 板块的触发（TSP SECTOR_TRIGGERS）：change 当日涨跌幅到线；momentum 最近 N 分钟的涨跌幅变化到线。 */
export const CN_SECTOR_TRIGGERS = ['change', 'momentum'] as const
export type CnSectorTrigger = (typeof CN_SECTOR_TRIGGERS)[number]

/** 动量窗口（分钟）：TSP SECTOR_WINDOWS（monitor_rules.py:41）。 */
export const CN_SECTOR_WINDOWS = [1, 3, 5, 10, 15] as const
export type CnSectorWindow = (typeof CN_SECTOR_WINDOWS)[number]

/** 封单的三种口径：amount 封单额（万元）、qty 封单量（手）、ratio 封单额相对首封（%）。前两种是 TSP LADDER_METRICS，ratio 是我们加的。 */
export const CN_SEAL_METRICS = ['amount', 'qty', 'ratio'] as const
export type CnSealMetric = (typeof CN_SEAL_METRICS)[number]

/** 涨（涨停 / 板块上涨）还是跌（跌停 / 板块下跌）。 */
export const CN_DIRECTIONS = ['up', 'down'] as const
export type CnDirection = (typeof CN_DIRECTIONS)[number]

/** 冷却的几档（分钟）：0 不冷却；1440 = 当天一次（跨交易日清掉，所以一天以上没有意义）。TSP 冷却是任填的秒数，这里收成几档，界面是下拉。 */
export const CN_COOLDOWNS = [0, 1, 5, 10, 30, 60, 1440] as const
/** 当天一次。 */
export const CN_COOLDOWN_DAY = 1440

/**
 * 起步值，都待定（测量票 #2400）：
 * - 规则上限 50 条、一条规则盯 500 只：#2399 的起步值，没有实测；
 * - 板块对象最多 20 个：TSP monitor_rules.py:166；
 * - 板块阈值 (0, 20]%：TSP monitor_rules.py:178；
 * - 有效成分 ≥ 5 只、覆盖 ≥ 80%：TSP sector_monitor.py:326；
 * - 动量的历史留 31 分钟、窗口容差 90 秒：TSP sector_monitor.py:24–25（我们 30 秒一轮，最长窗口 15 分钟，31 分钟足够）。
 */
export const CN_WATCH_LIMITS = {
  rules: 50,
  symbols: 500,
  targets: 20,
  sectorPercentMax: 20,
  movePercentMax: 20,
  sealAmountMax: 1_000_000,
  sealQtyMax: 100_000_000,
  minValid: 5,
  minCoverage: 0.8,
  historyMs: 31 * 60_000,
  toleranceMs: 90_000,
  /** 盘口时刻比现在早这么多就算停住了（服务 10 秒取一轮，这是六轮）；起步值。 */
  depthStaleMs: 60_000,
  /** 本机记到首封的时刻比股票池给的首封晚这么多以内，才算看到了首封；起步值。 */
  firstSealSlackMs: 60_000,
  nameMax: 40,
} as const

export type CnBoardRef = { kind: Exclude<CnSectorKind, 'index'>; code: string; name: string }
export type CnSectorTarget = { kind: CnSectorKind; code: string; name: string }

/** 范围（TSP SCOPES）：全市场、自选分组（服务存一份成员，页面开着时同步）、板块成分、指定标的。 */
export type CnScope =
  | { type: 'all' }
  | { type: 'watchlist'; id: string; name: string; symbols: readonly string[] }
  | { type: 'sector'; boards: readonly CnBoardRef[] }
  | { type: 'symbols'; symbols: readonly string[] }

/** 内置的五条（原来写死在 cn-watch.ts 的五种）：首次启动写进规则表，可停可改，不能删（删了下次启动又写回来，所以界面不给删，只给停）。 */
export const CN_BUILTINS = ['limit_up', 'limit_broken', 'resealed', 'rocket', 'board'] as const
export type CnBuiltin = (typeof CN_BUILTINS)[number]

type RuleBase = {
  id: string
  name: string
  enabled: boolean
  builtin: CnBuiltin | null
  tier: CnWatchTier
  /** 推到哪几个通知渠道（渠道 id）；空 = 所有开着的。只有 action 推送（同通知路由的约定）。 */
  channels: readonly string[]
  cooldownMinutes: number
  createdAt: number
  updatedAt: number
}

export type CnStockRule = RuleBase & {
  kind: 'stock'
  events: readonly CnStockEvent[]
  /** 快速拉升要当日涨幅不低于几 %（上游「火箭发射」本身没写明涨速口径）。 */
  rocketPercent: number
  /** 快速下跌要当日跌幅不低于几 %（填正数）。 */
  divePercent: number
  scope: CnScope
  excludeSt: boolean
  excludeBj: boolean
}

export type CnSectorRule = RuleBase & {
  kind: 'sector'
  /** 'all'：全部概念与行业板块（上游的板块指数涨跌幅）；否则是选的板块或指数，最多 20 个。 */
  targets: 'all' | readonly CnSectorTarget[]
  trigger: CnSectorTrigger
  window: CnSectorWindow
  direction: CnDirection
  /** 阈值（%，正数）：涨是 ≥ percent，跌是 ≤ −percent。 */
  percent: number
}

export type CnSealRule = RuleBase & {
  kind: 'seal'
  /** up 涨停炸板预警、down 跌停翘板预警（TSP LADDER_DIRECTIONS）。 */
  side: CnDirection
  metric: CnSealMetric
  /** 阈值：amount 万元、qty 手、ratio %；封单不高于它就报。 */
  threshold: number
  scope: CnScope
  excludeSt: boolean
  excludeBj: boolean
}

export type CnWatchRule = CnStockRule | CnSectorRule | CnSealRule
export type CnRuleKind = CnWatchRule['kind']

/** 规则的可编辑部分（新建、修改的请求体）：id、内置标记与时刻由服务填。 */
export type CnWatchRuleDraft =
  | Omit<CnStockRule, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>
  | Omit<CnSectorRule, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>
  | Omit<CnSealRule, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>

/**
 * 新建时各类的默认值（起步值，待定 #2400）：
 * - 冷却 60 分钟：TSP 默认 3600 秒（monitor_rules.py:362）；封单 10 分钟：TSP _evaluate_ladder 默认 600 秒（monitor.py:1679）；
 * - 板块阈值 1%、窗口 5 分钟：TSP normalize 的默认（monitor_rules.py:316–317）；
 * - 快速拉升 / 下跌 5%：原来写死的 ROCKET_MIN_PERCENT（#2240，起步的猜测）；
 * - 封单额 1000 万元、封单量 1 万手：没有依据的起步值；相对首封 50%：data-engine 判「封单骤减」的线（ashare/seal.rs 的 DROP_RATIO 0.5）。
 */
export const CN_RULE_DEFAULTS = {
  cooldownMinutes: 60,
  sealCooldownMinutes: 10,
  sectorPercent: 1,
  window: 5 as CnSectorWindow,
  movePercent: 5,
  sealThreshold: { amount: 1000, qty: 10_000, ratio: 50 } satisfies Record<CnSealMetric, number>,
}

/** 新建规则的草稿（界面「新建」时的初值）。 */
export function draftOf(kind: CnRuleKind): CnWatchRuleDraft {
  const base = { name: '', enabled: true, tier: 'notice' as CnWatchTier, channels: [] as string[] }
  if (kind === 'stock')
    return {
      ...base,
      kind,
      events: ['limit_up'],
      rocketPercent: CN_RULE_DEFAULTS.movePercent,
      divePercent: CN_RULE_DEFAULTS.movePercent,
      scope: { type: 'all' },
      excludeSt: false,
      excludeBj: false,
      cooldownMinutes: CN_RULE_DEFAULTS.cooldownMinutes,
    }
  if (kind === 'sector')
    return {
      ...base,
      kind,
      targets: [],
      trigger: 'change',
      window: CN_RULE_DEFAULTS.window,
      direction: 'up',
      percent: CN_RULE_DEFAULTS.sectorPercent,
      cooldownMinutes: CN_RULE_DEFAULTS.cooldownMinutes,
    }
  return {
    ...base,
    kind,
    tier: 'action',
    side: 'up',
    metric: 'amount',
    threshold: CN_RULE_DEFAULTS.sealThreshold.amount,
    scope: { type: 'all' },
    excludeSt: false,
    excludeBj: false,
    cooldownMinutes: CN_RULE_DEFAULTS.sealCooldownMinutes,
  }
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 内置规则的名字存进规则表（同 #2236 写死时的事件名），界面按 builtin 翻，不读这个名字 */
const BUILTIN_NAMES: Readonly<Record<CnBuiltin, string>> = {
  limit_up: '涨停',
  limit_broken: '炸板',
  resealed: '回封',
  rocket: '快速拉升',
  board: '板块异动',
}
/* oxlint-enable katana-i18n/no-cjk-literal */

/**
 * 内置的五条：行为跟 #2236 写死时一样——全市场、涨停 / 炸板 / 回封请知悉、拉升与板块只记录；拉升要当日涨幅 ≥ 5%（原 ROCKET_MIN_PERCENT），
 * 板块是全部概念与行业板块涨幅到 3%（原 BOARD_SURGE_PERCENT，起步值 #2240）、每个板块当天一次。个股的三条不冷却（每次涨停、炸板、回封都报，同原来）。
 */
export function builtinRules(now: number): CnWatchRule[] {
  const base = (builtin: CnBuiltin, tier: CnWatchTier, cooldownMinutes: number) => ({
    id: `builtin-${builtin.replace('_', '-')}`,
    name: BUILTIN_NAMES[builtin],
    enabled: true,
    builtin,
    tier,
    channels: [],
    cooldownMinutes,
    createdAt: now,
    updatedAt: now,
  })
  const stock = (builtin: Exclude<CnBuiltin, 'board'>, tier: CnWatchTier): CnStockRule => ({
    ...base(builtin, tier, 0),
    kind: 'stock',
    events: [builtin],
    rocketPercent: 5,
    divePercent: CN_RULE_DEFAULTS.movePercent,
    scope: { type: 'all' },
    excludeSt: false,
    excludeBj: false,
  })
  return [
    stock('limit_up', 'notice'),
    stock('limit_broken', 'notice'),
    stock('resealed', 'notice'),
    stock('rocket', 'record'),
    {
      ...base('board', 'record', CN_COOLDOWN_DAY),
      kind: 'sector',
      targets: 'all',
      trigger: 'change',
      window: CN_RULE_DEFAULTS.window,
      direction: 'up',
      percent: 3,
    },
  ]
}

// ---- 校验 ----

const nonEmpty = (max: number) => z.string().trim().min(1).max(max)
const symbols = z.array(z.string().regex(/^\d{6}\.(XSHG|XSHE|BJSE)$/)).max(CN_WATCH_LIMITS.symbols)
const boardRef = z.object({ kind: z.enum(['concept', 'industry']), code: nonEmpty(60), name: nonEmpty(60) }).strict()
const scopeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('all') }).strict(),
  z.object({ type: z.literal('watchlist'), id: nonEmpty(80), name: nonEmpty(80), symbols }).strict(),
  z.object({ type: z.literal('sector'), boards: z.array(boardRef).min(1).max(CN_WATCH_LIMITS.targets) }).strict(),
  z.object({ type: z.literal('symbols'), symbols: symbols.min(1) }).strict(),
])
const base = {
  name: z.string().trim().max(CN_WATCH_LIMITS.nameMax),
  enabled: z.boolean(),
  tier: z.enum(CN_WATCH_TIERS),
  channels: z.array(nonEmpty(80)).max(20),
  cooldownMinutes: z.number().refine((value) => (CN_COOLDOWNS as readonly number[]).includes(value)),
}
const percent = (max: number) => z.number().positive().max(max)
const draftSchema = z.discriminatedUnion('kind', [
  z
    .object({
      ...base,
      kind: z.literal('stock'),
      events: z.array(z.enum(CN_STOCK_EVENTS)).min(1).max(CN_STOCK_EVENTS.length),
      rocketPercent: percent(CN_WATCH_LIMITS.movePercentMax),
      divePercent: percent(CN_WATCH_LIMITS.movePercentMax),
      scope: scopeSchema,
      excludeSt: z.boolean(),
      excludeBj: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal('sector'),
      targets: z.union([
        z.literal('all'),
        z
          .array(z.object({ kind: z.enum(CN_SECTOR_KINDS), code: nonEmpty(60), name: nonEmpty(60) }).strict())
          .min(1)
          .max(CN_WATCH_LIMITS.targets),
      ]),
      trigger: z.enum(CN_SECTOR_TRIGGERS),
      window: z.number().refine((value) => (CN_SECTOR_WINDOWS as readonly number[]).includes(value)),
      direction: z.enum(CN_DIRECTIONS),
      percent: percent(CN_WATCH_LIMITS.sectorPercentMax),
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal('seal'),
      side: z.enum(CN_DIRECTIONS),
      metric: z.enum(CN_SEAL_METRICS),
      threshold: z.number().positive(),
      scope: scopeSchema,
      excludeSt: z.boolean(),
      excludeBj: z.boolean(),
    })
    .strict(),
])

/** 校验不过的原因：哪个字段（界面把错标在那一格旁边）、哪一类问题。 */
export type CnRuleProblem = { field: string; reason: 'required' | 'range' | 'invalid' | 'too_many' }

/** 封单阈值的上限：额 100 亿元（100 万万元）、量 1 亿手、比例 100%。 */
const sealMax = (metric: CnSealMetric) =>
  metric === 'amount' ? CN_WATCH_LIMITS.sealAmountMax : metric === 'qty' ? CN_WATCH_LIMITS.sealQtyMax : 100

/**
 * 校验一份草稿（服务存之前、界面保存前都调）：形状、取值范围、互相牵连的几条（封单不能不冷却，否则每 30 秒报一次；
 * 拉升 / 下跌的阈值只在选了那个事件时才算数，但照样要合法）。
 */
export function parseRuleDraft(
  raw: unknown,
): { ok: true; draft: CnWatchRuleDraft } | { ok: false; problem: CnRuleProblem } {
  // 板块对象是「全部」或一张表（联合类型）：表的条数先在这里查，zod 对联合只报「不合格」，说不出是空了还是太多。
  const targets = (raw as { kind?: unknown; targets?: unknown } | null)?.targets
  if ((raw as { kind?: unknown } | null)?.kind === 'sector' && Array.isArray(targets)) {
    if (targets.length === 0) return { ok: false, problem: { field: 'targets', reason: 'required' } }
    if (targets.length > CN_WATCH_LIMITS.targets)
      return { ok: false, problem: { field: 'targets', reason: 'too_many' } }
  }
  const parsed = draftSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    const field = issue.path.filter((part) => typeof part === 'string').join('.') || 'rule'
    const reason: CnRuleProblem['reason'] =
      issue.code === 'too_big' && issue.origin === 'array'
        ? 'too_many'
        : issue.code === 'too_small' || issue.code === 'too_big'
          ? field === 'name' || issue.origin === 'array' || issue.origin === 'string'
            ? 'required'
            : 'range'
          : 'invalid'
    return { ok: false, problem: { field, reason } }
  }
  const draft = parsed.data as CnWatchRuleDraft
  if (draft.kind === 'seal') {
    if (draft.threshold > sealMax(draft.metric)) return { ok: false, problem: { field: 'threshold', reason: 'range' } }
    if (draft.cooldownMinutes === 0) return { ok: false, problem: { field: 'cooldownMinutes', reason: 'range' } }
  }
  return { ok: true, draft }
}

// ---- 判定 ----

const num = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const text = (cell: DatasetCell | undefined): string => (typeof cell === 'string' ? cell : '')

/** 板块的键：类别:代码。同一个板块被几条规则盯，历史只记一份（TSP 按 target key 记）。 */
export const targetKey = (target: Pick<CnSectorTarget, 'kind' | 'code'>) => `${target.kind}:${target.code}`

/** 一轮的输入：服务按开着的规则取的表；取不到是 null。 */
export type CnRulesInput = {
  now: number
  /** 这一轮探测出的新个股异动（cn-watch.ts）；cn.changes 取不到是 null。 */
  stockEvents: readonly CnWatchEvent[] | null
  /** cn.boards 概念与行业合在一起（盯「全部板块」的规则用）；没有这样的规则或取不到是 null。 */
  boards: readonly DatasetRow[] | null
  /** 板块成分：targetKey → cn.boardMembers 的行；取不到是 null，没取（没有规则要它）就不在表里。 */
  members: ReadonlyMap<string, readonly DatasetRow[] | null>
  /** cn.indices；取不到是 null。 */
  indices: readonly DatasetRow[] | null
  /** cn.seals；取不到是 null。 */
  seals: readonly DatasetRow[] | null
}

/** 板块这一刻的样子（TSP build_snapshots 的一项）。 */
export type CnSectorSnapshot = {
  key: string
  name: string
  /** 当日涨跌幅（%）：指数与「全部板块」是上游的，选的板块是有行情成分的等权平均。 */
  change: number | null
  valid: boolean
  /** 有行情的成分只数；指数是 1。 */
  validCount: number
  /** 成分总数；「全部板块」上游没给，是 null。 */
  total: number | null
  /** 有行情的 ÷ 全部（0–1）；「全部板块」是 null。 */
  coverage: number | null
  up: number
  down: number
  leader: { symbol: string; name: string; changePercent: number } | null
  /** 领跌（涨跌幅最小的成分）：下跌规则的依据写它；「全部板块」与指数没有。 */
  laggard: { symbol: string; name: string; changePercent: number } | null
}

/** 选的板块：成分等权平均（TSP _dimension_snapshot）。成分里没有涨跌幅的算没有行情，进覆盖率的分母。 */
export function memberSnapshot(target: CnSectorTarget, rows: readonly DatasetRow[]): CnSectorSnapshot {
  const quoted = rows.flatMap((row) => {
    const change = num(row.changePercent)
    return change === null ? [] : [{ symbol: text(row.symbol), name: text(row.name), change }]
  })
  const total = rows.length
  const validCount = quoted.length
  const coverage = total === 0 ? 0 : validCount / total
  // 照 TSP 的次序逐个加（sum(changes) / len(changes)），浮点结果才跟参考实现逐位一致。
  let sum = 0
  for (const item of quoted) sum += item.change
  let leader: (typeof quoted)[number] | null = null
  let laggard: (typeof quoted)[number] | null = null
  for (const item of quoted) {
    if (leader === null || item.change > leader.change) leader = item
    if (laggard === null || item.change < laggard.change) laggard = item
  }
  return {
    key: targetKey(target),
    name: target.name,
    change: validCount === 0 ? null : sum / validCount,
    valid: total >= CN_WATCH_LIMITS.minValid && coverage >= CN_WATCH_LIMITS.minCoverage,
    validCount,
    total,
    coverage,
    up: quoted.filter((item) => item.change > 0).length,
    down: quoted.filter((item) => item.change < 0).length,
    leader: leader ? { symbol: leader.symbol, name: leader.name, changePercent: leader.change } : null,
    laggard: laggard ? { symbol: laggard.symbol, name: laggard.name, changePercent: laggard.change } : null,
  }
}

/** 「全部板块」的一行（cn.boards）：值是上游的板块指数涨跌幅；有效成分 = 上涨 + 下跌家数，≥ 5 才判；覆盖率上游没给。 */
export function boardRowSnapshot(row: DatasetRow): CnSectorSnapshot | null {
  const code = text(row.code)
  if (code === '') return null
  const change = num(row.changePercent)
  const up = num(row.rising) ?? 0
  const down = num(row.falling) ?? 0
  const leaderName = text(row.leader)
  const leaderChange = num(row.leaderChangePercent)
  return {
    key: `board:${code}`,
    name: text(row.name) || code,
    change,
    valid: change !== null && up + down >= CN_WATCH_LIMITS.minValid,
    validCount: up + down,
    total: null,
    coverage: null,
    up,
    down,
    leader: leaderName && leaderChange !== null ? { symbol: '', name: leaderName, changePercent: leaderChange } : null,
    laggard: null,
  }
}

/** 指数（TSP _index_snapshot）：有涨跌幅就有效，覆盖 1。 */
export function indexSnapshot(target: CnSectorTarget, rows: readonly DatasetRow[]): CnSectorSnapshot | null {
  const row = rows.find((item) => text(item.symbol) === target.code)
  const change = row ? num(row.changePercent) : null
  if (change === null) return null
  return {
    key: targetKey(target),
    name: target.name,
    change,
    valid: true,
    validCount: 1,
    total: 1,
    coverage: 1,
    up: change > 0 ? 1 : 0,
    down: change < 0 ? 1 : 0,
    leader: null,
    laggard: null,
  }
}

/**
 * 动量窗口的涨跌幅变化（TSP _window_change）：从新往旧找第一个不晚于 now − 窗口 的样本，它不能比那一刻再早出容差，
 * 否则（中间断过、刚开始不够长）是 null。
 */
export function windowChange(
  history: readonly (readonly [number, number])[],
  now: number,
  windowMinutes: number,
  current: number | null,
): number | null {
  if (current === null) return null
  const cutoff = now - windowMinutes * 60_000
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const [time, previous] = history[index]!
    if (time <= cutoff) return time < cutoff - CN_WATCH_LIMITS.toleranceMs ? null : current - previous
  }
  return null
}

/** 本机记到的第一笔封单：额、时刻，以及它是不是真正的首封（跟股票池给的首封时刻对得上）。 */
export type CnFirstSeal = { amount: number; at: number; seen: boolean }

/** 封单的首笔：cn.seals 的事件里最早一次 seal；事件只带最近 30 件，首封被挤掉时取走势里第一个不为 0 的分钟。都没有是 null。 */
export function firstSealOf(row: DatasetRow): CnFirstSeal | null {
  const parse = (cell: DatasetCell | undefined): unknown[] => {
    if (typeof cell !== 'string' || cell === '') return []
    try {
      const value: unknown = JSON.parse(cell)
      return Array.isArray(value) ? value : []
    } catch {
      return []
    }
  }
  const upstream = num(row.firstSealedAt)
  // 服务晚启动或中途重启时，记到的第一笔不是首封：上游没给首封时刻也当没看到。
  const found = (amount: number, at: number): CnFirstSeal => ({
    amount,
    at,
    seen: upstream !== null && at - upstream <= CN_WATCH_LIMITS.firstSealSlackMs,
  })
  const events = parse(row.events).filter(
    (item): item is [number, string, number | null, number | null] =>
      Array.isArray(item) && typeof item[0] === 'number' && typeof item[1] === 'string',
  )
  const seal = events.filter((item) => item[1] === 'seal').sort((a, b) => a[0] - b[0])[0]
  if (seal && typeof seal[2] === 'number' && seal[2] > 0) return found(seal[2], seal[0])
  for (const point of parse(row.trail))
    if (Array.isArray(point) && typeof point[1] === 'number' && point[1] > 0)
      return found(point[1] as number, point[0] as number)
  return null
}

export const firstSealAmount = (row: DatasetRow): number | null => firstSealOf(row)?.amount ?? null

/** 一次触发的依据：阈值、实际值，板块另带覆盖率与只数（事件正文按它写）。 */
export type CnHitBasis =
  | { kind: 'stock'; event: CnStockEvent; threshold: number | null }
  | {
      kind: 'sector'
      trigger: CnSectorTrigger
      window: CnSectorWindow
      direction: CnDirection
      threshold: number
      value: number
      snapshot: CnSectorSnapshot
    }
  | {
      kind: 'seal'
      side: CnDirection
      metric: CnSealMetric
      threshold: number
      value: number
      amount: number
      qty: number
      first: number | null
      /** 首笔的时刻与它是不是真正的首封；没有首笔是 null / false。 */
      firstAt: number | null
      firstSeen: boolean
    }

/** 一次触发：一条规则对一个对象。 */
export type CnRuleHit = {
  ruleId: string
  ruleName: string
  builtin: CnBuiltin | null
  tier: CnWatchTier
  channels: readonly string[]
  /** 事件码：CN_WATCH_CODES 里的。 */
  code: string
  /** 同一件事的键（收件箱按它去重；几条规则命中同一件事合成一条）。 */
  event: string
  subject: string
  name: string
  at: number
  price: number | null
  changePercent: number | null
  basis: CnHitBasis
}

/** 规则这一轮的结论，界面写在规则那一行（「为什么没触发」）。 */
export type CnCheckState =
  | 'fired'
  | 'cooldown'
  | 'coverage'
  | 'waiting'
  | 'holding'
  | 'quiet'
  | 'blind'
  | 'closed'
  | 'nodata'
  | 'nosource'
  | 'disabled'

export type CnRuleCheck = {
  at: number
  state: CnCheckState
  /** 这一轮触发了几次、在冷却里压下了几次。 */
  fired: number
  suppressed: number
  /** 冷却最早什么时候到期（cooldown 时有）。 */
  until?: number
  /** 覆盖不足的对象（coverage 时有；几个对象只写第一个与总数）。 */
  thin?: { name: string; validCount: number; total: number | null; coverage: number | null; count: number }
  /** 离线最近的那个对象：值与阈值（quiet、waiting 时有，板块与封单规则）。 */
  nearest?: { name: string; value: number; threshold: number; since?: number }
  /** 取不到的是哪张表（nodata 时有）；watchlist 是规则跟的自选分组现在是空的。 */
  missing?: 'changes' | 'boards' | 'members' | 'indices' | 'seals' | 'watchlist'
  /** 取不到时，上一次拿到的数停在什么时刻（封单规则）。 */
  since?: number
  /** 判断不了的对象（几个只写第一个与总数）与同一轮判过的只数；结论是别的状态时也带着。 */
  blind?: { name: string; reason: CnBlindReason; count: number; judged: number; since: number | null }
  /** 动量规则的基线还不够长（waiting 时有）：窗口的分钟数。 */
  window?: number
}

/** 一只票为什么判断不了：没有盘口能力、停牌、还没取到、数据停住、收盘集合竞价盘口不更新、没看到任何一笔封单（比例算不出）。 */
export type CnBlindReason = 'no_depth' | 'suspended' | 'not_fetched' | 'stale' | 'auction' | 'no_first'

/** 结论的先后：一条规则几个对象各有结论时，写最值得说的那个。 */
const STATE_RANK: Readonly<Record<CnCheckState, number>> = {
  fired: 0,
  cooldown: 1,
  coverage: 2,
  nodata: 3,
  blind: 4,
  waiting: 5,
  holding: 6,
  quiet: 7,
  closed: 8,
  nosource: 9,
  disabled: 10,
}

export type CnRulesResult = { hits: CnRuleHit[]; checks: Record<string, CnRuleCheck> }

export type CnRulesEngine = {
  /** 判一轮：只判开着的规则；关着的规则结论是 disabled。 */
  evaluate(rules: readonly CnWatchRule[], input: CnRulesInput): CnRulesResult
  /** 规则改了（或删了）：清掉它的上升沿状态与冷却（TSP _rule_state_signature 变了就重来）。 */
  forget(ruleId: string): void
  /**
   * 规则改了：判定条件没变（改名、层级、渠道、冷却时长、启停、范围里的成员）就留着冷却与「当天一次」，只清移出范围的那几只；
   * 条件变了照 forget 重来。回清没清。
   */
  revise(before: CnWatchRule, after: CnWatchRule): boolean
  /** 重启也要记得的那部分：当天的冷却与首笔封单（服务存盘，下次 restore）。 */
  snapshot(): CnEngineState
  restore(state: CnEngineState): void
}

export type CnEngineState = {
  day: string | null
  lastFire: [string, number][]
  firsts: [string, CnFirstSeal][]
}

const emptyWatchlist = (scope: CnScope) => scope.type === 'watchlist' && scope.symbols.length === 0
const isSt = (name: string) => /ST/.test(name)
const isBj = (symbol: string) => symbol.endsWith('.BJSE')

const membersOf = (rule: CnWatchRule): readonly string[] =>
  rule.kind !== 'sector' && (rule.scope.type === 'watchlist' || rule.scope.type === 'symbols') ? rule.scope.symbols : []

/** 规则的判定条件（比两份是否同一个条件）：去掉名字、层级、渠道、冷却、启停、时刻和范围里的成员。键排序，跟写入次序无关。 */
function conditionOf(rule: CnWatchRule): string {
  const {
    name: _n,
    enabled: _e,
    tier: _t,
    channels: _c,
    cooldownMinutes: _m,
    createdAt: _a,
    updatedAt: _u,
    ...rest
  } = rule
  return JSON.stringify(rest, (key, value: unknown) => {
    if (key === 'symbols') return undefined
    if (key === 'scope' && (value as CnScope).type === 'watchlist') {
      const { type, id } = value as Extract<CnScope, { type: 'watchlist' }>
      return { id, type }
    }
    return value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value
  })
}

/** 品种在不在规则的范围里：null 是判不了（板块成分取不到），不放宽成全市场。 */
function inScope(
  scope: CnScope,
  symbol: string,
  members: ReadonlyMap<string, readonly DatasetRow[] | null>,
): boolean | null {
  switch (scope.type) {
    case 'all':
      return true
    case 'watchlist':
    case 'symbols':
      return scope.symbols.includes(symbol)
    case 'sector': {
      let unknown = false
      for (const board of scope.boards) {
        const rows = members.get(targetKey(board))
        if (!rows) {
          unknown = true
          continue
        }
        if (rows.some((row) => text(row.symbol) === symbol)) return true
      }
      return unknown ? null : false
    }
  }
}

/** 范围里要哪几个板块的成分（服务据此取 cn.boardMembers）。 */
export function membersWanted(rules: readonly CnWatchRule[]): CnSectorTarget[] {
  const wanted = new Map<string, CnSectorTarget>()
  for (const rule of rules) {
    if (!rule.enabled) continue
    if (rule.kind === 'sector') {
      if (rule.targets !== 'all')
        for (const target of rule.targets) if (target.kind !== 'index') wanted.set(targetKey(target), target)
    } else if (rule.scope.type === 'sector') for (const board of rule.scope.boards) wanted.set(targetKey(board), board)
  }
  return [...wanted.values()]
}

/** 这些规则要取哪几张表（服务按它取数，不要的不取）。 */
export function tablesWanted(rules: readonly CnWatchRule[]) {
  const on = rules.filter((rule) => rule.enabled)
  return {
    changes: on.some((rule) => rule.kind === 'stock'),
    boards: on.some((rule) => rule.kind === 'sector' && rule.targets === 'all'),
    indices: on.some(
      (rule) => rule.kind === 'sector' && rule.targets !== 'all' && rule.targets.some((t) => t.kind === 'index'),
    ),
    seals: on.some((rule) => rule.kind === 'seal'),
    members: membersWanted(on),
  }
}

const STOCK_CODES: Readonly<Record<CnStockEvent, string>> = {
  limit_up: CN_WATCH_CODES.limit_up,
  limit_broken: CN_WATCH_CODES.limit_broken,
  resealed: CN_WATCH_CODES.resealed,
  limit_down: CN_WATCH_CODES.limit_down,
  limit_down_open: CN_WATCH_CODES.limit_down_open,
  rocket: CN_WATCH_CODES.rocket,
  dive: CN_WATCH_CODES.dive,
}

export function createCnRulesEngine(): CnRulesEngine {
  /** 冷却：(规则, 对象, 事件类型) → 上次触发的时刻（TSP _last_fire 的键）。跨交易日整张清掉。 */
  const lastFire = new Map<string, number>()
  /** 板块规则的上升沿：(规则, 对象) → 上一轮条件成不成立。 */
  const edges = new Map<string, boolean>()
  /** 板块的涨跌幅历史：对象的键 → [(时刻, 涨跌幅)]，留 31 分钟。 */
  const history = new Map<string, [number, number][]>()
  /** 首笔封单：「代码|哪一侧」→ 当天最早记到的那一笔。 */
  const firsts = new Map<string, CnFirstSeal>()
  /** 封板盘口最后一次给出的盘口时刻（整张表取不到时写「数据停在」）。 */
  let sealsAt: number | null = null
  let day: string | null = null

  const cool = (key: string, minutes: number, now: number): { ok: true } | { ok: false; until: number } => {
    const last = lastFire.get(key)
    const span = minutes * 60_000
    if (last !== undefined && minutes > 0 && now - last < span) return { ok: false, until: last + span }
    return { ok: true }
  }

  const record = (snapshot: CnSectorSnapshot, now: number) => {
    if (!snapshot.valid || snapshot.change === null) return
    const samples = history.get(snapshot.key) ?? []
    // 同一轮里两条规则盯同一个板块：只记一次。
    if (samples.at(-1)?.[0] !== now) samples.push([now, snapshot.change])
    while (samples.length > 0 && samples[0]![0] < now - CN_WATCH_LIMITS.historyMs) samples.shift()
    history.set(snapshot.key, samples)
  }

  const evaluateStock = (rule: CnStockRule, input: CnRulesInput, hits: CnRuleHit[]): CnRuleCheck => {
    const check: CnRuleCheck = { at: input.now, state: 'quiet', fired: 0, suppressed: 0 }
    if (emptyWatchlist(rule.scope)) return { ...check, state: 'nodata', missing: 'watchlist' }
    if (input.stockEvents === null) return { ...check, state: 'nodata', missing: 'changes' }
    let unknownScope = false
    let until: number | undefined
    for (const event of input.stockEvents) {
      const kind = event.kind as CnStockEvent
      if (!rule.events.includes(kind)) continue
      if (kind === 'rocket' && (event.changePercent ?? -Infinity) < rule.rocketPercent) continue
      if (kind === 'dive' && (event.changePercent ?? Infinity) > -rule.divePercent) continue
      if (rule.excludeSt && isSt(event.name)) continue
      if (rule.excludeBj && isBj(event.subject)) continue
      const scoped = inScope(rule.scope, event.subject, input.members)
      if (scoped === null) unknownScope = true
      if (!scoped) continue
      const key = `${rule.id}|${event.subject}|${kind}`
      const gate = cool(key, rule.cooldownMinutes, input.now)
      if (!gate.ok) {
        check.suppressed += 1
        until = until === undefined ? gate.until : Math.min(until, gate.until)
        continue
      }
      lastFire.set(key, input.now)
      check.fired += 1
      hits.push({
        ruleId: rule.id,
        ruleName: rule.name,
        builtin: rule.builtin,
        tier: rule.tier,
        channels: rule.channels,
        code: STOCK_CODES[kind],
        event: event.key,
        subject: event.subject,
        name: event.name,
        at: event.at,
        price: event.price,
        changePercent: event.changePercent,
        basis: {
          kind: 'stock',
          event: kind,
          threshold: kind === 'rocket' ? rule.rocketPercent : kind === 'dive' ? rule.divePercent : null,
        },
      })
    }
    if (check.fired > 0) return { ...check, state: 'fired' }
    if (check.suppressed > 0) return { ...check, state: 'cooldown', ...(until === undefined ? {} : { until }) }
    if (unknownScope) return { ...check, state: 'nodata', missing: 'members' }
    return check
  }

  const sectorSnapshots = (
    rule: CnSectorRule,
    input: CnRulesInput,
  ): { snapshots: CnSectorSnapshot[]; missing?: CnRuleCheck['missing'] } => {
    if (rule.targets === 'all') {
      if (input.boards === null) return { snapshots: [], missing: 'boards' }
      return { snapshots: input.boards.flatMap((row) => boardRowSnapshot(row) ?? []) }
    }
    const snapshots: CnSectorSnapshot[] = []
    let missing: CnRuleCheck['missing']
    for (const target of rule.targets) {
      if (target.kind === 'index') {
        if (input.indices === null) {
          missing = 'indices'
          continue
        }
        const snapshot = indexSnapshot(target, input.indices)
        if (snapshot) snapshots.push(snapshot)
        else missing = 'indices'
        continue
      }
      const rows = input.members.get(targetKey(target))
      if (!rows) {
        missing = 'members'
        continue
      }
      snapshots.push(memberSnapshot(target, rows))
    }
    return { snapshots, ...(missing ? { missing } : {}) }
  }

  const evaluateSector = (rule: CnSectorRule, input: CnRulesInput, hits: CnRuleHit[]): CnRuleCheck => {
    const { now } = input
    const check: CnRuleCheck = { at: now, state: 'quiet', fired: 0, suppressed: 0 }
    if (!cnContinuousLive(now, 2 * 30_000)) return { ...check, state: 'closed' }
    const { snapshots, missing } = sectorSnapshots(rule, input)
    let states: CnRuleCheck[] = []
    let thin: CnRuleCheck['thin']
    let nearest: CnRuleCheck['nearest']
    for (const snapshot of snapshots) {
      record(snapshot, now)
      if (!snapshot.valid) {
        thin = thin
          ? { ...thin, count: thin.count + 1 }
          : {
              name: snapshot.name,
              validCount: snapshot.validCount,
              total: snapshot.total,
              coverage: snapshot.coverage,
              count: 1,
            }
        continue
      }
      const value =
        rule.trigger === 'change'
          ? snapshot.change
          : windowChange(history.get(snapshot.key) ?? [], now, rule.window, snapshot.change)
      const condition = value !== null && (rule.direction === 'up' ? value >= rule.percent : value <= -rule.percent)
      const edgeKey = `${rule.id}|${snapshot.key}`
      const previous = edges.get(edgeKey)
      edges.set(edgeKey, condition)
      if (value !== null) {
        const signed = rule.direction === 'up' ? value : -value
        if (nearest === undefined || signed > (rule.direction === 'up' ? nearest.value : -nearest.value))
          nearest = { name: snapshot.name, value, threshold: rule.direction === 'up' ? rule.percent : -rule.percent }
      }
      if (value === null && rule.trigger === 'momentum') {
        states.push({ ...check, state: 'waiting', window: rule.window })
        continue
      }
      if (previous === undefined) {
        states.push({ ...check, state: 'waiting' })
        continue
      }
      // 上一轮已经在线外：要先回到线内、再穿出去才报（上升沿，TSP monitor.py:887），结论写「已在线外」，别让人以为条件没到。
      if (previous && condition) {
        states.push({ ...check, state: 'holding' })
        continue
      }
      if (!condition) continue
      const event = `sector_${rule.trigger}_${rule.direction}`
      const key = `${rule.id}|${snapshot.key}|${event}`
      const gate = cool(key, rule.cooldownMinutes, now)
      if (!gate.ok) {
        states.push({ ...check, state: 'cooldown', suppressed: 1, until: gate.until })
        continue
      }
      lastFire.set(key, now)
      states.push({ ...check, state: 'fired', fired: 1 })
      hits.push({
        ruleId: rule.id,
        ruleName: rule.name,
        builtin: rule.builtin,
        tier: rule.tier,
        channels: rule.channels,
        code: CN_WATCH_CODES.board,
        // 事件身份跨规则共享（同一轮、同一个板块、同一个方向的穿越是同一件事，服务合成一条推送）；冷却键仍是各条规则自己的。
        event: `${CN_WATCH_CODES.board}:${snapshot.key}:${rule.trigger}:${rule.direction}:${now}`,
        // 对象写代码（BK0475、000300.XSHG），不带类别前缀：收件箱与看板直接显示它。
        subject: snapshot.key.slice(snapshot.key.indexOf(':') + 1),
        name: snapshot.name,
        at: now,
        price: null,
        changePercent: snapshot.change,
        basis: {
          kind: 'sector',
          trigger: rule.trigger,
          window: rule.window,
          direction: rule.direction,
          threshold: rule.percent,
          value: value!,
          snapshot,
        },
      })
    }
    if (thin) states.push({ ...check, state: 'coverage' })
    // 有一个对象取不到就不能说整条「条件未到」。
    if (missing) states.push({ ...check, state: 'nodata', missing })
    return merge(check, states, { thin, nearest })
  }

  const evaluateSeal = (rule: CnSealRule, input: CnRulesInput, hits: CnRuleHit[]): CnRuleCheck => {
    const { now } = input
    const check: CnRuleCheck = { at: now, state: 'quiet', fired: 0, suppressed: 0 }
    // 北京时间当天的第几分钟：14:57 起收盘集合竞价，15:00 收盘。11:30 后多给一分钟，收午盘前几秒的事当场报。
    const minute = Math.floor(((now + 8 * 3_600_000) % 86_400_000) / 60_000)
    if (!cnContinuousLive(now, 60_000) || minute >= 15 * 60) return { ...check, state: 'closed' }
    const auction = minute >= 14 * 60 + 57
    if (emptyWatchlist(rule.scope)) return { ...check, state: 'nodata', missing: 'watchlist' }
    if (input.seals === null)
      return { ...check, state: 'nodata', missing: 'seals', ...(sealsAt === null ? {} : { since: sealsAt }) }
    const states: CnRuleCheck[] = []
    let nearest: CnRuleCheck['nearest']
    let blind: CnRuleCheck['blind']
    let judged = 0
    let unknownScope = false
    const cannot = (name: string, reason: CnBlindReason, since: number | null) => {
      blind = blind ? { ...blind, count: blind.count + 1 } : { name, reason, count: 1, judged: 0, since }
    }
    for (const row of input.seals) {
      const symbol = text(row.symbol)
      const name = text(row.name) || symbol
      if (text(row.side) !== rule.side || symbol === '') continue
      // none 已经开板（那是「炸板 / 翘板」事件，不是预警）；real 真封、fake 假封还在板价上；pending 是判不了。
      const status = text(row.status)
      if (status === 'none') continue
      if (rule.excludeSt && isSt(name)) continue
      if (rule.excludeBj && isBj(symbol)) continue
      const scoped = inScope(rule.scope, symbol, input.members)
      if (scoped === null) unknownScope = true
      if (!scoped) continue
      const depthAt = num(row.depthAt)
      const stale = depthAt !== null && now - depthAt > CN_WATCH_LIMITS.depthStaleMs
      if (auction) {
        cannot(name, 'auction', depthAt)
        continue
      }
      if (status !== 'real' && status !== 'fake') {
        const reason = text(row.reason)
        cannot(
          name,
          reason === 'no_depth' || reason === 'suspended' ? reason : stale ? 'stale' : 'not_fetched',
          depthAt,
        )
        continue
      }
      if (stale) {
        cannot(name, 'stale', depthAt)
        continue
      }
      const amount = num(row.amount)
      const qtyShares = num(row.qty)
      if (amount === null || qtyShares === null) {
        cannot(name, 'no_depth', depthAt)
        continue
      }
      const qty = qtyShares / 100
      const first = firsts.get(`${symbol}|${rule.side}`) ?? null
      // 板价上没有排队的单：按 0 算（炸板信号），不管用哪种口径。
      const empty = qty <= 0 || amount <= 0
      const value = empty
        ? 0
        : rule.metric === 'amount'
          ? amount / 10_000
          : rule.metric === 'qty'
            ? qty
            : first
              ? (amount / first.amount) * 100
              : null
      if (value === null) {
        cannot(name, 'no_first', null)
        continue
      }
      judged += 1
      if (nearest === undefined || value < nearest.value)
        nearest = {
          name,
          value,
          threshold: rule.threshold,
          ...(rule.metric === 'ratio' && first && !first.seen ? { since: first.at } : {}),
        }
      if (value > rule.threshold) continue
      const event = rule.side === 'up' ? 'seal_up' : 'seal_down'
      const key = `${rule.id}|${symbol}|${event}`
      const gate = cool(key, rule.cooldownMinutes, now)
      if (!gate.ok) {
        states.push({ ...check, state: 'cooldown', suppressed: 1, until: gate.until })
        continue
      }
      lastFire.set(key, now)
      states.push({ ...check, state: 'fired', fired: 1 })
      hits.push({
        ruleId: rule.id,
        ruleName: rule.name,
        builtin: rule.builtin,
        tier: rule.tier,
        channels: rule.channels,
        code: CN_WATCH_CODES[event],
        // 同上：同一轮同一只的预警是同一件事，几条封单规则合成一条；冷却键带规则 id。
        event: `${CN_WATCH_CODES[event]}:${symbol}:${now}`,
        subject: symbol,
        name,
        at: now,
        price: num(row.limitPrice),
        changePercent: null,
        basis: {
          kind: 'seal',
          side: rule.side,
          metric: rule.metric,
          threshold: rule.threshold,
          value,
          amount,
          qty,
          first: first?.amount ?? null,
          firstAt: first?.at ?? null,
          firstSeen: first?.seen ?? false,
        },
      })
    }
    if (unknownScope && states.length === 0) return { ...check, state: 'nodata', missing: 'members' }
    if (blind) {
      blind = { ...blind, judged }
      states.push({ ...check, state: 'blind' })
    }
    return merge(check, states, { nearest, blind })
  }

  const forget = (ruleId: string) => {
    const prefix = `${ruleId}|`
    for (const key of lastFire.keys()) if (key.startsWith(prefix)) lastFire.delete(key)
    for (const key of edges.keys()) if (key.startsWith(prefix)) edges.delete(key)
  }

  return {
    forget,
    revise(before, after) {
      if (conditionOf(before) !== conditionOf(after)) {
        forget(after.id)
        return true
      }
      const kept = new Set(membersOf(after))
      for (const symbol of membersOf(before))
        if (!kept.has(symbol))
          for (const key of lastFire.keys()) if (key.startsWith(`${after.id}|${symbol}|`)) lastFire.delete(key)
      // 启停过：板块的上升沿从头记基线（停着的那段没看）。
      if (before.enabled !== after.enabled)
        for (const key of edges.keys()) if (key.startsWith(`${after.id}|`)) edges.delete(key)
      return false
    },
    evaluate(rules, input) {
      const today = sessionDateOf(input.now)
      if (day !== today) {
        // 跨交易日：冷却、上升沿、历史都从头来（TSP _reset_history_for_day；冷却按交易日清是 #3038 定的）。
        lastFire.clear()
        edges.clear()
        history.clear()
        firsts.clear()
        sealsAt = null
        day = today
      }
      for (const row of input.seals ?? []) {
        const depthAt = num(row.depthAt)
        if (depthAt !== null && (sealsAt === null || depthAt > sealsAt)) sealsAt = depthAt
        const found = firstSealOf(row)
        const key = `${text(row.symbol)}|${text(row.side)}`
        const kept = firsts.get(key)
        if (found && (!kept || found.at < kept.at)) firsts.set(key, found)
      }
      const hits: CnRuleHit[] = []
      const checks: Record<string, CnRuleCheck> = {}
      for (const rule of rules) {
        if (!rule.enabled) {
          checks[rule.id] = { at: input.now, state: 'disabled', fired: 0, suppressed: 0 }
          continue
        }
        checks[rule.id] =
          rule.kind === 'stock'
            ? evaluateStock(rule, input, hits)
            : rule.kind === 'sector'
              ? evaluateSector(rule, input, hits)
              : evaluateSeal(rule, input, hits)
      }
      return { hits: hits.sort((a, b) => a.at - b.at), checks }
    },
    snapshot: () => ({ day, lastFire: [...lastFire], firsts: [...firsts] }),
    restore(state) {
      day = state.day
      for (const [key, time] of state.lastFire) lastFire.set(key, time)
      for (const [key, first] of state.firsts) firsts.set(key, first)
    },
  }
}

/** 几个对象的结论合成一条：取最值得说的状态，次数加起来，冷却取最早到期，覆盖不足与离线最近的对象带上。 */
function merge(
  check: CnRuleCheck,
  states: readonly CnRuleCheck[],
  extra: { thin?: CnRuleCheck['thin']; nearest?: CnRuleCheck['nearest']; blind?: CnRuleCheck['blind'] },
): CnRuleCheck {
  let best = check
  let fired = 0
  let suppressed = 0
  let until: number | undefined
  for (const state of states) {
    fired += state.fired
    suppressed += state.suppressed
    if (state.until !== undefined) until = until === undefined ? state.until : Math.min(until, state.until)
    if (STATE_RANK[state.state] < STATE_RANK[best.state]) best = state
  }
  return {
    ...best,
    fired,
    suppressed,
    ...(best.state === 'cooldown' && until !== undefined ? { until } : {}),
    ...(extra.thin ? { thin: extra.thin } : {}),
    ...(extra.blind ? { blind: extra.blind } : {}),
    ...(extra.nearest &&
    (best.state === 'quiet' || best.state === 'waiting' || best.state === 'holding' || best.state === 'coverage')
      ? { nearest: extra.nearest }
      : {}),
  }
}
