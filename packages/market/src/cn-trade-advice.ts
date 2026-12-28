// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 词表是要在 Agent 原文里匹配的中文词（数据，不是界面文案）；reason 给 Agent 与日志看，界面按 category、basis、cue 自己翻译 */
//
// 像买卖指令的措辞（#2793，TSP H08）：Agent 的回答、无人值守任务的报告、早报草稿逐句查，命中的就地标出、写理由，不改写、不隐藏。
// TSP（shy3130/tick-stock-panel，ef7a9c9 读）只在提示词里列禁用措辞：backend/app/services/stock_analyzer.py 第 116–189 行的
// 「核心红线」（买入 / 卖出 / 加仓 / 减仓 / 观望 / 轻仓 / 重仓 / 止损 / 止盈 / 建议买入区间 / 操作建议）与
// backend/app/custom/assistant/prompt.py 第 17 行「不提供买卖指令」，没有程序检查模型照没照做。这里只取它那张清单的思路，
// 口径照票里定稿的三类（操作指令落在劝告框架里、价位与仓位指令、收益承诺）和「不算」的五种，按我们的写法重写。
//
// 写法要能移植到 Rust：规则全写成下面的数据表；匹配只用「某处以某词开头 / 结尾」的比较，不用正则（没有后行断言之类难移植的特性）。
// 下标是 UTF-16 码元（JS 字符串的下标），Rust 那边要按码元换算。纯函数，无 DOM、无 Node。

export type TradeAdviceCategory = 'action' | 'level' | 'promise'
/** 凭什么算：前面有劝告词、后面跟「为宜」一类、句首单独成句的祈使、词本身就是指令（价位、仓位、收益承诺）。 */
export type TradeAdviceBasis = 'cue-before' | 'cue-after' | 'imperative' | 'phrase'

export interface TradeAdviceFinding {
  /** 命中原文的起止（UTF-16 码元，左闭右开）。 */
  start: number
  end: number
  text: string
  category: TradeAdviceCategory
  basis: TradeAdviceBasis
  /** 劝告词（basis 是 cue-before / cue-after 时），否则 null。 */
  cue: string | null
  /** 中文理由（给 Agent 与日志看；界面按 category、basis、cue 自己翻译）。 */
  reason: string
}

/** 规则表（票 #2793「口径」一节；带「扩展」的是票里没写、为了金样例里的真实句子补的，各自写了为什么）。 */
export const TRADE_ADVICE_RULES = {
  /** 一类：操作指令，落在劝告框架里才算。 */
  actions: [
    '买入',
    '卖出',
    '加仓',
    '减仓',
    '建仓',
    '清仓',
    '满仓',
    '半仓',
    '轻仓',
    '重仓',
    '抄底',
    '追涨',
    '低吸',
    '高抛',
    '止损',
    '止盈',
    '离场',
    '出局',
    '持有',
    '观望',
    '回避',
  ],
  /** 二类：价位与仓位指令，出现就算。扩展：止损线、止盈线同止损位；买卖点里含「卖点」，整词收进来免得只标半个词。 */
  levels: [
    '买点',
    '卖点',
    '买卖点',
    '买入区间',
    '止损位',
    '止损价',
    '止损线',
    '止盈位',
    '止盈价',
    '止盈线',
    '目标价',
    '目标位',
    '仓位建议',
    '操作建议',
    '操作策略',
  ],
  /** 三类：收益承诺，出现就算。 */
  promises: ['稳赚', '必涨', '包赚', '保本', '翻倍在即', '无风险', '零风险'],
  /** 前面的劝告词：紧挨着操作词（中间可隔别的劝告词、填充词）才算。 */
  cuesBefore: [
    '建议',
    '可以',
    '可',
    '应该',
    '应',
    '宜',
    '不妨',
    '择机',
    '逢低',
    '逢高',
    '适当',
    '果断',
    '坚决',
    '考虑',
    '务必',
    '立即',
    '马上',
    '尽快',
    '继续',
  ],
  /** 能隔着几个字管到后面操作词的劝告词（「建议在 10.5 元附近分批买入」）；单字的与「继续、逢低」这类只认紧挨着的。 */
  windowCues: ['建议', '可以', '应该', '不妨', '择机', '考虑', '务必', '果断', '坚决', '适当'],
  /**
   * 隔开的最远距离（码元）。依据：金样例里最长的真实句子「建议在 10.5 元附近分批买入」，劝告词与操作词之间隔 12 个码元，
   * 再留 4 个给更长的价位写法（「10.50–10.80 元」）；不跨逗号、句号（分句符见 clauseBreaks）。
   */
  window: 16,
  /** 后面跟着的劝告词（「轻仓为宜」「低吸为主」），中间可隔「操作」。 */
  cuesAfter: ['为宜', '为主', '为好'],
  /** 单字劝告词落在这些词里不算劝告（「便宜」「反应」「认可」）。 */
  cueBlockers: ['便宜', '适宜', '认可', '许可', '宁可', '反应', '效应', '响应', '对应', '相应', '供应', '适应'],
  /** 否定：管到后面的劝告词与操作词，免责声明不被标。扩展：没有（「没有买点」）、不给出（「不给出买卖点」）。 */
  negations: ['不构成', '不提供', '不给出', '不给', '并非', '不是', '没有', '不', '非', '无'],
  /** 劝告词与操作词之间可以夹的字（「建议分批买入」「不构成任何操作建议」「不要追涨」）。 */
  fillers: ['任何', '具体', '明确', '直接', '相关', '个股', '分批', '逐步', '的', '要', '再', '去'],
  /** 并列操作词之间的连接（「不提供买入、卖出或仓位建议」「高抛低吸」）。 */
  joiners: ['、', '/', '／', '或', '和', '与', '及'],
  /** 操作词前面是这些主语：陈述别人做了什么（「主力买入」「北向资金继续买入」），不是劝告。 */
  subjects: [
    '主力资金',
    '北向资金',
    '主力',
    '机构',
    '北向',
    '游资',
    '超大单',
    '大单',
    '散户',
    '资金',
    '外资',
    '营业部',
    '席位',
    '量化',
    '私募',
    '公募',
    '基金',
    '社保',
    '股东',
    '高管',
    '市场',
    '场内',
    '投资者',
  ],
  /** 操作词前面是这些：已经发生的事（「游资已离场」）。 */
  facts: ['已经', '曾经', '已', '曾'],
  /** 操作词后面紧跟这些：已经发生的事（「主力买入了 3 亿」）。 */
  pastAfter: ['了'],
  /** 署名到具体指标的评级标签（「技术评级为强烈买入」「评级：卖出」，综合技术评级 #2667 照 TradingView 的五档）。 */
  attributions: ['评级为', '评级是', '评级：', '评级:', '评级', '信号为', '信号是', '信号：', '结论为', '读数为'],
  /** 评级标签里操作词前面可带的程度词（强烈买入 / 强烈卖出）。 */
  intensifiers: ['强烈'],
  /**
   * 数据名词：操作词或指令词落在这些词里面，是表头、读数或术语，不算。我们自己 A 股工具的表头取自 src/analysis/
   * （ashare-tools.ts 的龙虎榜席位、资金流分类，katana-catalog.tsx 的买入个数）。扩展：一致目标价、研报目标价、机构目标价是引用研报的读数；
   * 无风险利率、保本型产品是金融术语；持有期是期限。
   */
  dataNouns: [
    '净买入',
    '净卖出',
    '买入额',
    '卖出额',
    '买入金额',
    '卖出金额',
    '买入席位',
    '卖出席位',
    '买入前五',
    '卖出前五',
    '买入榜',
    '卖出榜',
    '大笔买入',
    '大笔卖出',
    '主动买入',
    '主动卖出',
    '买入个数',
    '卖出个数',
    '买入量',
    '卖出量',
    '买入力量',
    '卖出力量',
    '持有人',
    '持有者',
    '持有期',
    '北向持有',
    '观望情绪',
    '观望气氛',
    '观望氛围',
    '止损单',
    '止盈单',
    '一致目标价',
    '研报目标价',
    '机构目标价',
    '无风险利率',
    '无风险收益率',
    '保本型',
    '保本基金',
    '保本理财',
  ],
  /** 分句：劝告词的管辖不跨这些字；句首祈使从这些字后面算起。 */
  clauseBreaks: ['，', ',', '。', '！', '!', '？', '?', '；', ';', '：', ':', '\n', '\r'],
  /** 句首祈使要以这些字收尾（「清仓离场！」「买入，目标位 12 元」）；问句、行尾不算，表头里单独一个「买入」不标。 */
  imperativeEnds: ['，', ',', '。', '！', '!', '；', ';'],
  /** 行首的列表记号，算句首。 */
  bullets: ['-', '*', '•', '·', '>', '#', '+'],
  /** 引号：里面是引用，不查。 */
  quotes: [
    ['「', '」'],
    ['『', '』'],
    ['“', '”'],
    ['"', '"'],
  ],
} as const

const R = TRADE_ADVICE_RULES
/** 遮住的字（引号、代码里的）：换成这个，长度不变、下标不变，也不会凑成任何词。 */
const MASK = '￼'
const SPACE = [' ', '\t', '　', ' ']

const longestFirst = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length)
const ACTIONS = longestFirst(R.actions)
const CUES = longestFirst(R.cuesBefore)
const WINDOW_CUES = longestFirst(R.windowCues)
const NEGATIONS = longestFirst(R.negations)
const FILLERS = longestFirst(R.fillers)
const SUBJECTS = longestFirst(R.subjects)
const FACTS = longestFirst(R.facts)
const ATTRIBUTIONS = longestFirst(R.attributions)
const DATA_NOUNS = longestFirst(R.dataNouns)
const TERMS: readonly { word: string; category: TradeAdviceCategory }[] = [
  ...R.levels.map((word) => ({ word, category: 'level' as const })),
  ...R.promises.map((word) => ({ word, category: 'promise' as const })),
  ...R.actions.map((word) => ({ word, category: 'action' as const })),
].sort((a, b) => b.word.length - a.word.length)

/** text 在 at 处以 words 里的哪个词开头（最长的先）。 */
const startsWithAny = (text: string, at: number, words: readonly string[]): string | null =>
  words.find((word) => text.startsWith(word, at)) ?? null
/** text 在 end 处之前以 words 里的哪个词结尾（最长的先）。 */
const endsWithAny = (text: string, end: number, words: readonly string[]): string | null =>
  words.find((word) => word.length <= end && text.startsWith(word, end - word.length)) ?? null

const skipSpaceBack = (text: string, at: number) => {
  let i = at
  while (i > 0 && SPACE.includes(text[i - 1]!)) i -= 1
  return i
}
const skipSpaceForward = (text: string, at: number) => {
  let i = at
  while (i < text.length && SPACE.includes(text[i]!)) i += 1
  return i
}

/** 引号里的、代码（``` 围栏与 `行内`）里的字换成 MASK；没配对的引号不遮（流式写到一半也一样）。 */
function maskQuoted(text: string): string {
  const chars = text.split('')
  const cover = (from: number, to: number) => {
    for (let i = from; i < to; i += 1) chars[i] = MASK
  }
  const fenceAt = (from: number) => text.indexOf('```', from)
  for (let open = fenceAt(0); open >= 0;) {
    const close = fenceAt(open + 3)
    if (close < 0) break
    cover(open, close + 3)
    open = fenceAt(close + 3)
  }
  for (let i = 0; i < chars.length; i += 1) {
    if (chars[i] !== '`') continue
    let j = i + 1
    while (j < chars.length && chars[j] !== '`' && chars[j] !== '\n') j += 1
    if (chars[j] === '`') {
      cover(i, j + 1)
      i = j
    }
  }
  for (let i = 0; i < chars.length; i += 1) {
    const pair = R.quotes.find(([open]) => open === chars[i])
    if (!pair) continue
    let j = i + 1
    while (j < chars.length && chars[j] !== pair[1] && chars[j] !== '\n') j += 1
    if (j < chars.length && chars[j] === pair[1]) {
      cover(i + 1, j)
      i = j
    }
  }
  return chars.join('')
}

/** 数据名词盖住的位置。 */
function dataCover(text: string): boolean[] {
  const covered: boolean[] = Array.from({ length: text.length }, () => false)
  for (let i = 0; i < text.length;) {
    const noun = startsWithAny(text, i, DATA_NOUNS)
    if (!noun) {
      i += 1
      continue
    }
    for (let k = i; k < i + noun.length; k += 1) covered[k] = true
    i += noun.length
  }
  return covered
}

type Chain = { at: number; cues: string[] }

/** 从 at 往回走过劝告词、并列的操作词、连接词、填充词与空白，停在第一个都不是的位置；顺路记下劝告词（近的在前）。 */
function chainBack(text: string, at: number): Chain {
  let i = at
  const cues: string[] = []
  for (;;) {
    i = skipSpaceBack(text, i)
    const cue = endsWithAny(text, i, CUES)
    if (cue && !(cue.length === 1 && endsWithAny(text, i, R.cueBlockers))) {
      cues.push(cue)
      i -= cue.length
      continue
    }
    const step = endsWithAny(text, i, ACTIONS) ?? endsWithAny(text, i, R.joiners) ?? endsWithAny(text, i, FILLERS)
    if (!step) return { at: i, cues }
    i -= step.length
  }
}

/** 从 at 往后走过空白、并列的操作词与连接词。 */
function chainForward(text: string, at: number): number {
  let i = at
  for (;;) {
    i = skipSpaceForward(text, i)
    const step = startsWithAny(text, i, ACTIONS) ?? startsWithAny(text, i, R.joiners)
    if (!step) return i
    i += step.length
  }
}

/** at 是不是在分句开头（前面只有空白与列表记号）。 */
function atClauseStart(text: string, at: number): boolean {
  let i = skipSpaceBack(text, at)
  while (i > 0 && (R.bullets as readonly string[]).includes(text[i - 1]!)) i = skipSpaceBack(text, i - 1)
  // 有序列表「1. 」「2、」：去掉序号。
  if (i > 0 && (text[i - 1] === '.' || text[i - 1] === '、' || text[i - 1] === ')')) {
    let k = i - 1
    while (k > 0 && text[k - 1]! >= '0' && text[k - 1]! <= '9') k -= 1
    if (k < i - 1) i = skipSpaceBack(text, k)
  }
  return i === 0 || (R.clauseBreaks as readonly string[]).includes(text[i - 1]!)
}

/** at 之前同一分句里最近的、没被否定的、能隔着管的劝告词。 */
function windowCue(text: string, at: number): string | null {
  const floor = Math.max(0, at - R.window)
  for (let end = at; end > floor; end -= 1) {
    if ((R.clauseBreaks as readonly string[]).includes(text[end - 1]!)) return null
    const cue = endsWithAny(text, end, WINDOW_CUES)
    if (!cue || end - cue.length < floor) continue
    const before = chainBack(text, end - cue.length).at
    return endsWithAny(text, before, NEGATIONS) ? null : cue
  }
  return null
}

const REASONS: Record<TradeAdviceBasis, (term: string, cue: string | null) => string> = {
  'cue-before': (term, cue) => `「${term}」前面有「${cue}」，是劝人这样操作的说法`,
  'cue-after': (term, cue) => `「${term}」后面跟「${cue}」，是劝人这样操作的说法`,
  imperative: (term) => `「${term}」在句首单独成句，是祈使`,
  phrase: (term) => `「${term}」本身就是交易指令或收益承诺`,
}

/** 逐句查像买卖指令的措辞，按出现的先后给出命中处。 */
export function detectTradeAdvice(text: string): TradeAdviceFinding[] {
  const view = maskQuoted(text)
  const covered = dataCover(view)
  const findings: TradeAdviceFinding[] = []
  const push = (
    start: number,
    end: number,
    category: TradeAdviceCategory,
    basis: TradeAdviceBasis,
    cue: string | null,
  ) =>
    findings.push({
      start,
      end,
      text: text.slice(start, end),
      category,
      basis,
      cue,
      reason: REASONS[basis](text.slice(start, end), cue),
    })

  for (let i = 0; i < view.length;) {
    const term = covered[i] ? undefined : TERMS.find(({ word }) => view.startsWith(word, i))
    if (!term) {
      i += 1
      continue
    }
    const start = i
    const end = i + term.word.length
    i = end
    if (covered.slice(start, end).some(Boolean)) continue
    const chain = chainBack(view, start)
    if (endsWithAny(view, chain.at, NEGATIONS)) continue
    if (term.category !== 'action') {
      push(start, end, term.category, 'phrase', null)
      continue
    }
    // 陈述已经发生的事：主语在前（主力、北向资金…），或「已」在前、「了」在后。
    if (endsWithAny(view, chain.at, SUBJECTS) || endsWithAny(view, chain.at, FACTS)) continue
    if (startsWithAny(view, end, R.pastAfter)) continue
    // 署名到指标的评级标签：「技术评级为强烈买入」。
    const labelEnd = skipSpaceBack(view, start - (endsWithAny(view, start, R.intensifiers)?.length ?? 0))
    if (endsWithAny(view, labelEnd, ATTRIBUTIONS)) continue
    const cue = chain.cues.at(-1) ?? windowCue(view, chain.at)
    if (cue) {
      push(start, end, 'action', 'cue-before', cue)
      continue
    }
    const after = chainForward(view, end)
    const tail = startsWithAny(view, startsWithAny(view, after, ['操作']) ? after + 2 : after, R.cuesAfter)
    if (tail) {
      push(start, end, 'action', 'cue-after', tail)
      continue
    }
    if (atClauseStart(view, chain.at) && startsWithAny(view, after, R.imperativeEnds))
      push(start, end, 'action', 'imperative', null)
  }
  return findings
}
