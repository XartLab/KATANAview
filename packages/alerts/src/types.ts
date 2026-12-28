// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertWatch, AlertWatchDraft, TriggerWatch } from './watch.ts'

// 价格告警的数据形状（#40、#535）。界面上的中文名（条件、频率、窗口、状态）不在包里，在应用的 src/panels/kit/alerts/alerts.ts。

/**
 * 价位类：cross 穿越（哪个方向都算）、above 上穿、below 下穿（这三个是一下子的事）；greater 高于、less 低于（是一种状态）。
 * 通道类（price 是下沿、upper 是上沿）：enter 进入、exit 离开（一下子的事）；inside 在通道内、outside 在通道外（状态）。
 * 移动类（price 是幅度、window 是窗口）：up / down 在窗口内从最低涨了 / 从最高跌了这么多，upPct / downPct 按百分比（状态）。
 * signal 出现信号（策略信号、指标标记），只有按 K 线判定的提醒有（watch.ts），price 用不上、是 0。
 * 持仓提醒（#3067）加的：atLeast 不低于、atMost 不高于（价位类的状态，含等于，同 TSP 止盈止损的 >= / <=）；
 * date 日期类（price 是提醒的时刻，UTC 毫秒），到了这一刻就触发，跟价格无关。
 */
export type AlertCondition =
  | 'cross'
  | 'above'
  | 'below'
  | 'greater'
  | 'less'
  | 'enter'
  | 'exit'
  | 'inside'
  | 'outside'
  | 'up'
  | 'down'
  | 'upPct'
  | 'downPct'
  | 'signal'
  | 'atLeast'
  | 'atMost'
  | 'date'
export type ConditionKind = 'level' | 'channel' | 'move' | 'signal' | 'date'
/**
 * once：触发一次就停（已触发）；every：每次发生（状态类是每次由不成立变成成立）触发一次，一直生效；
 * minute：照 TradingView 的 Once per minute，发生或成立期间最多每分钟一次。
 */
export type AlertRepeat = 'once' | 'every' | 'minute'
/** 照 TradingView：生效、已触发停止、手动停止、已过期。 */
export type AlertStatus = 'active' | 'triggered' | 'stopped' | 'expired'

/** 条件本身：价位（或下沿、或幅度）、上沿（只有通道类有）、窗口（只有移动类有，毫秒）。 */
export type AlertRule = { condition: AlertCondition; price: number; upper: number | null; window: number | null }

export type PriceAlert = AlertRule & {
  id: string
  symbol: string
  repeat: AlertRepeat
  /** 到这一刻还没触发（或 every 一直到这一刻）就过期；null 不过期。 */
  expiresAt: number | null
  note: string
  /** 这条提醒单独选的提示音（应用认的值，如某套装、我的音频）；没有这个字段跟随设置。 */
  sound?: string
  status: AlertStatus
  createdAt: number
  /** 从这一刻起看（新建、编辑、恢复的那一刻）：之前的成交只当起点，不触发。 */
  armedAt: number
  /** 最近一次触发的时刻。 */
  triggeredAt: number | null
  /** 有它的按 K 线判定（指标、画线、策略信号，watch.ts）；没有的是逐笔判定的价格提醒。 */
  watch?: AlertWatch
  /** 按交易台账的买入批次生成的持仓提醒（#3067）带的批次标识；别的提醒没有。 */
  lot?: LotTag
}

/** 触发记录的一条：哪条告警、什么时候、当时的价格。告警删了记录还留着，所以带上品种与条件。 */
export type AlertTrigger = AlertRule & {
  id: string
  alert: string
  symbol: string
  at: number
  last: number
  watch?: TriggerWatch
  /** 触发时提醒上单独选的提示音。 */
  sound?: string
  /** 不是价格碰到了，是持仓提醒要告诉用户的一件事：除权除息停下了、行情断了没在盯。 */
  notice?: LotNotice
}

export type LotNotice = 'exRight' | 'stalled'

/** 判定那一侧报上来的一次触发。 */
export type AlertHit = { id: string; at: number; last: number; watch?: TriggerWatch }

export type AlertBook = { alerts: PriceAlert[]; log: AlertTrigger[] }

export type AlertDraft = {
  symbol: string
  condition: AlertCondition
  price: number
  upper?: number | null
  window?: number | null
  repeat?: AlertRepeat
  expiresAt?: number | null
  note?: string
  /** 空串清掉单独选的提示音。 */
  sound?: string
  watch?: AlertWatchDraft
  lot?: LotTag
}

export type AlertAction =
  | ({ type: 'create' } & AlertDraft)
  /** 编辑（照 TradingView：改过的告警重新生效）。 */
  | { type: 'edit'; id: string; patch: Partial<AlertDraft> }
  /** 图上的参数、画线改了，提醒跟着换（不改状态，停着的还停着）；orphan 是图上的已经删了。 */
  /** 图上松手了、新的还没送到：先不判（换好的 follow 会跟着来）。 */
  | { type: 'changing'; id: string }
  | { type: 'follow'; id: string; watch?: AlertWatchDraft; orphan: boolean }
  | { type: 'stop'; id: string }
  | { type: 'resume'; id: string }
  | { type: 'delete'; id: string }
  | { type: 'clearLog' }
  | LotAction

/**
 * 给用户看的文字的消息描述符（#1537）：包不引 Lingui 运行时，文字写成带 i18n 注释（行内块注释，内容是 i18n）的 `{ id, message }`，
 * Lingui 的抽取器照样抽进文案目录，应用里渲染时用 `i18n._(描述符)` 翻。id 以 `alerts.` 开头，必须是字符串字面量；message 是中文源文，占位符写 `{名字}`。
 */
export type Message = {
  readonly id: string
  readonly message: string
  readonly values?: Readonly<Record<string, string | number>>
}

/** 形状同 panels/kit 的 ActionResult（告警包在面板之下，不引用它），文字是消息描述符，由应用翻成当前语言。 */
export type AlertResult = { ok: true; message?: Message; id?: string } | { ok: false; message: Message }

export type AlertOutcome = { book: AlertBook; result: AlertResult }

/** 一个价：成交（逐笔）或行情推送的那一刻。 */
export type Tick = { time: number; price: number }

/** 持仓提醒的哪一条：止盈、止损、到期。 */
export type LotRole = 'target' | 'stop' | 'due'
/**
 * 批次对不上了、提醒自动停的原因：soldOut 卖完了（买入成交还在、批次被 FIFO 扣光）；changed 批次还在但成本或买入日改过，
 * 或账户改成均价记账认不出批次了；exRight 买入后除权除息，按成本算的止盈止损价要重设。台账里没有那笔买入不算其中任何一种。
 */
export type LotEnd = 'soldOut' | 'changed' | 'exRight'

/**
 * 持仓提醒的批次标识（#3067）：哪个账户、哪笔买入成交（台账 FIFO 批次的 id），这一条是止盈、止损还是到期；
 * 成本与买入交易日是建的时候的快照（面板上认批次用，批次卖完以后台账里就没有了）。
 */
export type LotTag = {
  account: string
  trade: string
  role: LotRole
  cost: number
  day: string
  /** 用户设的参数（同一批次的几条都一样），再打开对话框时照原样填回去。 */
  setting: LotSetting
  ended?: LotEnd
  /** 买入当天就能卖（T+0 的基金）；不写是 T+1。 */
  sameDay?: true
  /** 止损在卖不出的时候（买入当天 T+1、跌停）触发过的交易日：下一个交易日重新盯。 */
  retry?: string
}

/** 持仓提醒的参数：止盈 %、止损 %（0 是不设）、到期（持有几个交易日或到期日，null 不设）、提前几个交易日。 */
export type LotSetting = {
  targetPct: number
  stopPct: number
  due: { holdDays: number } | { date: string } | null
  leadDays: number
}

/**
 * 持仓提醒的修改（lots.ts 的 applyLotAction）：setLot 把一个批次的提醒整组换成 drafts（先删旧的再建新的，一条建不成整组不动，
 * 照 TSP backend/app/api/lots.py 批次与派生规则同锁写入）；drafts 为空就是删掉这个批次的提醒。endLots 是批次没了：提醒停下并写明原因。
 */
export type LotAction =
  | { type: 'setLot'; account: string; trade: string; symbol: string; drafts: AlertDraft[] }
  | { type: 'endLots'; lots: { account: string; trade: string; reason: LotEnd }[] }
