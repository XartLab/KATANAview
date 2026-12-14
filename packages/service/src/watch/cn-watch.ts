// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 收件箱条目的正文这一版只有中文（同 alerts/router.ts、alerts/webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// A 股异动事件源（#2236，接注意力路由，决策记录 0057、#2209）：本机服务每隔一段时间从 cn.changes 与 cn.boards 认出新发生的
// 涨停 / 炸板 / 回封 / 快速拉升 / 板块异动（探测的纯逻辑与口径在市场包 cn-watch.ts），当作 attention.source，
// 交给 @katanaview/attention 的 decide 定渠道（打断 / 角标 / 汇总 / 只记录）与原因，写进收件箱：每条都带渠道与原因，不加用户规则页。
// 页面关着也照常跑（同价格告警，决策记录 0041：判定在服务里）。
//
// 现状（2026-11-21 读 main ee21d75）：#2209 第 2 步（服务路由 + 情境上报，PR #2226）还没合进 main，服务里没有路由器可挂，所以这里接最小的一段：
// 自己持有一份路由状态（打断预算的对偶变量、处理概率），事件算一次 decide、写收件箱；选了「打断」的记进预算，但这一版不推手机（推送在 #2226 的通知路由里），
// 收件箱里照实写「没推」。#2226 合进来后：事件改走事件流（events.append），由那一个路由决定，这个文件的 route 与 describe 删掉，只留数据源这一半。
// 两个口径是占位，等 #2226：用户状态取 active（还没有前端上报）、敞口取 0（A 股没有持仓；「自选里的品种」算不算相关要前端上报自选，待 #2209 第 3 步定）。

import {
  createState,
  decide,
  DEFAULT_PARAMS,
  observeInterrupt,
  stepBudget,
  type Activity,
  type AttentionContext,
  type AttentionEvent,
  type AttentionParams,
  type Channel,
  type Reason,
  type Session,
  type Tier,
} from '@katanaview/attention'
import {
  CN_WATCH_CODES,
  createCnDetector,
  inCnWatchHours,
  type CnWatchEvent,
  type CnWatchKind,
} from '@katanaview/market/cn-watch'
import type { Instrument } from '@katanaview/market/instruments'
import { sessionOf, type SessionPhase } from '@katanaview/market/rules'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { InboxStore } from '../inbox/store.ts'
import type { SourceScope } from '../sources.ts'

/** 收件箱里的来源名（界面按它筛选、写名字：src/connections/inbox.ts 的 SOURCE_CN_WATCH）。 */
export const CN_WATCH_SOURCE = 'cn-watch'

/**
 * 轮询间隔：30 秒，跟 cn.changes 自己的刷新间隔一致（exchanges/ashare/changes.ts 的 CHANGES_REFRESH_SECONDS，同一个间隔里上游共用一次请求，
 * 取得更勤也只是命中缓存）。起步值，待定（测量票 #2240：30 秒里上游新增多少条、漏不漏没量过）。
 */
export const CN_WATCH_INTERVAL_MS = 30_000

/** 只取这三类异动（封涨停、打开涨停、火箭发射）：探测只认这几类，别的 19 类不取（不传 types 是全部 22 类、每页 5000 条最多翻 10 页）。 */
export const CN_WATCH_CHANGE_TYPES = ['limit_up_seal', 'limit_up_open', 'rocket_launch'] as const

/** 各类事件的层级：涨停、炸板、回封请知悉，快速拉升与板块异动只记录。起步值，待定（#2240，要从收件箱的影子日志里看用户实际处理了哪类）。 */
const TIER: Readonly<Record<CnWatchKind, Tier>> = {
  limit_up: 'notice',
  limit_broken: 'notice',
  resealed: 'notice',
  rocket: 'record',
  board: 'record',
}

const TIER_LABEL: Readonly<Record<Tier, string>> = { action: '需要处理', notice: '请知悉', record: '记录' }

const KIND_TITLE: Readonly<Record<CnWatchKind, string>> = {
  limit_up: '涨停',
  limit_broken: '炸板',
  resealed: '回封',
  rocket: '快速拉升',
  board: '板块异动',
}

const CHANNEL_LABEL: Readonly<Record<Channel, string>> = {
  interrupt: '打断',
  badge: '角标',
  digest: '汇总',
  log: '只记录',
}
const REASON_TEXT: Readonly<Record<Exclude<Reason, 'best'>, string>> = {
  safety: '安全类必推',
  budget: '这一小时打断已多',
  busy: '你正忙，回头再看',
  unrelated: '与持仓无关',
}

/** 路由的参数：照 DEFAULT_PARAMS，只给这五个事件码登记半衰期（跟「行情异常」一样，15 分钟：DEFAULT_PARAMS.halfLifeMs['market.anomaly']），别的数不动。 */
const PARAMS: AttentionParams = {
  ...DEFAULT_PARAMS,
  halfLifeMs: {
    ...DEFAULT_PARAMS.halfLifeMs,
    ...Object.fromEntries(
      Object.values(CN_WATCH_CODES).map((code) => [
        code,
        DEFAULT_PARAMS.halfLifeMs['market.anomaly'] ?? DEFAULT_PARAMS.defaultHalfLifeMs,
      ]),
    ),
  },
}

/** 开盘集合竞价 → open，连续竞价 → intraday，收盘集合竞价 → close，午休、盘后、休市 → closed（#2226 的 attention/session.ts 同一口径，合进来后改用它）。 */
const SESSION_OF_PHASE: Readonly<Record<SessionPhase, Session>> = {
  open_auction: 'open',
  continuous: 'intraday',
  break: 'closed',
  close_auction: 'close',
  after_hours: 'closed',
  closed: 'closed',
}

/** sessionOf 只读场所，但它的参数是完整的品种：造一个只有场所有意义的。 */
const PROBE: Instrument = {
  ref: 'PROBE.XSHG',
  code: 'PROBE',
  symbol: 'PROBE',
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: 'PROBE',
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
}

const sessionAt = (now: number): Session => {
  const span = sessionOf(PROBE, now)
  return span ? SESSION_OF_PHASE[span.phase] : 'intraday'
}

/** 收件箱「推送：」那一行：渠道和原因（格式同 alerts/router.ts 的 describeDecision）。 */
export function describeDecision(channel: Channel, reason: Reason): string {
  const why = reason === 'best' ? null : REASON_TEXT[reason]
  if (channel === 'interrupt') return `打断（${why ? `${why}，` : ''}这一版还没接手机推送，只进收件箱）`
  return `${CHANNEL_LABEL[channel]}，不推送（${why ?? '综合下来不值得打断'}）`
}

const percentText = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`)

export type CnWatchOptions = {
  scope: Pick<SourceScope, 'clock' | 'sources' | 'resolve'>
  inbox: InboxStore
  /** 轮询间隔（测试里用）；默认 CN_WATCH_INTERVAL_MS。 */
  intervalMs?: number
  /** 此刻的毫秒时间戳，用来判交易时段与给事件记时；默认 scope.clock.now。生产入口的测试用它把钟点固定在盘中或盘外（production.ts 的 cnWatch.now）。 */
  now?: () => number
  /** 用户此刻在干什么；默认 active（占位，等 #2226 的前端上报）。 */
  activity?: () => Activity
  /** 事件涉及的风险敞口（占账户权益的比例）；默认 0（占位，同上）。 */
  exposure?: (event: CnWatchEvent) => number
  log?: (message: string, error?: unknown) => void
}

export type CnWatchService = {
  /** 等在飞的这一轮取完（测试、车道拨时钟后用）。 */
  settled(): Promise<void>
  close(): void
}

/** 有 cn.changes 的、已就绪的数据源；没有返回 null（没连 A 股、或连着但没就绪）。 */
function sourceOf(scope: CnWatchOptions['scope']): { info: SourceInfo; source: ServedSource } | null {
  const info = scope.sources
    .list()
    .find((item) => item.state === 'ready' && item.datasets?.some((dataset) => dataset.id === 'cn.changes'))
  if (!info) return null
  const source = scope.resolve(info.id, scope.clock)
  return source?.query ? { info, source } : null
}

export function createCnWatchService(options: CnWatchOptions): CnWatchService {
  const { scope, inbox } = options
  const clock = scope.clock
  const log = options.log ?? (() => {})
  const activity = options.activity ?? (() => 'active' as const)
  const exposure = options.exposure ?? (() => 0)
  const interval = options.intervalMs ?? CN_WATCH_INTERVAL_MS
  const nowOf = options.now ?? (() => clock.now())
  const detector = createCnDetector()
  const abort = new AbortController()
  let state = createState(PARAMS)
  let inflight: Promise<void> | null = null
  let closed = false

  const query = async (source: ServedSource, dataset: string, params: Record<string, unknown>): Promise<DatasetTable> =>
    source.query!(dataset, params, abort.signal)

  /** 一张表取不到（原因在日志里）就是 null：这一轮不认这一类事件，别的照常。 */
  const tryRows = async (what: string, load: () => Promise<DatasetTable[]>): Promise<DatasetRow[] | null> => {
    try {
      return (await load()).flatMap((table) => table.rows)
    } catch (error) {
      if (!abort.signal.aborted) log(`cn watch: ${what} could not be read`, error)
      return null
    }
  }

  const route = (event: CnWatchEvent, now: number) => {
    const input: AttentionEvent = {
      code: event.code,
      tier: TIER[event.kind],
      subject: event.subject,
      key: event.key,
      at: event.at,
      exposure: exposure(event),
    }
    const ctx: AttentionContext = { session: sessionAt(now), activity: activity(), now }
    const decision = decide(input, ctx, state, PARAMS)
    if (decision.channel === 'interrupt') state = observeInterrupt(state, ctx, now, PARAMS.windowMs)
    // 决策日志行（0057 第 5 节，logRow）这一版不写：日志文件的存储在 #2226（attention/store.ts），合进来后在这里 append。
    const title = KIND_TITLE[event.kind]
    const who = event.name === event.subject ? event.subject : `${event.name}（${event.subject}）`
    const detail =
      event.kind === 'board'
        ? `涨跌幅 ${percentText(event.changePercent)}`
        : `涨跌幅 ${percentText(event.changePercent)}${event.price === null ? '' : `，价格 ${event.price}`}`
    try {
      inbox.publish({
        source: CN_WATCH_SOURCE,
        title: `${title}：${event.name}`,
        body: [
          `**${title}**（${TIER_LABEL[input.tier]}）`,
          '',
          `- 对象：${who}`,
          `- 详情：${detail}`,
          `- 时间：${new Date(event.at).toISOString()}`,
          `- 推送：${describeDecision(decision.channel, decision.reason)}`,
        ].join('\n'),
        key: event.key,
        ts: event.at,
        // 结构化要点（#2847）：看板「监控通知」格按它认类型、联动品种，不去拆上面的中文正文。
        facts: {
          kind: event.code,
          subject: event.subject,
          name: event.name,
          ...(event.price === null ? {} : { price: event.price }),
          ...(event.changePercent === null ? {} : { changePercent: event.changePercent }),
        },
      })
    } catch (error) {
      log('the cn watch notification could not be written to the inbox', error)
    }
  }

  const run = async () => {
    const now = nowOf()
    // 盘外不取（非交易日、午休、收盘后）：上游那时给的是上一段的同一张表。收盘后多留两个轮询间隔，取到最后几秒的事。
    // 先判时段再找数据源：scope.resolve 会把数据源建起来（A 股的日序列存档一建就补报昨天没存下的），盘外不该因为这里去建它。
    if (!inCnWatchHours(now, 2 * interval)) return
    const found = sourceOf(scope)
    if (!found) return
    const { source } = found
    const [changes, boards] = await Promise.all([
      tryRows('cn.changes', async () => [await query(source, 'cn.changes', { types: [...CN_WATCH_CHANGE_TYPES] })]),
      tryRows('cn.boards', () =>
        Promise.all([
          query(source, 'cn.boards', { type: 'concept' }),
          query(source, 'cn.boards', { type: 'industry' }),
        ]),
      ),
    ])
    if (closed) return
    state = stepBudget(state, PARAMS, now)
    for (const event of detector.poll({ changes, boards, now })) route(event, now)
  }

  /** 一次只跑一轮：这一轮没取完又来了 tick，等它完了再跑一轮（拨时钟拨得快时不丢这一刻的事）。 */
  let again = false
  const start = () => {
    inflight = run()
      .catch((error: unknown) => log('cn watch: a round failed', error))
      .finally(() => {
        inflight = null
        if (again && !closed) {
          again = false
          start()
        }
      })
  }
  const tick = () => {
    if (closed) return
    if (inflight) again = true
    else start()
  }

  const stopTimer = clock.every(interval, tick)
  // 开头先取一次作基线（已有的异动只记下，不出事件）。
  tick()
  const unsubscribe = scope.sources.subscribe(tick)

  return {
    settled: async () => {
      while (inflight) await inflight
    },
    close() {
      closed = true
      abort.abort()
      stopTimer()
      unsubscribe()
    },
  }
}
