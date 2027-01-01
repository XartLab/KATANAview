// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 收件箱条目的正文这一版只有中文（同 alerts/router.ts、alerts/webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// A 股异动事件源（#2236，接注意力路由，决策记录 0057、#2209）：本机服务每隔一段时间取数，按用户的「A 股异动规则」（#3038，判定在市场包
// cn-watch-rules.ts）判出涨停、炸板、回封、跌停、翘板、快速拉升 / 下跌、板块异动、封单预警，写进收件箱；需要处理（action）的规则另经通知路由推到
// 规则选的渠道（monitor/service.ts 的 reports：静默、渠道隔离、重试、投递记录都在那里）。页面关着也照常跑（同价格告警，决策记录 0041：判定在服务里）。
// 规则存在 cn-watch-store.ts（第一次启动写进原来写死的五条，可停可改）；这里只取数、调纯函数、写收件箱与推送，再记下每条规则最近一次的结论（「为什么没触发」）。
// 取数只取开着的规则要的表（cn-watch-rules.ts 的 tablesWanted）：没有个股规则不取 cn.changes，没有封单规则不取 cn.seals。
//
// 请知悉与记录两档照旧经 @katanaview/attention 的 decide 定渠道（打断 / 角标 / 汇总 / 只记录）与原因，收件箱里写明；这两档不推手机（通知路由的约定：只有 action 推）。
// 两个口径是占位，等 #2226：用户状态取 active（还没有前端上报）、敞口取 0（A 股没有持仓；「自选里的品种」算不算相关要前端上报自选，待 #2209 第 3 步定）。

import { emailHtml, escapeHtml } from '../alerts/email-message.ts'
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
import { CN_WATCH_CHANGE_TYPES, CN_WATCH_CODES, createCnDetector, inCnWatchHours } from '@katanaview/market/cn-watch'
import {
  createCnRulesEngine,
  tablesWanted,
  targetKey,
  type CnHitBasis,
  type CnRuleCheck,
  type CnRuleHit,
  type CnRulesInput,
  type CnWatchRule,
} from '@katanaview/market/cn-watch-rules'
import type { Instrument } from '@katanaview/market/instruments'
import { sessionOf, type SessionPhase } from '@katanaview/market/rules'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { ServedSource } from '@katanaview/market/wire/source'
import { buildTextBody } from '../alerts/webhook.ts'
import type { DestinationView } from '../alerts/store.ts'
import type { InboxStore } from '../inbox/store.ts'
import type { ReportChannels } from '../monitor/service.ts'
import type { SourceScope } from '../sources.ts'
import { createCnWatchStore, type CnStoreProblem, type CnWatchStore } from './cn-watch-store.ts'

export { CN_WATCH_CHANGE_TYPES }

/** 收件箱里的来源名（界面按它筛选、写名字：src/connections/agent/inbox.ts 的 SOURCE_CN_WATCH）。 */
export const CN_WATCH_SOURCE = 'cn-watch'

/**
 * 轮询间隔：30 秒，跟 cn.changes 自己的刷新间隔一致（exchanges/ashare/changes.ts 的 CHANGES_REFRESH_SECONDS，同一个间隔里上游共用一次请求，
 * 取得更勤也只是命中缓存）。起步值，待定（测量票 #2240：30 秒里上游新增多少条、漏不漏没量过）。
 */
export const CN_WATCH_INTERVAL_MS = 30_000

/** 一轮里同时取几个板块的成分（cn.boardMembers 一个板块一次）：起步值，待定（#2400）；新浪的限频没量过，别一下子打几十个请求。 */
const MEMBERS_CONCURRENCY = 4

const TIER_LABEL: Readonly<Record<Tier, string>> = { action: '需要处理', notice: '请知悉', record: '记录' }
const TIER_RANK: Readonly<Record<Tier, number>> = { action: 0, notice: 1, record: 2 }

const CODE_TITLE: Readonly<Record<string, string>> = {
  [CN_WATCH_CODES.limit_up]: '涨停',
  [CN_WATCH_CODES.limit_broken]: '炸板',
  [CN_WATCH_CODES.resealed]: '回封',
  [CN_WATCH_CODES.limit_down]: '跌停',
  [CN_WATCH_CODES.limit_down_open]: '跌停翘板',
  [CN_WATCH_CODES.rocket]: '快速拉升',
  [CN_WATCH_CODES.dive]: '快速下跌',
  [CN_WATCH_CODES.board]: '板块异动',
  [CN_WATCH_CODES.seal_up]: '炸板预警',
  [CN_WATCH_CODES.seal_down]: '翘板预警',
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

/** 路由的参数：照 DEFAULT_PARAMS，只给 A 股异动的事件码登记半衰期（跟「行情异常」一样，15 分钟：DEFAULT_PARAMS.halfLifeMs['market.anomaly']），别的数不动。 */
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
/** 北京时间的「YYYY-MM-DD HH:MM:SS」：A 股的事按交易所的钟写。 */
const beijingTime = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
const integer = (value: number) => Math.round(value).toLocaleString('en-US')
const COOLDOWN_TEXT = (minutes: number) =>
  minutes === 0 ? '不冷却' : minutes >= 1440 ? '当天一次' : `冷却 ${minutes} 分钟`

/** 「依据」那一行：阈值与实际值；板块另写有效成分、覆盖率、涨跌家数与领涨。 */
export function basisText(basis: CnHitBasis): string | null {
  switch (basis.kind) {
    case 'stock':
      if (basis.threshold === null) return null
      return basis.event === 'rocket' ? `当日涨幅不低于 ${basis.threshold}%` : `当日跌幅不低于 ${basis.threshold}%`
    case 'sector': {
      const { snapshot } = basis
      const head =
        basis.trigger === 'change'
          ? `当日涨跌幅 ${percentText(basis.value)} ${basis.direction === 'up' ? '≥' : '≤'} ${basis.direction === 'up' ? '+' : '-'}${basis.threshold.toFixed(2)}%`
          : `${basis.window} 分钟内 ${percentText(basis.value)} ${basis.direction === 'up' ? '≥' : '≤'} ${basis.direction === 'up' ? '+' : '-'}${basis.threshold.toFixed(2)}%（当日 ${percentText(snapshot.change)}）`
      const coverage =
        snapshot.coverage === null
          ? `有效成分 ${snapshot.validCount} 只（上游板块指数，覆盖率不判）`
          : `有效成分 ${snapshot.validCount}/${snapshot.total} 只，覆盖 ${Math.round(snapshot.coverage * 100)}%`
      // 上涨规则写领涨，下跌规则写领跌（只有选了具体板块、按成分算时才有领跌）。
      const lead = basis.direction === 'down' && snapshot.laggard ? snapshot.laggard : snapshot.leader
      const leader = lead
        ? `；${lead === snapshot.leader ? '领涨' : '领跌'} ${lead.name || lead.symbol} ${percentText(lead.changePercent)}`
        : ''
      return `${head}；${coverage}；上涨 ${snapshot.up}、下跌 ${snapshot.down}${leader}`
    }
    case 'seal': {
      const unseen = basis.firstAt !== null && !basis.firstSeen
      const value =
        basis.qty <= 0 || basis.amount <= 0
          ? `${basis.side === 'up' ? '涨停' : '跌停'}价上排队量为 0（${basis.side === 'up' ? '炸板' : '翘板'}信号）`
          : basis.metric === 'amount'
            ? `封单额 ${integer(basis.value)} 万元 ≤ ${integer(basis.threshold)} 万元`
            : basis.metric === 'qty'
              ? `封单量 ${integer(basis.value)} 手 ≤ ${integer(basis.threshold)} 手`
              : `封单额是${unseen ? '起算时' : '首封时'}的 ${basis.value.toFixed(0)}% ≤ ${basis.threshold}%`
      const first =
        basis.first === null
          ? ''
          : unseen
            ? `；没看到首封，按 ${beijingTime(basis.firstAt!).slice(11, 16)} 起算（封单 ${integer(basis.first / 10_000)} 万元）`
            : `；首封 ${integer(basis.first / 10_000)} 万元`
      return `${value}；现封单 ${integer(basis.amount / 10_000)} 万元、${integer(basis.qty)} 手${first}`
    }
  }
}

/** 一条规则最近的样子（界面规则那一行写的）。 */
export type CnRuleStatus = {
  check: CnRuleCheck | null
  /** 最近一次触发：时刻、对象名（个股和封单规则另带品种引用，便于直接看图）；今天触发了几次。 */
  last: { at: number; name: string; symbol?: string } | null
  today: number
}

export type CnWatchView = {
  at: number
  rules: readonly CnWatchRule[]
  status: Record<string, CnRuleStatus>
  /** 可选的通知渠道（不含地址）；没有通知路由（测试车道）是 null。 */
  channels: DestinationView[] | null
  /** 规则文件哪里读不懂；都读得懂是 null。 */
  problem: CnStoreProblem | null
  /** 今天本机服务停着没判的那一段（from 为 null 是今天这次启动之前都没判过）；没有是 null。 */
  gap: { from: number | null; to: number } | null
}

export type CnWatchOptions = {
  scope: Pick<SourceScope, 'clock' | 'sources' | 'resolve'>
  inbox: InboxStore
  /** 规则存档；不给就是内存里一份（内置的五条）。 */
  store?: CnWatchStore
  /** 需要处理的规则推到哪：监控服务的通知渠道（只有主范围有）；不给就只进收件箱。 */
  channels?: () => ReportChannels | null
  /** 轮询间隔（测试里用）；默认 CN_WATCH_INTERVAL_MS。 */
  intervalMs?: number
  /** 此刻的毫秒时间戳，用来判交易时段与给事件记时；默认 scope.clock.now。生产入口的测试用它把钟点固定在盘中或盘外（production.ts 的 cnWatch.now）。 */
  now?: () => number
  /** 用户此刻在干什么；默认 active（占位，等 #2226 的前端上报）。 */
  activity?: () => Activity
  /** 事件涉及的风险敞口（占账户权益的比例）；默认 0（占位，同上）。 */
  exposure?: (hit: CnRuleHit) => number
  log?: (message: string, error?: unknown) => void
}

export type CnWatchService = {
  /** 等在飞的这一轮取完、推送发完（测试、车道拨时钟后用）。 */
  settled(): Promise<void>
  store: CnWatchStore
  view(): CnWatchView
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

/** 几条规则命中同一件事合成一条：层级取最高的，渠道并起来。 */
type Group = { hits: CnRuleHit[]; tier: Tier }

export function createCnWatchService(options: CnWatchOptions): CnWatchService {
  const { scope, inbox } = options
  const clock = scope.clock
  const log = options.log ?? (() => {})
  const activity = options.activity ?? (() => 'active' as const)
  const exposure = options.exposure ?? (() => 0)
  const interval = options.intervalMs ?? CN_WATCH_INTERVAL_MS
  const nowOf = options.now ?? (() => clock.now())
  const store = options.store ?? createCnWatchStore({ now: nowOf, log })
  const detector = createCnDetector()
  const engine = createCnRulesEngine()
  const abort = new AbortController()
  const pushes = new Set<Promise<void>>()
  const checks = new Map<string, CnRuleCheck>()
  const lastHit = new Map<string, { at: number; name: string; symbol?: string; day: string }>()
  const todayCount = new Map<string, { day: string; count: number }>()
  let state = createState(PARAMS)
  let inflight: Promise<void> | null = null
  let closed = false
  const saved = store.loadState()
  if (saved) engine.restore(saved.engine)
  let gap: CnWatchView['gap'] = null
  let started = false
  let lastRoundAt = saved?.lastRoundAt ?? null
  const save = () => {
    if (lastRoundAt !== null) store.saveState({ engine: engine.snapshot(), lastRoundAt })
  }

  /** 这次启动第一次开判时：今天中间有没有该判而没判的一段（停机、晚启动），那段的事不补报。 */
  const missedSince = (now: number): CnWatchView['gap'] => {
    const from = saved && dayOf(saved.lastRoundAt) === dayOf(now) ? saved.lastRoundAt : null
    const start = from ?? Date.parse(`${dayOf(now)}T09:30:00+08:00`)
    for (let time = start + 2 * interval; time < now; time += 60_000)
      if (inCnWatchHours(time, 0)) return { from, to: now }
    return null
  }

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

  const markAll = (state: CnRuleCheck['state'], now: number) => {
    for (const rule of store.rules())
      checks.set(rule.id, { at: now, state: rule.enabled ? state : 'disabled', fired: 0, suppressed: 0 })
  }

  const dayOf = (now: number) => new Date(now + 8 * 3_600_000).toISOString().slice(0, 10)

  const push = (group: Group, title: string, text: string, data: Record<string, unknown>) => {
    const port = options.channels?.()
    if (!port) return '需要处理，但这里没有通知渠道，只进收件箱'
    const all = port.list()
    const wanted = new Set<string>()
    let everyone = false
    for (const hit of group.hits) {
      if (hit.tier !== 'action') continue
      if (hit.channels.length === 0) everyone = true
      for (const id of hit.channels) wanted.add(id)
    }
    if (everyone) for (const destination of all) if (destination.enabled) wanted.add(destination.id)
    const targets = [...wanted]
    if (targets.length === 0) return '需要处理，但还没有开着的通知渠道，只进收件箱'
    const first = group.hits[0]!
    // 记录里只能写真会推到的：删了的、停了的、静默中的都写明没推。
    const found = targets.map((id) => all.find((destination) => destination.id === id))
    const live = found.flatMap((destination) => (destination?.enabled ? [destination] : []))
    const skipped = [
      ...found.flatMap((destination) => (destination && !destination.enabled ? [`${destination.name} 已停用`] : [])),
      ...(found.includes(undefined) ? [`${found.filter((item) => !item).length} 个渠道已删除`] : []),
    ]
    if (live.length === 0) return `需要处理，但没有推送（${skipped.join('、')}），只进收件箱`
    const names = live.map((destination) => destination.name).join('、')
    const silence = port.silenced({ code: first.code, subject: first.subject, at: first.at })
    if (silence) return `静默中（${silence.note || '无备注'}），没有推到 ${names}`
    const work = port
      .push({
        code: first.code,
        subject: first.subject,
        at: first.at,
        refs: [],
        targets: live.map((destination) => destination.id),
        body: (destination) =>
          destination.preset === 'email'
            ? {
                subject: `[KATANA] ${text.split('\n')[0]}`,
                text,
                html: emailHtml(text.split('\n')[0]!, `<p>${escapeHtml(text).replaceAll('\n', '<br>')}</p>`, []),
              }
            : destination.preset === 'wecom-bot'
              ? { markdown: { content: text } }
              : (buildTextBody(destination, text, data) as object),
      })
      .then(
        (outcomes) => {
          for (const outcome of outcomes)
            if (outcome.status === 'failed') log(`cn watch: push to ${outcome.name} failed: ${outcome.reason ?? ''}`)
        },
        (error: unknown) => log('cn watch: push failed', error),
      )
    pushes.add(work)
    void work.finally(() => pushes.delete(work))
    const rest = skipped.length === 0 ? '' : `；没推：${skipped.join('、')}`
    return `推到 ${names}（${title}；结果在「设置 › 推送渠道 › 最近的推送」${rest}）`
  }

  const publish = (group: Group, now: number) => {
    const first = group.hits[0]!
    const title = CODE_TITLE[first.code] ?? first.code
    const who = first.name === first.subject ? first.subject : `${first.name}（${first.subject}）`
    const detail =
      first.basis.kind === 'stock'
        ? `涨跌幅 ${percentText(first.changePercent)}${first.price === null ? '' : `，价格 ${first.price}`}`
        : first.basis.kind === 'sector'
          ? `当日涨跌幅 ${percentText(first.changePercent)}`
          : `${first.basis.side === 'up' ? '涨停' : '跌停'}价 ${first.price ?? '—'}`
    const rules = group.hits.map(
      (hit) =>
        `${hit.ruleName}（${COOLDOWN_TEXT(store.rules().find((r) => r.id === hit.ruleId)?.cooldownMinutes ?? 0)}）`,
    )
    const basis = [...new Set(group.hits.map((hit) => basisText(hit.basis)).filter((line) => line !== null))]
    let delivery: string
    if (group.tier === 'action') {
      const text = `[${TIER_LABEL.action}] ${title}：${who} ${detail}${basis[0] ? `；${basis[0]}` : ''}`
      delivery = push(group, title, text, {
        code: first.code,
        subject: first.subject,
        name: first.name,
        at: first.at,
        rules: group.hits.map((hit) => hit.ruleName),
        basis: first.basis,
      })
    } else {
      const input: AttentionEvent = {
        code: first.code,
        tier: group.tier,
        subject: first.subject,
        key: first.event,
        at: first.at,
        exposure: exposure(first),
      }
      const ctx: AttentionContext = { session: sessionAt(now), activity: activity(), now }
      const decision = decide(input, ctx, state, PARAMS)
      if (decision.channel === 'interrupt') state = observeInterrupt(state, ctx, now, PARAMS.windowMs)
      delivery = describeDecision(decision.channel, decision.reason)
    }
    try {
      inbox.publish({
        source: CN_WATCH_SOURCE,
        title: `${title}：${first.name}`,
        body: [
          `**${title}**（${TIER_LABEL[group.tier]}）`,
          '',
          `- 对象：${who}`,
          `- 详情：${detail}`,
          ...basis.map((line) => `- 依据：${line}`),
          `- 规则：${rules.join('、')}`,
          `- 时间：${beijingTime(first.at)}（北京时间）`,
          `- 推送：${delivery}`,
        ].join('\n'),
        key: first.event,
        ts: first.at,
        facts: {
          kind: first.code,
          subject: first.subject,
          name: first.name,
          ...(first.price === null ? {} : { price: first.price }),
          ...(first.changePercent === null ? {} : { changePercent: first.changePercent }),
        },
      })
    } catch (error) {
      log('the cn watch notification could not be written to the inbox', error)
    }
  }

  const deliver = (hits: readonly CnRuleHit[], now: number) => {
    const groups = new Map<string, Group>()
    for (const hit of hits) {
      const day = dayOf(now)
      const symbol = hit.code === CN_WATCH_CODES.board ? undefined : hit.subject
      lastHit.set(hit.ruleId, { at: hit.at, name: hit.name, ...(symbol ? { symbol } : {}), day })
      const counted = todayCount.get(hit.ruleId)
      todayCount.set(hit.ruleId, { day, count: counted?.day === day ? counted.count + 1 : 1 })
      const group = groups.get(hit.event)
      if (!group) groups.set(hit.event, { hits: [hit], tier: hit.tier })
      else {
        group.hits.push(hit)
        if (TIER_RANK[hit.tier] < TIER_RANK[group.tier]) group.tier = hit.tier
      }
    }
    for (const group of groups.values()) publish(group, now)
  }

  const members = async (source: ServedSource, targets: ReturnType<typeof tablesWanted>['members']) => {
    const found = new Map<string, DatasetRow[] | null>()
    const queue = [...targets]
    const worker = async () => {
      for (let target = queue.shift(); target; target = queue.shift()) {
        const { code, name } = target
        found.set(
          targetKey(target),
          await tryRows(`cn.boardMembers ${name}`, async () => [
            await query(source, 'cn.boardMembers', { board: code }),
          ]),
        )
      }
    }
    await Promise.all(Array.from({ length: Math.min(MEMBERS_CONCURRENCY, queue.length) }, worker))
    return found
  }

  /** 规则文件读不出来时一条提醒都不会有：写进收件箱（不用打开规则面板就看得到），一回只写一条。 */
  let toldUnreadable = false
  const reportUnreadable = (now: number) => {
    const unreadable = store.problem()?.kind === 'unreadable'
    if (unreadable && !toldUnreadable)
      try {
        inbox.publish({
          source: CN_WATCH_SOURCE,
          title: '异动提醒停了：规则文件读不出来',
          body: [
            '本机服务读不出 cn-watch-rules.json，现在一条规则都不判，也不会改写这个文件。',
            '修好或挪走它以后自动恢复。',
          ].join('\n'),
          key: `cn-watch-rules-unreadable:${dayOf(now)}`,
          ts: now,
        })
      } catch (error) {
        log('the cn watch notification could not be written to the inbox', error)
        return
      }
    toldUnreadable = unreadable
  }

  const run = async () => {
    const now = nowOf()
    reportUnreadable(now)
    // 盘外不取（非交易日、午休、收盘后）：上游那时给的是上一段的同一张表。收盘后多留两个轮询间隔，取到最后几秒的事。
    // 先判时段再找数据源：scope.resolve 会把数据源建起来（A 股的日序列存档一建就补报昨天没存下的），盘外不该因为这里去建它。
    if (!inCnWatchHours(now, 2 * interval)) return markAll('closed', now)
    const found = sourceOf(scope)
    if (!found) return markAll('nosource', now)
    const { source } = found
    const rules = store.rules()
    const wanted = tablesWanted(rules)
    const [changes, boards, indices, seals, memberRows] = await Promise.all([
      wanted.changes
        ? tryRows('cn.changes', async () => [await query(source, 'cn.changes', { types: [...CN_WATCH_CHANGE_TYPES] })])
        : Promise.resolve(null),
      wanted.boards
        ? tryRows('cn.boards', () =>
            Promise.all([
              query(source, 'cn.boards', { type: 'concept' }),
              query(source, 'cn.boards', { type: 'industry' }),
            ]),
          )
        : Promise.resolve(null),
      wanted.indices
        ? tryRows('cn.indices', async () => [await query(source, 'cn.indices', {})])
        : Promise.resolve(null),
      wanted.seals ? tryRows('cn.seals', async () => [await query(source, 'cn.seals', {})]) : Promise.resolve(null),
      members(source, wanted.members),
    ])
    if (closed) return
    state = stepBudget(state, PARAMS, now)
    const input: CnRulesInput = {
      now,
      // 没有个股规则时不取、也不喂探测：后来开了个股规则，第一次取到的照旧只当基线。
      stockEvents: changes === null ? null : detector.poll({ changes, now }),
      boards,
      members: memberRows,
      indices,
      seals,
    }
    const result = engine.evaluate(store.rules(), input)
    for (const [id, check] of Object.entries(result.checks)) checks.set(id, check)
    if (!started) {
      started = true
      gap = missedSince(now)
    }
    lastRoundAt = now
    save()
    deliver(result.hits, now)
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
  // 规则改了：那条规则的上升沿与冷却从头来（TSP 规则签名变了就重来），结论清掉，马上再判一轮。
  const unwatchStore = store.subscribe((id, before, after) => {
    let reset = true
    if (before && after) reset = engine.revise(before, after)
    else engine.forget(id)
    save()
    checks.delete(id)
    if (reset) {
      lastHit.delete(id)
      todayCount.delete(id)
    }
    tick()
  })

  return {
    store,
    settled: async () => {
      while (inflight) await inflight
      while (pushes.size > 0) await Promise.all(pushes)
    },
    view() {
      const now = nowOf()
      const day = dayOf(now)
      const rules = store.rules()
      const status: Record<string, CnRuleStatus> = {}
      for (const rule of rules) {
        const hit = lastHit.get(rule.id)
        const counted = todayCount.get(rule.id)
        status[rule.id] = {
          check: checks.get(rule.id) ?? null,
          last: hit ? { at: hit.at, name: hit.name, ...(hit.symbol ? { symbol: hit.symbol } : {}) } : null,
          today: counted?.day === day ? counted.count : 0,
        }
      }
      return {
        at: now,
        rules,
        status,
        channels: options.channels?.()?.list() ?? null,
        problem: store.problem(),
        gap: gap && dayOf(gap.to) === day ? gap : null,
      }
    },
    close() {
      closed = true
      abort.abort()
      stopTimer()
      unsubscribe()
      unwatchStore()
    },
  }
}
