// SPDX-License-Identifier: AGPL-3.0-only
import type {
  AlertCondition,
  AlertRepeat,
  AlertRule,
  AlertStatus,
  AlertWatchDraft,
  LotEnd,
  LotRole,
  TriggerWatch,
  WatchFault,
  WatchTiming,
} from '@katanaview/alerts'
import { conditionKind, isPercent, type ConditionKind } from '@katanaview/alerts'
import { msg, plural, t } from '@lingui/core/macro'
import { frameTag } from '@katanaview/market/frames'
import { pricePrecision, type PricedInstrument } from '@katanaview/market/rules'
import { textOf, type Text } from '../../../i18n/text'
import { formatHourMinute, formatMonthDayMinute, sameDay } from '../../../time/format'

// 价格告警（#40）界面上的中文名：条件、频率、窗口、状态，与条件的写法（describeRule）。
// 告警本身（格式、编解码、增删改、判定）在 @katanaview/alerts（决策记录 0041）；这几张表的顺序与包里的 id 列表一致。

const MINUTE = 60_000

/**
 * 点位提醒里的价格（条件价、现价、触发价）显示几位小数：跟全应用同一个来源 pricePrecision（ETF 3 位、股票 2 位）；
 * 品种目录里没有这只时是 null（formatPrice 按数值自己定）。告警面板与新建告警的对话框都从这里取。
 */
export const alertPrecision = (instrument: PricedInstrument | null | undefined, at?: number): number | null =>
  instrument ? pricePrecision(instrument, at) : null

export const CONDITIONS: readonly (readonly [AlertCondition, Text])[] = [
  ['cross', msg`穿越`],
  ['above', msg`上穿`],
  ['below', msg`下穿`],
  ['greater', msg`高于`],
  ['less', msg`低于`],
  ['enter', msg`进入通道`],
  ['exit', msg`离开通道`],
  ['inside', msg`在通道内`],
  ['outside', msg`在通道外`],
  ['up', msg`上涨`],
  ['down', msg`下跌`],
  ['upPct', msg`上涨 %`],
  ['downPct', msg`下跌 %`],
  ['signal', msg`出现`],
  ['atLeast', msg`不低于`],
  ['atMost', msg`不高于`],
  ['date', msg`到期提醒`],
]
/** 只看价格的提醒能选的条件：「出现」要有指标标记或策略信号才有得看；日期类只由持仓提醒（#3067）按交易日历生成，不在这里手填。 */
export const PRICE_CONDITIONS = CONDITIONS.filter(([id]) => id !== 'signal' && conditionKind(id) !== 'date')

/** 图上指标、画线的条件：比的不一定是价格通道，进出类换个说法（进入矩形、离开 30–70）。 */
const WATCH_CONDITIONS: Partial<Record<AlertCondition, Text>> = {
  enter: msg`进入`,
  exit: msg`离开`,
  inside: msg`在里面`,
  outside: msg`在外面`,
}
/** 含等于的两个（持仓提醒的止盈止损用）只比价格，看线的提醒不给选。 */
export const watchConditions = (kind: ConditionKind): readonly (readonly [AlertCondition, Text])[] =>
  CONDITIONS.filter(([id]) => conditionKind(id) === kind && id !== 'atLeast' && id !== 'atMost').map(([id, name]) => [
    id,
    WATCH_CONDITIONS[id] ?? name,
  ])

export const TIMINGS: readonly (readonly [WatchTiming, Text])[] = [
  ['close', msg`收盘后`],
  ['live', msg`盘中实时`],
]

export const REPEATS: readonly (readonly [AlertRepeat, Text])[] = [
  ['once', msg`仅一次`],
  ['every', msg`每次`],
  ['minute', msg`每分钟`],
]
/** 移动类的窗口：1 分钟到 1 天。 */
export const WINDOWS: readonly (readonly [number, Text])[] = [
  [MINUTE, msg`1 分钟`],
  [5 * MINUTE, msg`5 分钟`],
  [15 * MINUTE, msg`15 分钟`],
  [60 * MINUTE, msg`1 小时`],
  [240 * MINUTE, msg`4 小时`],
  [1440 * MINUTE, msg`1 天`],
]
export const STATUSES: readonly (readonly [AlertStatus, Text])[] = [
  ['active', msg`生效`],
  ['triggered', msg`已触发`],
  ['stopped', msg`已停止`],
  ['expired', msg`已过期`],
]

/** 持仓提醒（#3067）的三条：止盈、止损、到期。 */
export const LOT_ROLES: Record<LotRole, Text> = {
  target: msg({ message: '止盈', context: '持仓提醒' }),
  stop: msg({ message: '止损', context: '持仓提醒' }),
  due: msg({ message: '到期', context: '持仓提醒' }),
}
/** 批次没了、提醒自动停的原因。 */
export const LOT_ENDS: Record<LotEnd, Text> = {
  soldOut: msg`批次已卖完`,
  changed: msg`批次的成本、买入日或记账方式改过，请重新设`,
  exRight: msg`除权除息了，提醒价是除权前算的，请重新设`,
}

export const conditionName = (condition: AlertCondition) => textOf(CONDITIONS.find(([id]) => id === condition)![1])
export const statusName = (status: AlertStatus) => textOf(STATUSES.find(([id]) => id === status)![1])
export const windowName = (window: number) => {
  const found = WINDOWS.find(([ms]) => ms === window)
  return found ? textOf(found[1]) : t`${plural(window / MINUTE, { one: '# 分钟', other: '# 分钟' })}`
}

/** 指标的数：值小的多留几位（MACD 常在 0.01 上下），不带多余的零。 */
export const watchNumber = (value: number): string =>
  value.toLocaleString('en-US', { maximumFractionDigits: Math.abs(value) >= 1 ? 4 : 8 })

/** 按哪个周期、什么时候判断：「5m 收盘后」。 */
export const basisText = (watch: Pick<TriggerWatch, 'interval' | 'timing'>): string =>
  `${frameTag(watch.interval)} ${textOf(TIMINGS.find(([id]) => id === watch.timing)![1])}`

/** 看图上指标、画线的条件：「RSI 14 上穿 70」。 */
function describeWatch(
  rule: AlertRule,
  watch: Pick<AlertWatchDraft | TriggerWatch, 'label' | 'against' | 'interval' | 'timing'>,
) {
  const kind = conditionKind(rule.condition)
  const name = textOf(WATCH_CONDITIONS[rule.condition] ?? CONDITIONS.find(([id]) => id === rule.condition)![1])
  const bound =
    kind === 'signal'
      ? ''
      : ` ${watch.against ?? (kind === 'channel' ? `${watchNumber(rule.price)}–${watchNumber(rule.upper!)}` : watchNumber(rule.price))}`
  return `${watch.label} ${name}${bound}`
}

/** 编译器的报错会把整行源码抄出来：只要第一行、前面一截。 */
const FAULT_DETAIL_MAX = 120
const brief = (detail: string) => {
  const line = detail.split('\n')[0]!.trim()
  return line.length > FAULT_DETAIL_MAX ? `${line.slice(0, FAULT_DETAIL_MAX)}…` : line
}

/** 为什么没在看这条提醒（本机服务的 WatchFault），面板上写在「没在监控」后面。 */
/** 今天的只写时:分，别的日子带上月日。 */
const clockText = (at: number) => (sameDay(at, Date.now()) ? formatHourMinute(at) : formatMonthDayMinute(at))

export function faultText({ code, detail, since }: WatchFault, timing: WatchTiming): string {
  const live = timing === 'live'
  switch (code) {
    case 'source':
      return t`这个品种没有连上的数据源`
    case 'loading':
      return t`正在取 K 线`
    case 'offline':
      return live ? t`行情断了，接上后从头看起，断开那段不补` : t`行情断了，接上后把断开那段补判一遍`
    case 'stale':
      return t`该来的行情没来，一直在重试`
    case 'polling':
      return t`推送断了，靠定时取数，可能晚一会儿`
    case 'gap':
      return live ? t`中间缺了 K 线，补齐后再开始看` : t`中间缺了 K 线，补齐后从缺的地方接着判`
    case 'behind':
      return t`盘中来得太快没跟上，从现在重新看`
    case 'changing':
      return t`图上刚改过，换好前先不判`
    case 'settling':
      return t`已经到期，等后面几根收了把最后一根判完就停`
    case 'anchor':
      return t`画线的起点太早，取不到那时的 K 线`
    case 'history':
      return t`K 线取不到，稍后再试`
    case 'script':
      return detail ? t`脚本跑不起来：${brief(detail)}` : t`脚本跑不起来`
    case 'study':
      return t`这个指标本机服务算不出`
    case 'novalue':
      return t`K 线还不够长，这条线算不出值，够了再接着判`
    case 'ended':
      return t`画的线已经走到头，向右延长后接着看`
    case 'noprice':
      return t`还没收到这个品种的行情价`
    case 'stalled': {
      const clock = clockText(since ?? 0)
      return t`行情停在 ${clock}，现在没在盯`
    }
    case 'lasttrade': {
      const clock = clockText(since ?? 0)
      return t`最后成交 ${clock}`
    }
    case 'noexright':
      return t`今天除权除息没查成`
  }
}

/** 「上穿 96,500」「进入通道 95,000–96,000」「上涨 2% / 1 小时」：价格怎么写由调用方给（知不知道品种精度）。 */
export function describeRule(
  rule: AlertRule & { watch?: AlertWatchDraft | TriggerWatch },
  format: (value: number) => string,
): string {
  if (rule.watch) return describeWatch(rule, rule.watch)
  const name = conditionName(rule.condition)
  switch (conditionKind(rule.condition)) {
    case 'channel':
      return `${name} ${format(rule.price)}–${format(rule.upper!)}`
    case 'move': {
      const amount = isPercent(rule.condition) ? `${rule.price}%` : format(rule.price)
      return `${name.replace(' %', '')} ${amount} / ${windowName(rule.window!)}`
    }
    case 'level':
      return `${name} ${format(rule.price)}`
    case 'signal':
      return name
    case 'date':
      // 日期类只由 A 股的持仓提醒生成（#3067），提醒时刻按交易所时间写（北京时间，「10-14 09:15」），不按应用的显示时区：
      // 用户认的是「到期前一个交易日开盘前」，换成 UTC 的 01:15 看不懂。界面上在旁边注明「北京时间」。
      return `${name} ${formatMonthDayMinute(rule.price, 'Asia/Shanghai')}`
  }
}
