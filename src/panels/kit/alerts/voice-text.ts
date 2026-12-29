// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 念出来的句子按语音的语言写（下面 VoiceLang），不随界面语言翻：A 股读法（代码逐位、价格读到元、事件词）本身是中文口语的规则，英文另有一套句子 */
import type { AlertCondition, AlertTrigger } from '@katanaview/alerts'
import { CN_VENUES, parseSymbolRef } from '@katanaview/market/catalog'
import { CN_WATCH_CODES } from '@katanaview/market/cn-watch'
import type { InboxFacts } from '../../../connections/agent/inbox'
import type { VoiceTier } from './voice-prefs'

// 语音播报念什么（#3048）：纯函数，输入一条价格告警触发或一条 A 股异动（收件箱 cn-watch 条目的结构化要点）与语言，输出一句话。
// 思路参考 TSP（MIT，提交 e86be45）frontend/src/lib/voiceBroadcast.ts 的 buildSingleText / buildText（2026-12-24 读）：
// 「必念名称」、一批合成一句、超过的汇总成数量。按我们的口径重写，没有拷代码；不同之处：
// - A 股读法单列：6 位代码逐位读（600519 → 六零零五一九，不然语音引擎会念成「六十万零五百一十九」）；价格读到「元」，小数照品种的价位（股票 2 位、ETF 3 位）逐位读；
//   事件词用 A 股的叫法（涨停、炸板、回封、快速拉升、板块异动）。TSP 只念名称、不念代码，涨跌幅读一位小数。
// - 名字优先读简称；英文句子里简称是中文时改读代码（英文语音念不出汉字）。
// - 多条合并成「贵州茅台涨停，另有三条」：先念最要紧的那条（档高的在前，同档取最近的），其余只报个数。TSP 是逐条念前 3 条再报「还有 N 只」，
//   而且念着的时候新来的整批直接丢；我们不丢，见 workspace/monitors/voice-broadcast.ts。

export type VoiceLang = 'zh' | 'en'

/** 一件要念的事：价格告警触发，或一条 A 股异动。 */
export type VoiceEvent =
  | { kind: 'alert'; id: string; trigger: AlertTrigger; name?: string; decimals?: number }
  | { kind: 'cn'; id: string; facts: InboxFacts; at: number; decimals?: number }

/** 价格告警都是「要处理」（本机服务 monitor/service.ts 的 announce：tier 'action'，code 'alert.price'）。 */
export const ALERT_CODE = 'alert.price'

/**
 * A 股异动的档，同本机服务 packages/service/src/watch/cn-watch.ts 的 TIER（2026-12-24 读 main 6811acf）：涨停、炸板、回封请知悉，
 * 快速拉升与板块异动只记录。收件箱条目的要点里不带档，这里照那张表认；认不出的事件码算记录（宁可少念）。
 */
const CN_TIER: Readonly<Record<string, VoiceTier>> = {
  [CN_WATCH_CODES.limit_up]: 'notice',
  [CN_WATCH_CODES.limit_broken]: 'notice',
  [CN_WATCH_CODES.resealed]: 'notice',
  [CN_WATCH_CODES.rocket]: 'record',
  [CN_WATCH_CODES.board]: 'record',
}

export const tierOf = (event: VoiceEvent): VoiceTier =>
  event.kind === 'alert' ? 'action' : (CN_TIER[event.facts.kind] ?? 'record')

/** 事件码（静默按它匹配，同本机服务的 Silence.code）。 */
export const codeOf = (event: VoiceEvent): string => (event.kind === 'alert' ? ALERT_CODE : event.facts.kind)
/** 对象（静默按它匹配，同本机服务的 Silence.subject）：品种引用或板块代码。 */
export const subjectOf = (event: VoiceEvent): string =>
  event.kind === 'alert' ? event.trigger.symbol : event.facts.subject
export const timeOf = (event: VoiceEvent): number => (event.kind === 'alert' ? event.trigger.at : event.at)

const EVENT_WORD: Readonly<Record<string, Record<VoiceLang, string>>> = {
  [CN_WATCH_CODES.limit_up]: { zh: '涨停', en: 'hit limit up' },
  [CN_WATCH_CODES.limit_broken]: { zh: '炸板', en: 'broke from limit up' },
  [CN_WATCH_CODES.resealed]: { zh: '回封', en: 'resealed limit up' },
  [CN_WATCH_CODES.rocket]: { zh: '快速拉升', en: 'rising fast' },
  [CN_WATCH_CODES.board]: { zh: '板块异动', en: 'sector move' },
}

/**
 * 告警条件的念法。不是穷举（Partial）：条件表以后会加（如开着的 #2967 加日涨跌幅、分时均价），没登记的念「触发提醒」，不念错。
 * 移动类念幅度，不念价。
 */
const CONDITION_WORD: Partial<Record<AlertCondition, Record<VoiceLang, string>>> = {
  cross: { zh: '穿过', en: 'crossed' },
  above: { zh: '上穿', en: 'crossed above' },
  below: { zh: '下穿', en: 'crossed below' },
  greater: { zh: '高于', en: 'is above' },
  less: { zh: '低于', en: 'is below' },
  enter: { zh: '进入通道', en: 'entered the channel' },
  exit: { zh: '离开通道', en: 'left the channel' },
  inside: { zh: '在通道内', en: 'is inside the channel' },
  outside: { zh: '在通道外', en: 'is outside the channel' },
  up: { zh: '涨了', en: 'rose by' },
  down: { zh: '跌了', en: 'fell by' },
  upPct: { zh: '涨了', en: 'rose by' },
  downPct: { zh: '跌了', en: 'fell by' },
  signal: { zh: '出现', en: 'appeared' },
}

const DIGITS_ZH = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const

/** 逐位读：600519 → 六零零五一九；英文是 6 0 0 5 1 9（空格隔开，英文语音逐个念）。 */
export function readDigits(code: string, lang: VoiceLang): string {
  if (lang === 'en') return code.split('').join(' ')
  return code.replace(/\d/g, (digit) => DIGITS_ZH[Number(digit)]!)
}

/** 四位以内的整数（0–9999）读成中文：1688 → 一千六百八十八，1005 → 一千零五，10 → 十（开头的「一十」读「十」由调用方定）。 */
function readSection(value: number): string {
  const units = ['', '十', '百', '千']
  let text = ''
  let zero = false
  for (let place = 3; place >= 0; place--) {
    const digit = Math.floor(value / 10 ** place) % 10
    if (digit === 0) {
      if (text) zero = true
      continue
    }
    if (zero) text += '零'
    zero = false
    text += DIGITS_ZH[digit]! + units[place]
  }
  return text
}

/** 非负整数读成中文（到万亿）：0 → 零，10 → 十，110 → 一百一十，100005 → 十万零五。 */
export function readIntegerZh(value: number): string {
  if (value === 0) return '零'
  const sections: number[] = []
  for (let rest = Math.floor(value); rest > 0; rest = Math.floor(rest / 10_000)) sections.push(rest % 10_000)
  const big = ['', '万', '亿', '万亿']
  let text = ''
  let gap = false
  for (let index = sections.length - 1; index >= 0; index--) {
    const section = sections[index]!
    if (section === 0) {
      if (text) gap = true
      continue
    }
    // 前一节有数、这一节不满千（或中间隔了整节零）要补「零」：10005 → 一万零五。
    if (text && (gap || section < 1000)) text += '零'
    gap = false
    text += readSection(section) + big[index]
  }
  // 「一十」开头读「十」：10 → 十，15 → 十五，100000 → 十万。
  return text.startsWith('一十') ? text.slice(1) : text
}

/** 价格的文字（小数位固定），不带千分位：1688.5、2 位 → 1688.50。没给位数时用数本身的位数（最多 8 位，去掉浮点尾巴）。 */
export function priceDigits(value: number, decimals?: number): string {
  if (decimals !== undefined) return Math.abs(value).toFixed(decimals)
  return Math.abs(value).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 8 })
}

/** 价格念法：中文整数按位读、小数逐位读（1688.50 → 一千六百八十八点五零）；英文给数字（英文语音自己会念）。负数前面念「负」。 */
export function readNumber(value: number, lang: VoiceLang, decimals?: number): string {
  const text = priceDigits(value, decimals)
  if (lang === 'en') return value < 0 ? `minus ${text}` : text
  const [whole, fraction] = text.split('.')
  const spoken = readIntegerZh(Number(whole)) + (fraction ? `点${readDigits(fraction, 'zh')}` : '')
  return value < 0 ? `负${spoken}` : spoken
}

/** A 股品种（上交所、深交所、北交所）：价格念「元」，代码是 6 位数字逐位读。 */
const isCn = (symbol: string) => {
  const dot = symbol.lastIndexOf('.')
  return dot > 0 && CN_VENUES.includes(symbol.slice(dot + 1))
}

/** A 股没给位数时的默认：股票 0.01 元一档（ETF 是 0.001，要品种目录才知道，调用方给 decimals）。 */
const CN_DEFAULT_DECIMALS = 2

const hasCjk = (text: string) => /[\u3400-\u9fff]/.test(text)

/** 品种的叫法：A 股是「简称，代码逐位」；英文下简称是汉字时只念代码。别的市场念显示代码（BTCUSDT.P）。 */
function who(symbol: string, name: string | undefined, lang: VoiceLang): { full: string; short: string } {
  const { code } = parseSymbolRef(symbol)
  const cn = isCn(symbol) && /^\d{6}$/.test(code)
  const spokenCode = cn ? readDigits(code, lang) : code
  const usable = name && name !== symbol && name !== code && !(lang === 'en' && hasCjk(name)) ? name : undefined
  if (!usable) return { full: spokenCode, short: spokenCode }
  return { full: lang === 'zh' ? `${usable}，${spokenCode}` : `${usable}, ${spokenCode}`, short: usable }
}

function money(value: number, symbol: string, lang: VoiceLang, decimals?: number): string {
  const cn = isCn(symbol)
  const places = decimals ?? (cn ? CN_DEFAULT_DECIMALS : undefined)
  const spoken = readNumber(value, lang, places)
  if (!cn) return spoken
  return lang === 'zh' ? `${spoken}元` : `${spoken} yuan`
}

/** 涨跌幅：到两位小数，末尾的零不念（10.00% → 百分之十，9.80% → 百分之九点八），跟口头报涨幅一样。 */
function percent(value: number, lang: VoiceLang): string {
  const abs = String(Number(Math.abs(value).toFixed(2)))
  if (lang === 'en') return `${value < 0 ? 'down' : 'up'} ${abs} percent`
  return `${value < 0 ? '跌' : '涨'}百分之${readNumber(Number(abs), 'zh')}`
}

function alertParts(event: Extract<VoiceEvent, { kind: 'alert' }>, lang: VoiceLang) {
  const { trigger } = event
  const name = who(trigger.symbol, event.name, lang)
  const word = CONDITION_WORD[trigger.condition]?.[lang]
  const pay = (value: number) => money(value, trigger.symbol, lang, event.decimals)
  /** 中文词与数之间不空格，英文空一格。 */
  const gap = lang === 'zh' ? '' : ' '
  let rule: string
  if (!word) rule = lang === 'zh' ? '触发提醒' : 'alert triggered'
  else if (trigger.watch) {
    // 看图上指标、画线的：线的名字照提醒里存的念，比的数不带「元」（RSI 的 70 不是价）。
    const { label, against } = trigger.watch
    const number = (value: number) => readNumber(value, lang)
    const range =
      trigger.upper === null ? '' : lang === 'zh' ? `到${number(trigger.upper)}` : ` to ${number(trigger.upper)}`
    const bound = trigger.condition === 'signal' ? '' : (against ?? `${number(trigger.price)}${range}`)
    const verb = lang === 'zh' ? word.replace('通道', '') : word.replace(' the channel', '')
    rule = [label, verb, bound].filter(Boolean).join(gap)
  } else if (trigger.condition === 'upPct' || trigger.condition === 'downPct')
    rule = lang === 'zh' ? `${word}百分之${readNumber(trigger.price, 'zh')}` : `${word} ${trigger.price} percent`
  else if (trigger.condition === 'up' || trigger.condition === 'down') rule = `${word}${gap}${pay(trigger.price)}`
  else if (trigger.upper !== null && ['enter', 'exit', 'inside', 'outside'].includes(trigger.condition))
    rule =
      lang === 'zh'
        ? `${word}，${pay(trigger.price)}到${pay(trigger.upper)}`
        : `${word} ${pay(trigger.price)} to ${pay(trigger.upper)}`
  else rule = `${word}${gap}${pay(trigger.price)}`
  const last = lang === 'zh' ? `现价${pay(trigger.last)}` : `last ${pay(trigger.last)}`
  return { name, rule, last }
}

/** 一条的完整句子。 */
export function sentence(event: VoiceEvent, lang: VoiceLang): string {
  if (event.kind === 'alert') {
    const { name, rule, last } = alertParts(event, lang)
    return lang === 'zh' ? `${name.full}，${rule}，${last}` : `${name.full}, ${rule}, ${last}`
  }
  const { facts } = event
  const word = EVENT_WORD[facts.kind]?.[lang] ?? (lang === 'zh' ? 'A股异动' : 'stock move')
  const change = facts.changePercent === undefined ? null : percent(facts.changePercent, lang)
  if (facts.kind === CN_WATCH_CODES.board) {
    // 板块代码（BK0475）不念，只念板块名；名字是汉字而语言是英文时没办法，照念代码。
    const name = facts.name && !(lang === 'en' && hasCjk(facts.name)) ? facts.name : facts.subject
    const parts = [lang === 'zh' ? `${word}：${name}` : `${word}: ${name}`, change]
    return parts.filter(Boolean).join(lang === 'zh' ? '，' : ', ')
  }
  const name = who(facts.subject, facts.name, lang)
  const price =
    facts.price === undefined
      ? null
      : lang === 'zh'
        ? `现价${money(facts.price, facts.subject, lang, event.decimals)}`
        : `at ${money(facts.price, facts.subject, lang, event.decimals)}`
  return [name.full, word, price, change].filter(Boolean).join(lang === 'zh' ? '，' : ', ')
}

/** 短说法（合并摘要的头一句，也是提示里列的那一行）：贵州茅台涨停 / 贵州茅台上穿一千六百八十八元。 */
export function headline(event: VoiceEvent, lang: VoiceLang): string {
  if (event.kind === 'alert') {
    const { name, rule } = alertParts(event, lang)
    return `${name.short}${tie(name.short, lang)}${rule}`
  }
  const { facts } = event
  const word = EVENT_WORD[facts.kind]?.[lang] ?? (lang === 'zh' ? 'A股异动' : 'stock move')
  if (facts.kind === CN_WATCH_CODES.board) {
    const name = facts.name && !(lang === 'en' && hasCjk(facts.name)) ? facts.name : facts.subject
    return lang === 'zh' ? `${word}：${name}` : `${word}: ${name}`
  }
  const name = who(facts.subject, facts.name, lang)
  return `${name.short}${tie(name.short, lang)}${word}`
}

/** 名字与后面的词之间：英文空格；中文里名字是汉字时不空，是代码（SIM1USDT.P）时空一格，不然挤在一起。 */
const tie = (name: string, lang: VoiceLang) => (lang === 'en' || !hasCjk(name.slice(-1)) ? ' ' : '')

/**
 * 给人看的一行（合并提示里列的那几条）：跟念的同一种语言，但数字照写，不写成念法（念法「一千六百八十八点零零元」放在界面上难读）。
 * 贵州茅台 涨停 / 600519 上穿 1688.00 / 板块异动：银行。
 */
export function label(event: VoiceEvent, lang: VoiceLang): string {
  if (event.kind === 'alert') {
    const { trigger } = event
    const code = parseSymbolRef(trigger.symbol).code
    const name = event.name && !(lang === 'en' && hasCjk(event.name)) ? event.name : code
    const word = CONDITION_WORD[trigger.condition]?.[lang] ?? (lang === 'zh' ? '触发提醒' : 'alert triggered')
    const places = event.decimals ?? (isCn(trigger.symbol) ? CN_DEFAULT_DECIMALS : undefined)
    return `${name} ${word} ${priceDigits(trigger.price, places)}`
  }
  const { facts } = event
  const word = EVENT_WORD[facts.kind]?.[lang] ?? (lang === 'zh' ? 'A股异动' : 'stock move')
  if (facts.kind === CN_WATCH_CODES.board) return `${word}${lang === 'zh' ? '：' : ': '}${facts.name ?? facts.subject}`
  const code = parseSymbolRef(facts.subject).code
  const name = facts.name && facts.name !== facts.subject && !(lang === 'en' && hasCjk(facts.name)) ? facts.name : code
  return `${name} ${word}`
}

const TIER_RANK: Readonly<Record<VoiceTier, number>> = { action: 0, notice: 1, record: 2 }

/** 合并时先念哪条：档高的在前，同档取最近的（盯盘要的是现在的事）。 */
export function leadOf(events: readonly VoiceEvent[]): VoiceEvent {
  return [...events].sort((a, b) => TIER_RANK[tierOf(a)] - TIER_RANK[tierOf(b)] || timeOf(b) - timeOf(a))[0]!
}

/**
 * 一批事件念成一句：只有一条念完整的句子；两条以上念「最要紧那条的短说法，另有 N 条」。空的返回空串。
 * 中文的条数也读成汉字（另有三条；2 念「两」），免得语音引擎把「3」念成别的。
 */
export function summary(events: readonly VoiceEvent[], lang: VoiceLang): string {
  if (events.length === 0) return ''
  if (events.length === 1) return sentence(events[0]!, lang)
  const lead = leadOf(events)
  const rest = events.length - 1
  return lang === 'zh'
    ? `${headline(lead, lang)}，另有${rest === 2 ? '两' : readIntegerZh(rest)}条`
    : `${headline(lead, lang)}, and ${rest} more`
}

/** 语音的语言换成句子的语言：zh 开头（zh-CN、zh-TW、zh-HK、cmn）念中文，其余念英文。 */
export const langOfVoice = (voiceLang: string): VoiceLang => (/^(zh|cmn|yue)\b/i.test(voiceLang) ? 'zh' : 'en')
