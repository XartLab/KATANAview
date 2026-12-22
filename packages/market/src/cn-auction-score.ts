// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from './instruments'
import { boardOf, flagsOf, limitPrices, rulesFor, type Board } from './rules'

// A 股竞价评分与规则徽记（#2762，TSP A02「追高风险标记」、复盘吧 Z92「竞价牛」；规则包 #2370 的第一块）。纯函数：本机服务、模拟源、界面跑同一份。
// 口径写死在 #2762（每个数的依据也在那里），这里只照着算；界面一律标「规则评分 · 未历史校准」，校准挂测量票 #2763。
//
// 参考（只看口径，代码自己写）：
// - TSP shy3130/tick-stock-panel，提交 2fcd397，MIT，2026-12-22 读（2026-12-07 初读 ef7a9c9）：backend/app/custom/auction_scan/__init__.py
//   的 scan_auction_snapshots（高开幅度、竞价量比 = 竞价量 × 240 ÷ 前 5 日均量、1e-12 容差，两版口径相同）；
//   frontend/src/custom/abnormal/Page.tsx:165、328 的高开标记。ef7a9c9 里它叫「追高风险」（_BENCH_CHASE_RISK_PCT，依据是名单
//   开盘买入的均值为负）；2fcd397 改成中性的「高开 ≥5%」（_BENCH_HIGH_OPEN_PCT，依据改成「历史样本里高开 ≥5% 的子集当日开收波动显著放大」，
//   「追高」也进了它的禁用措辞表 ai_provider.py:96）。我们照新的：徽记叫「高开波动」，阈值 5% 当默认，它的统计结论不内置。
// - QuantDinger（OpenByteInc/QuantDinger，Apache-2.0，提交 3a8289f，2026-12-22 读）backend_api_python/app/services/fast_analysis_scoring.py:88–110：
//   加权和里缺数据的项不参与、按在的项的权重和重新归一。
//
// 单位：输入输出的比例一律是小数（分析工具 query 换过的口径，0.05 是 5%），金额是元；涨跌幅档位照规则表（rules.ts）。

/** 一个交易日的连续竞价分钟数（09:30–11:30、13:00–15:00）。出处：TSP auction_scan 的 TRADING_MINUTES_PER_DAY。 */
export const AUCTION_DAY_MINUTES = 240
/** 基准取前几个交易日。出处：TSP auction_scan 的 BASELINE_LOOKBACK_DAYS。 */
export const AUCTION_BASE_DAYS = 5
/** 判竞价涨停的容差：半分钱（涨停价四舍五入到分，上游的价是浮点）。同 service 的 day-bars-calc.ts limitStates。 */
const HALF_TICK = 0.005
/** A 股股票的最小价位（深交所《交易规则（2026年修订）》3.3.11）。 */
const STOCK_TICK = 0.01
/** TSP 防浮点漏判的容差。出处：TSP auction_scan 的 BOUNDARY_EPS。 */
const TSP_EPS = 1e-12

export const AUCTION_FACTORS = ['gap', 'ratio', 'late', 'relay'] as const
export type AuctionFactor = (typeof AUCTION_FACTORS)[number]
/** 四档从强到弱；thin 是覆盖不足、不分档。 */
export const AUCTION_TIERS = ['strong', 'firm', 'watch', 'weak'] as const
export type AuctionTier = (typeof AUCTION_TIERS)[number] | 'thin'

/** 规则条件能比的列（都在打过分的行上，见 AuctionScored）。 */
export const AUCTION_RULE_FIELDS = [
  'changePercent',
  'gapRel',
  'amountRatio',
  'lateShare',
  'prevStreak',
  'score',
] as const
export type AuctionRuleField = (typeof AUCTION_RULE_FIELDS)[number]
export const AUCTION_RULE_OPS = ['>=', '>', '<=', '<'] as const
export type AuctionRuleOp = (typeof AUCTION_RULE_OPS)[number]
export type AuctionCondition = { field: AuctionRuleField; op: AuctionRuleOp; value: number }
/** 规则徽记：highOpen 高开波动、surge 放量高开（竞价异动，#1823）。条件全部满足才亮。 */
export const AUCTION_FLAGS = ['highOpen', 'surge'] as const
export type AuctionFlag = (typeof AUCTION_FLAGS)[number]
export type AuctionFlagRule = { enabled: boolean; conditions: AuctionCondition[] }

export type AuctionRules = {
  /** 四项的权重（非负，和不必是 100）。 */
  weights: Record<AuctionFactor, number>
  /** 高开占涨跌幅到多少记满分。 */
  gapFull: number
  /** 额比到多少记满分（> 1）。 */
  ratioFull: number
  /** 有数的项的权重占比低于它不分档。 */
  minCoverage: number
  /** 四档的下界：强信号 ≥ strong，较强信号 ≥ firm，一般关注 ≥ watch，其余偏弱。 */
  tiers: { strong: number; firm: number; watch: number }
  flags: Record<AuctionFlag, AuctionFlagRule>
}

/**
 * 默认规则（#2762 的口径表）：
 * - 权重各 25：没校准时等权（推导）。
 * - gapFull 0.5：TSP 的 5% 阈值在主板 10% 上是涨跌幅的一半，换成相对涨跌幅各板块才可比（推导）。
 * - ratioFull 10：TSP auction_scan 的 MIN_AUCTION_VOL_RATIO。
 * - minCoverage 0.5：有数的项要过半权重，分数才主要由数据而不是缺失决定（推导）。
 * - 四档 75 / 50 / 25：0–100 四等分，没校准时不偏置（推导）。
 * - 高开波动 changePercent ≥ 0.05：TSP 前端 _BENCH_HIGH_OPEN_PCT（2fcd397；它历史样本统计的阈值，结论不内置）。
 * - 放量高开 changePercent ≥ 0.05 且 amountRatio ≥ 10：TSP auction_scan 的两个默认阈值（它用量，我们用额，理由见 auctionRatio）。
 */
export const DEFAULT_AUCTION_RULES: AuctionRules = {
  weights: { gap: 25, ratio: 25, late: 25, relay: 25 },
  gapFull: 0.5,
  ratioFull: 10,
  minCoverage: 0.5,
  tiers: { strong: 75, firm: 50, watch: 25 },
  flags: {
    highOpen: { enabled: true, conditions: [{ field: 'changePercent', op: '>=', value: 0.05 }] },
    surge: {
      enabled: true,
      conditions: [
        { field: 'changePercent', op: '>=', value: 0.05 },
        { field: 'amountRatio', op: '>=', value: 10 },
      ],
    },
  },
}

/** 规则里每个可调数的范围：界面的输入框与读存档时夹值都用它。 */
export const AUCTION_RULE_LIMITS = {
  weight: { min: 0, max: 100 },
  gapFull: { min: 0.05, max: 1 },
  ratioFull: { min: 1.5, max: 100 },
  minCoverage: { min: 0, max: 1 },
  tier: { min: 0, max: 100 },
} as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const numberIn = (value: unknown, fallback: number, range: { min: number; max: number }) =>
  finite(value) ? clamp(value, range.min, range.max) : fallback

function readCondition(value: unknown): AuctionCondition | null {
  if (!isRecord(value)) return null
  const field = AUCTION_RULE_FIELDS.find((item) => item === value.field)
  const op = AUCTION_RULE_OPS.find((item) => item === value.op)
  return field && op && finite(value.value) ? { field, op, value: value.value } : null
}

function readFlag(value: unknown, fallback: AuctionFlagRule): AuctionFlagRule {
  if (!isRecord(value)) return fallback
  const conditions = Array.isArray(value.conditions)
    ? value.conditions.map(readCondition).filter((item): item is AuctionCondition => item !== null)
    : fallback.conditions
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : fallback.enabled,
    conditions: conditions.length > 0 ? conditions : fallback.conditions,
  }
}

/**
 * 存在面板参数里的规则（JSON 文字或对象）；没写、坏的项用默认值，数夹到 AUCTION_RULE_LIMITS 里（不迁移旧格式）。
 * 四档的下界夹成从高到低（strong ≥ firm ≥ watch）。
 */
export function parseAuctionRules(value: unknown): AuctionRules {
  let raw: unknown = value
  if (typeof value === 'string') {
    try {
      raw = value.trim() === '' ? null : JSON.parse(value)
    } catch {
      raw = null
    }
  }
  if (!isRecord(raw)) return DEFAULT_AUCTION_RULES
  const base = DEFAULT_AUCTION_RULES
  const weights = isRecord(raw.weights) ? raw.weights : {}
  const tiers = isRecord(raw.tiers) ? raw.tiers : {}
  const flags = isRecord(raw.flags) ? raw.flags : {}
  const strong = numberIn(tiers.strong, base.tiers.strong, AUCTION_RULE_LIMITS.tier)
  const firm = Math.min(strong, numberIn(tiers.firm, base.tiers.firm, AUCTION_RULE_LIMITS.tier))
  const watch = Math.min(firm, numberIn(tiers.watch, base.tiers.watch, AUCTION_RULE_LIMITS.tier))
  return {
    weights: Object.fromEntries(
      AUCTION_FACTORS.map((factor) => [
        factor,
        numberIn(weights[factor], base.weights[factor], AUCTION_RULE_LIMITS.weight),
      ]),
    ) as Record<AuctionFactor, number>,
    gapFull: numberIn(raw.gapFull, base.gapFull, AUCTION_RULE_LIMITS.gapFull),
    ratioFull: numberIn(raw.ratioFull, base.ratioFull, AUCTION_RULE_LIMITS.ratioFull),
    minCoverage: numberIn(raw.minCoverage, base.minCoverage, AUCTION_RULE_LIMITS.minCoverage),
    tiers: { strong, firm, watch },
    flags: {
      highOpen: readFlag(flags.highOpen, base.flags.highOpen),
      surge: readFlag(flags.surge, base.flags.surge),
    },
  }
}

/** 两份规则是不是一样（界面判「已改」）。 */
export const sameAuctionRules = (a: AuctionRules, b: AuctionRules): boolean => JSON.stringify(a) === JSON.stringify(b)

/** cn.auction 的一行（分析工具 query 之后的口径：changePercent 是小数）。 */
export type AuctionInput = {
  symbol: string
  name?: string | null
  board?: string | null
  price: number | null
  changePercent: number | null
  amount: number | null
  volume?: number | null
  lateAmount: number | null
}

/** cn.auctionBase 的一行：D 之前就定了的基准（D−1 收盘后就有）。 */
export type AuctionBase = {
  prevClose: number | null
  prevAmount?: number | null
  avgAmount5: number | null
  prevStreak: number | null
  /** 上市日（存档里第一次有行情的交易日）；存档开头之前就在的老股是 null。规则表按它判新股上市初期不设涨跌幅。 */
  listedOn?: string | null
}

/** 一项缺数的原因。 */
export type AuctionMissing = 'noLimit' | 'noChange' | 'noBase' | 'shortHistory' | 'noLate' | 'noStreak'

export type AuctionPart = {
  factor: AuctionFactor
  /** 原始量：gap 是高开占涨跌幅，ratio 是额比，late 是 09:20 后占比，relay 是昨日连板数；缺是 null。 */
  raw: number | null
  /** 归一到 0–1；缺是 null。 */
  norm: number | null
  weight: number
  /** 对总分的贡献（分）：100 × norm × weight ÷ 有数的项的权重和；各项相加就是总分（取整前）。缺是 null。 */
  points: number | null
  missing: AuctionMissing | null
}

export type AuctionScored = {
  symbol: string
  name: string
  board: Board | null
  /** 简称带 ST / *ST。 */
  st: boolean
  price: number
  /** 竞价涨幅（小数）。 */
  changePercent: number | null
  amount: number
  lateAmount: number | null
  /** 这只票当天的涨跌幅（小数，0.1 是 10%）；不设涨跌幅是 null。 */
  limitPercent: number | null
  /** 高开占涨跌幅：changePercent ÷ limitPercent。 */
  gapRel: number | null
  /** 额比：竞价金额 × 240 ÷ 前 5 日日均成交额。 */
  amountRatio: number | null
  /** 09:20 后新增金额 ÷ 竞价金额。 */
  lateShare: number | null
  prevStreak: number | null
  /** 竞价价到了涨停价（半分钱容差）。 */
  limitUp: boolean
  parts: AuctionPart[]
  /** 0–100，两位小数；一项都没有数是 null。 */
  score: number | null
  /** 有数的项的权重 ÷ 全部权重。 */
  coverage: number
  tier: AuctionTier
  flags: Record<AuctionFlag, boolean>
}

/** 没进评分的票：没有竞价价或竞价金额 ≤ 0（停牌、没撮合）。 */
export type AuctionIdle = { symbol: string; name: string }

/** 额比 / 量比：竞价的量（或额）× 240 ÷ 前 5 日日均量（或额）。TSP 用量；我们用额：日线存档的量没复权，送转除权后前 5 日的量偏小、量比虚高，额不受影响。 */
export const auctionRatio = (auction: number, average: number): number => (auction * AUCTION_DAY_MINUTES) / average

/** 两位小数，逢 .5 进（Math.round）；金样例的 Python 参考实现用同一个写法（floor(x × 100 + 0.5) ÷ 100）。 */
const round2 = (value: number) => Math.round(value * 100) / 100

/** 交易所当地 D 日 09:25（北京时间）的毫秒时间戳：规则表按这一刻取涨跌幅档位。 */
export const auctionTime = (date: string): number => Date.parse(`${date}T01:25:00Z`)

/** 由品种编号（600519.XSHG）、简称与板块搭一个规则表要的品种；认不出交易所是 null。 */
/**
 * 简称带新股前缀：上市首日 N、注册制下上市后第 2 至第 5 个交易日 C（沪深交易所的新股简称规则，条号待核对）。这几天不设涨跌幅（rules-cn.ts 的
 * noLimitListingDays），简称是当天行情里交易所给的，比存档推的上市日更直接，所以两样都认。后面要跟着汉字，免得把拉丁字母开头的简称认错。
 */
const NEW_LISTING = /^[NC]\p{Script=Han}/u

function instrumentOf(
  symbol: string,
  name: string,
  board: string | null | undefined,
  listedOn: string | null | undefined,
): Instrument | null {
  const [code, venue] = symbol.split('.')
  if (!code || (venue !== 'XSHG' && venue !== 'XSHE' && venue !== 'BJSE')) return null
  const known = board === 'main' || board === 'chinext' || board === 'star' || board === 'bse' ? board : null
  const resolved = known ?? boardOf(venue, code)
  const flags = flagsOf(name)
  return {
    ref: symbol,
    code,
    symbol: code,
    venue,
    category: 'stocks',
    product: 'spot',
    base: code,
    quote: 'CNY',
    precision: 2,
    tickSize: STOCK_TICK,
    name,
    kind: 'stock',
    ...(resolved ? { board: resolved } : {}),
    ...(flags.length > 0 ? { flags } : {}),
    ...(listedOn ? { listedOn } : {}),
    ...(NEW_LISTING.test(name.trim()) ? { rules: { priceLimitPercent: null } } : {}),
  }
}

/** 条件的文字形式：分析工具 transform 的 filter 能直接用的 Vega 表达式（`datum.changePercent >= 0.05`）。 */
function conditionText(condition: AuctionCondition): string {
  const value = String(condition.value)
  const compare = `datum.${condition.field} ${condition.op} ${value}`
  // Vega 里 null 比大小按 0 算：「<」「<=」或门槛不是正数时，缺数的行会被判成满足，所以先要求有数（纯函数里缺数一律判不满足）。
  const guard = condition.op === '<' || condition.op === '<=' || condition.value <= 0
  return guard ? `isValid(datum.${condition.field}) && ${compare}` : compare
}

/** 规则的文字形式（几个条件用 && 连起来），界面悬停写的就是它，也能原样贴进 transform 的 filter。 */
export const ruleExpression = (rule: AuctionFlagRule): string => rule.conditions.map(conditionText).join(' && ')

/** 一行满不满足这条规则：缺数的条件判不满足，跟 ruleExpression 在 Vega 里判的一样（单测经真的 Vega 数据流核对）。 */
export function ruleHolds(rule: AuctionFlagRule, row: Pick<AuctionScored, AuctionRuleField>): boolean {
  if (!rule.enabled || rule.conditions.length === 0) return false
  return rule.conditions.every(({ field, op, value }) => {
    const left = row[field]
    if (!finite(left)) return false
    switch (op) {
      case '>=':
        return left >= value
      case '>':
        return left > value
      case '<=':
        return left <= value
      case '<':
        return left < value
    }
  })
}

/** 分数落在哪一档；覆盖不足是 thin。 */
export function tierOf(score: number | null, coverage: number, rules: AuctionRules): AuctionTier {
  if (score === null || coverage < rules.minCoverage) return 'thin'
  if (score >= rules.tiers.strong) return 'strong'
  if (score >= rules.tiers.firm) return 'firm'
  if (score >= rules.tiers.watch) return 'watch'
  return 'weak'
}

/** 竞价涨幅是上游写到小数点后两位的百分数：反推的昨收算回去的涨幅跟它差在半个末位以内才算对得上。 */
const CHANGE_HALF_STEP = 0.00005 + 1e-9

/**
 * 竞价价到没到涨停价。涨停价要按当天交易所的前收盘算（除权除息日是除权参考价，深 5.2.3；rules.ts limitPrices 的契约），不能拿基准里
 * D−1 的实际收盘：除权那天两者不一样（昨收 10、参考价 5，竞价 5.50 就是涨停）。竞价涨幅是上游按当天的前收盘算的，所以由竞价价与涨幅反推前收盘：
 * 取到分后左右各试两个价位，留下算回去的涨幅跟上游对得上的，任何一个对上的前收盘下竞价价到了涨停价就算涨停（照 #2668 的反推法）。
 * 只有涨幅缺的时候才退回基准里的 D−1 收盘。percent 是百分数；不设涨跌幅（null）没有涨停。
 */
function reachesLimitUp(
  price: number,
  change: number | null,
  fallbackPrev: number | null,
  percent: number | null,
): boolean {
  if (percent === null) return false
  const hits = (prev: number) => {
    const limits = limitPrices({ priceLimitPercent: percent }, prev, STOCK_TICK)
    return limits !== null && price >= limits.up - HALF_TICK
  }
  if (change !== null && change > -1) {
    const ticks = Math.round(price / (1 + change) / STOCK_TICK)
    for (let step = -2; step <= 2; step++) {
      const prev = Math.round((ticks + step) * STOCK_TICK * 100) / 100
      if (prev > 0 && Math.abs(price / prev - 1 - change) <= CHANGE_HALF_STEP && hits(prev)) return true
    }
    return false
  }
  return fallbackPrev !== null && fallbackPrev > 0 && hits(fallbackPrev)
}

/** 一只票四项的原始量、归一值与缺数原因（权重之前）。 */
function rawParts(
  row: AuctionInput,
  base: AuctionBase | undefined,
  limitPercent: number | null,
  rules: AuctionRules,
): { factor: AuctionFactor; raw: number | null; norm: number | null; missing: AuctionMissing | null }[] {
  const change = finite(row.changePercent) ? row.changePercent : null
  const amount = row.amount as number
  const gapRel = change === null || limitPercent === null ? null : change / limitPercent
  const average = base && finite(base.avgAmount5) && base.avgAmount5 > 0 ? base.avgAmount5 : null
  const ratio = average === null ? null : auctionRatio(amount, average)
  const late = finite(row.lateAmount) ? clamp(row.lateAmount / amount, 0, 1) : null
  const streak = base && finite(base.prevStreak) && base.prevStreak >= 0 ? Math.floor(base.prevStreak) : null
  return [
    {
      factor: 'gap',
      raw: gapRel,
      norm: gapRel === null ? null : clamp(gapRel / rules.gapFull, 0, 1),
      missing: change === null ? 'noChange' : limitPercent === null ? 'noLimit' : null,
    },
    {
      factor: 'ratio',
      raw: ratio,
      norm: ratio === null ? null : ratio <= 1 ? 0 : Math.min(1, Math.log10(ratio) / Math.log10(rules.ratioFull)),
      missing: ratio !== null ? null : base ? 'shortHistory' : 'noBase',
    },
    { factor: 'late', raw: late, norm: late, missing: late === null ? 'noLate' : null },
    {
      factor: 'relay',
      raw: streak,
      norm: streak === null ? null : streak / (streak + 1),
      missing: streak !== null ? null : base ? 'noStreak' : 'noBase',
    },
  ]
}

/** 给一只有竞价成交的票打分。date 是交易日（规则表按这天取涨跌幅档位）。 */
export function scoreAuctionRow(
  row: AuctionInput,
  base: AuctionBase | undefined,
  rules: AuctionRules,
  date: string,
): AuctionScored {
  const name = row.name ?? row.symbol
  const instrument = instrumentOf(row.symbol, name, row.board, base?.listedOn)
  const percent = instrument ? (rulesFor(instrument, auctionTime(date))?.priceLimitPercent ?? null) : null
  const limitPercent = percent === null ? null : percent / 100
  const raw = rawParts(row, base, limitPercent, rules)
  const total = AUCTION_FACTORS.reduce((sum, factor) => sum + rules.weights[factor], 0)
  const present = raw.reduce((sum, part) => (part.norm === null ? sum : sum + rules.weights[part.factor]), 0)
  const parts: AuctionPart[] = raw.map((part) => {
    const weight = rules.weights[part.factor]
    return {
      ...part,
      weight,
      points: part.norm === null || present <= 0 ? null : (100 * part.norm * weight) / present,
    }
  })
  const score = present > 0 ? round2(parts.reduce((sum, part) => sum + (part.points ?? 0), 0)) : null
  const coverage = total > 0 ? present / total : 0
  const change = finite(row.changePercent) ? row.changePercent : null
  const scored: Omit<AuctionScored, 'flags'> = {
    symbol: row.symbol,
    name,
    board: instrument?.board ?? null,
    st: (instrument?.flags?.length ?? 0) > 0,
    price: row.price as number,
    changePercent: change,
    amount: row.amount as number,
    lateAmount: finite(row.lateAmount) ? row.lateAmount : null,
    limitPercent,
    gapRel: raw[0].raw,
    amountRatio: raw[1].raw,
    lateShare: raw[2].raw,
    prevStreak: raw[3].raw,
    limitUp: reachesLimitUp(row.price as number, change, base?.prevClose ?? null, percent),
    parts,
    score,
    coverage,
    tier: tierOf(score, coverage, rules),
  }
  return {
    ...scored,
    flags: { highOpen: ruleHolds(rules.flags.highOpen, scored), surge: ruleHolds(rules.flags.surge, scored) },
  }
}

/**
 * 整张竞价榜打分：rows 是 cn.auction 的行，bases 按品种编号给 cn.auctionBase 的行。
 * 没有竞价价或竞价金额 ≤ 0 的不打分，放进 idle（界面写「另有 N 只无竞价成交」，不悄悄丢）。scored 按分从高到低，同分按编号。
 */
export function scoreAuction(
  rows: readonly AuctionInput[],
  bases: ReadonlyMap<string, AuctionBase>,
  rules: AuctionRules,
  date: string,
): { scored: AuctionScored[]; idle: AuctionIdle[] } {
  const scored: AuctionScored[] = []
  const idle: AuctionIdle[] = []
  for (const row of rows) {
    if (!finite(row.price) || row.price <= 0 || !finite(row.amount) || row.amount <= 0) {
      idle.push({ symbol: row.symbol, name: row.name ?? row.symbol })
      continue
    }
    scored.push(scoreAuctionRow(row, bases.get(row.symbol), rules, date))
  }
  scored.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.symbol.localeCompare(b.symbol))
  return { scored, idle }
}

/**
 * 竞价基准（cn.auctionBase 的一行）：days 是 D−5…D−1 从早到晚的收盘与成交额（没数写 null），streak 是 D−1 收盘时的连续涨停数
 * （调用方按规则表的涨停价判，判不了是 null）。五天都有成交额才有日均（新股、停过牌、存档缺日是 null）；D−1 没数则前收盘与昨日成交额是 null。
 * listedOn 是上市日（存档开头之后才出现的票，取第一天有行情的交易日；老股是 null），评分按它判新股上市初期不设涨跌幅。
 */
export function auctionBaseOf(
  days: readonly { close: number | null; amount: number | null }[],
  streak: number | null,
  listedOn: string | null = null,
): AuctionBase & { prevAmount: number | null; listedOn: string | null } {
  const last = days.at(-1)
  const amounts = days.slice(-AUCTION_BASE_DAYS).map((day) => day.amount)
  const full = amounts.length === AUCTION_BASE_DAYS && amounts.every((value) => finite(value) && value > 0)
  return {
    prevClose: last && finite(last.close) && last.close > 0 ? last.close : null,
    prevAmount: last && finite(last.amount) && last.amount > 0 ? last.amount : null,
    avgAmount5: full ? (amounts as number[]).reduce((sum, value) => sum + value, 0) / AUCTION_BASE_DAYS : null,
    prevStreak: streak,
    listedOn,
  }
}

/** TSP 竞价扫描的一行快照（auction_scan 的 scan_auction_snapshots 读的四个字段）。 */
export type TspAuctionSnapshot = { prevClose: unknown; open: unknown; lastPrice: unknown; volume: unknown }
export type TspAuctionScan =
  | { kind: 'hit' | 'miss'; openGap: number; volRatio: number }
  | { kind: 'invalid' | 'baseline' }

/**
 * TSP 竞价扫描的对照实现（auction_scan/__init__.py 的 scan_auction_snapshots，逐条照它的口径）：竞价价取开盘价（> 0）否则最新价；
 * 昨收、竞价价、竞价量缺或 ≤ 0 是 invalid（停牌、无竞价）；5 日均量缺或 ≤ 0 是 baseline；高开幅度与量比都加 1e-12 后 ≥ 阈值才命中。
 * 金样例由 Python 参考实现（scripts/vectors/cn_auction_score.py）跑出、逐位对上，那份参考实现再拿 TSP 自己的函数逐条核对过（--tsp）。
 * 界面的「放量高开」是它换成额之后的同一条规则。
 */
export function tspAuctionScan(
  snapshot: TspAuctionSnapshot,
  volMa5: unknown,
  thresholds: { minOpenGap: number; minVolRatio: number } = { minOpenGap: 0.05, minVolRatio: 10 },
): TspAuctionScan {
  const value = (input: unknown) => {
    // 照 TSP 的 _to_finite_float：数字与数字字符串（去掉首尾空白）认，布尔、空串、NaN、无穷当缺。
    // 没照搬的边角：Python 的 float 还认下划线分隔（"1_000"）与全角数字，上游不会给，这里当缺。
    const parsed =
      typeof input === 'number' ? input : typeof input === 'string' && input.trim() !== '' ? Number(input) : NaN
    return Number.isFinite(parsed) ? parsed : null
  }
  const prevClose = value(snapshot.prevClose)
  const open = value(snapshot.open)
  const price = open !== null && open > 0 ? open : value(snapshot.lastPrice)
  const volume = value(snapshot.volume)
  if (prevClose === null || prevClose <= 0 || price === null || price <= 0 || volume === null || volume <= 0)
    return { kind: 'invalid' }
  const ma5 = value(volMa5)
  if (ma5 === null || ma5 <= 0) return { kind: 'baseline' }
  const openGap = (price - prevClose) / prevClose
  const volRatio = auctionRatio(volume, ma5)
  const hit = openGap + TSP_EPS >= thresholds.minOpenGap && volRatio + TSP_EPS >= thresholds.minVolRatio
  return { kind: hit ? 'hit' : 'miss', openGap, volRatio }
}
