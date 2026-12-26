// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { Message } from './message.ts'

// 打板（#2453）的规则、草稿与推给界面的状态。op 在 trading.ts 的 TRADING_OPS（limitup.*，只给界面角色）；
// 设计见 docs/architecture/trading/limit-up-orders.md。金额、价格、数量是十进制字符串，时间是 UTC 毫秒。

const id = z.string().min(1).max(64)
const money = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/)
const clock = z.string().regex(/^(0\d|1\d|2[0-3]):[0-5]\d$/)
const count = z.number().int().min(0).max(100)
const percent = z.number().min(0).max(100)

export const limitUpRuleSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(40),
    enabled: z.boolean(),
    /** queue 排板：票已经封着，按涨停价排队。sweep 扫板：票还没封，按最新价加一点出价，最高到涨停价。 */
    mode: z.enum(['queue', 'sweep']),
    /** 今天封住算第几板；还没封的票是昨天的板数加一。 */
    streakMin: count.nullable(),
    streakMax: count.nullable(),
    /** 封单占流通市值的百分比，只有排板能用。 */
    sealRatioMin: percent.nullable(),
    /** 首封时刻（北京时间 HH:MM，含两头），只有排板能用。 */
    sealedFrom: clock.nullable(),
    sealedTo: clock.nullable(),
    /** 炸板次数，只有排板能用。 */
    breaksMax: count.nullable(),
    /** 离涨停价还差百分之几，只有扫板能用。 */
    gapMax: percent.nullable(),
    /** 涨停原因里带其中任何一个就算；空的是不限。 */
    themes: z.array(z.string().trim().min(1).max(40)).max(20),
    excludeSt: z.boolean(),
    /** 剔除涨跌幅 20% 与 30% 的（创业板、科创板、北交所）。 */
    excludeWide: z.boolean(),
    /** 单票金额（元，含费用），取整到手。 */
    ticketCash: money.refine((value) => Number(value) > 0),
    /** 扫板的加价（%）：按最新价加这么多出价。 */
    addPercent: z.number().min(0).max(20).nullable(),
    /** 一天最多给这条规则写几张草稿。 */
    maxDrafts: z.number().int().min(1).max(50),
  })
  .strict()
  .refine((rule) => (rule.mode === 'sweep') === (rule.addPercent !== null))
  .refine((rule) =>
    rule.mode === 'queue'
      ? rule.gapMax === null
      : rule.sealRatioMin === null && rule.sealedFrom === null && rule.sealedTo === null && rule.breaksMax === null,
  )
export type LimitUpRule = z.infer<typeof limitUpRuleSchema>
export type LimitUpMode = LimitUpRule['mode']

export const limitUpSettingsSchema = z
  .object({
    /** 下到哪个本机 A 股模拟账户；没选是 null，不写草稿。 */
    account: z.string().min(1).max(128).nullable(),
    /** 一天最多下多少钱（元）；没设是 null，不写草稿。 */
    dayCash: money.refine((value) => Number(value) > 0).nullable(),
  })
  .strict()
export type LimitUpSettings = z.infer<typeof limitUpSettingsSchema>

/** 入选的一条理由：哪个条件、这只票的实际值、规则的门槛。文字由界面写。 */
export type LimitUpReason =
  | { kind: 'streak'; value: number; min: number | null; max: number | null }
  | { kind: 'sealRatio'; value: number; min: number }
  | { kind: 'firstSealed'; value: number; from: string | null; to: string | null }
  | { kind: 'breaks'; value: number; max: number }
  | { kind: 'gap'; value: number; max: number }
  | { kind: 'theme'; value: string }
  /** 没设任何条件：这只票因为封着（或离涨停近）就入选。 */
  | { kind: 'scope'; value: LimitUpMode }

/** 写单那一刻的行情与据此算出的单。 */
export type LimitUpQuote = {
  last: string
  limitUp: string
  limitDown: string
  /** 最新价就是涨停价：封着。 */
  sealed: boolean
  /** 数据源盖在这份行情上的时刻，不是收到的时刻。 */
  at: number
}
export type LimitUpTicket = {
  price: string
  qty: string
  /** 占用资金：价 × 量 + 费用。 */
  cash: string
  fees: string
  lotMin: number
  lotStep: number
  settlement: 'T+0' | 'T+1'
}

/** 没有写成草稿的原因。 */
export type LimitUpSkip =
  /** 不在连续竞价时段：只列票不写单。 */
  | 'closed'
  /** 规则关着（试一遍）。 */
  | 'disabled'
  /** 没选账户，或没设当天总额。 */
  | 'setup'
  /** 没取到行情。 */
  | 'quote'
  /** 行情不是当天的，或过旧。 */
  | 'stale'
  /** 行情没带数据源时刻，不知道旧不旧。 */
  | 'untimed'
  | 'halted'
  /** 数据源没给涨停价：不设涨跌幅，或这一位是空的。 */
  | 'noLimit'
  /** 数据源的涨停价跟规则表算的对不上，或规则表算不出。 */
  | 'limitOff'
  /** 排板的票此刻没封着，或扫板的票此刻已经封上。 */
  | 'moved'
  /** 单票金额不够一手。 */
  | 'lot'
  /** 这只票今天已经写过。 */
  | 'exists'
  /** 今天这条规则写满了。 */
  | 'full'

export type LimitUpCandidate = {
  symbol: string
  name: string
  reasons: LimitUpReason[]
  skip: LimitUpSkip | null
}

export type LimitUpScan = {
  rule: string
  /** 选这一遍的时刻与表的数据时刻。 */
  at: number
  asOf: number
  candidates: LimitUpCandidate[]
  /** 规则用到的数没取到、因此没判的只数。 */
  missing: number
  /** 表取不到的原因；有它时 candidates 是空的。 */
  error: Message | null
}

/** 核对时发现变了什么。 */
export type LimitUpChange = 'sealed' | 'limit' | 'price' | 'qty' | 'cash' | 'unpicked' | 'repicked' | 'restarted'

/** draft 等人确认（网关拒过的也停在这里，原因在 message）；placing 已经交给网关、还没有结果。 */
export type LimitUpDraftState = 'draft' | 'placing' | 'placed' | 'expired' | 'discarded'

export type LimitUpDraft = {
  id: string
  rule: string
  ruleName: string
  mode: LimitUpMode
  account: string
  symbol: string
  name: string
  /** 交易日（YYYY-MM-DD）。 */
  day: string
  reasons: LimitUpReason[]
  /** 选它的那张表的数据时刻。 */
  asOf: number
  createdAt: number
  validUntil: number
  state: LimitUpDraftState
  /** 每次核对出变化加一；确认时带着，对不上就要重新看。 */
  version: number
  /** 写它（或上次核对它）的服务进程；跟现在的对不上就是重启过。 */
  epoch: string
  quote: LimitUpQuote
  ticket: LimitUpTicket
  /** 现在还符不符合规则。 */
  picked: boolean
  /** 上一次核对变了什么。 */
  changes: LimitUpChange[]
  /** 确认的时刻、台账里的委托号；没下是 null。 */
  confirmedAt: number | null
  order: string | null
  /** 网关拒它的原因。 */
  message: Message | null
  /** 之后第一个有成交的交易日的开盘与收盘；还没到是 null。 */
  next: { day: string; open: string | null; close: string | null } | null
}

/** 一张草稿对应的委托现在怎样（从台账读）。 */
export type LimitUpFill = {
  order: string
  state: string
  filled: string
  avgPrice: string | null
  /** 还挂着但不能当在排队：unverified 发出去没收到场所回话，重启后没接回撮合；overdue 过了收盘没撤成，还在重试；feed 撮合行情断了，恢复后再撮合。 */
  trouble: 'unverified' | 'overdue' | 'feed' | null
}

export type LimitUpState = {
  epoch: string
  /** 现在是哪个交易日、收不收新草稿。 */
  day: string
  open: boolean
  settings: LimitUpSettings
  rules: LimitUpRule[]
  scans: LimitUpScan[]
  drafts: LimitUpDraft[]
  fills: LimitUpFill[]
  /** 今天已经下过的占用资金合计。 */
  usedToday: string
  /** 存下的规则或草稿读不出来：不选票、不下单，也不覆盖原来的内容。 */
  error: Message | null
}

/** pass 是这一次核对的一次性号：确认要带着它，只管这里核对成的那几张、那个版本、这条连接，用一次就废。 */
export type LimitUpReviewResult = {
  ok: true
  pass: string
  drafts: LimitUpDraft[]
  failed: { draft: string; message: Message }[]
}

/** 确认的逐张结果：placed 下了；changed 变了，没下，要重新看；refused 没下，原因在 message。 */
export type LimitUpConfirmItem = {
  draft: string
  result: 'placed' | 'changed' | 'refused'
  message?: Message
}
export type LimitUpConfirmResult = { ok: true; items: LimitUpConfirmItem[] }
