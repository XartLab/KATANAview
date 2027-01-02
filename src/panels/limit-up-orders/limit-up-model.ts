// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { localClock } from '@katanaview/market/rules'
import {
  limitUpRuleSchema,
  type LimitUpChange,
  type LimitUpMode,
  type LimitUpReason,
  type LimitUpRule,
  type LimitUpSkip,
} from '@katanaview/market/wire/limit-up'
import type { ExecutionResult, LimitUpState } from '../../execution/client'

// 打板面板的纯函数：把服务给的理由、没写单的原因、核对变化写成话；规则表单与规则互换。

export type Draft = LimitUpState['drafts'][number]

/** 发一个命令；被拒的原因写在面板顶上。 */
export type Act = (run: Promise<ExecutionResult>) => Promise<void>

/** 交易所的钟点（北京时间 HH:MM）：A 股的时刻一律按交易所写，不跟显示时区走。 */
export const clockOf = (time: number): string => localClock(time, 'Asia/Shanghai').clock
export const stampOf = (time: number): string => {
  const { date, clock } = localClock(time, 'Asia/Shanghai')
  return `${date.slice(5)} ${clock}`
}

const MONEY = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const cashText = (value: string | number): string => MONEY.format(Number(value))
export const priceText = (value: string): string => Number(value).toFixed(2)
export const qtyText = (value: string): string => Number(value).toLocaleString('en-US')
export const premiumText = (value: number): string => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`

export const modeText = (mode: LimitUpMode): string => (mode === 'queue' ? t`排板` : t`扫板`)

const range = (min: number | string | null, max: number | string | null): string => {
  if (min !== null && max !== null) return min === max ? `${min}` : `${min}–${max}`
  return min !== null ? `≥${min}` : `≤${max}`
}

/** 一条理由：实际值在前，规则的门槛在括号里。 */
export function reasonText(reason: LimitUpReason): string {
  switch (reason.kind) {
    case 'streak': {
      const { value } = reason
      const limit = range(reason.min, reason.max)
      return t`${value} 板（要 ${limit}）`
    }
    case 'sealRatio': {
      const { value, min } = reason
      return t`封单占流通 ${value}%（要 ≥${min}%）`
    }
    case 'firstSealed': {
      const time = clockOf(reason.value)
      const limit = range(reason.from, reason.to)
      return t`首封 ${time}（要 ${limit}）`
    }
    case 'breaks': {
      const { value, max } = reason
      return t`炸板 ${value} 次（要 ≤${max}）`
    }
    case 'gap': {
      const { value, max } = reason
      return t`离涨停 ${value}%（要 ≤${max}%）`
    }
    case 'theme': {
      const { value } = reason
      return t`题材 ${value}`
    }
    case 'scope':
      return reason.value === 'queue' ? t`现在封着` : t`离涨停 3% 以内`
  }
}

export function skipText(skip: LimitUpSkip): string {
  const texts: Record<LimitUpSkip, string> = {
    closed: t`不在连续竞价时段，只列票`,
    disabled: t`规则没开，只列票`,
    setup: t`没选账户或没设当天总额`,
    quote: t`没取到最新价`,
    stale: t`行情是旧的，不写单`,
    untimed: t`行情没带时刻，不写单`,
    halted: t`停牌`,
    noLimit: t`数据源没给涨停价，不写单`,
    limitOff: t`涨停价跟规则算的对不上，不写单`,
    moved: t`写单那一刻封没封已经变了`,
    lot: t`单票金额不够一手`,
    exists: t`今天已经写过草稿`,
    full: t`这条规则今天写满了`,
  }
  return texts[skip]
}

export function changeText(change: LimitUpChange): string {
  const texts: Record<LimitUpChange, string> = {
    sealed: t`封没封变了`,
    limit: t`涨停价变了`,
    price: t`出价变了`,
    qty: t`数量变了`,
    cash: t`费用变了`,
    unpicked: t`已经不符合规则`,
    repicked: t`又符合规则了`,
    restarted: t`服务重启过`,
  }
  return texts[change]
}

/** 规则一行的概要。 */
export function ruleText(rule: LimitUpRule): string[] {
  const { addPercent, sealRatioMin, breaksMax, gapMax, maxDrafts } = rule
  const streak = rule.streakMin !== null || rule.streakMax !== null ? range(rule.streakMin, rule.streakMax) : null
  const sealed = rule.sealedFrom !== null || rule.sealedTo !== null ? range(rule.sealedFrom, rule.sealedTo) : null
  const cash = cashText(rule.ticketCash)
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 题材名之间的顿号，题材本身是上游的中文
  const themes = rule.themes.join('、')
  return [
    addPercent === null ? t`排板，按涨停价挂单` : t`扫板，最新价加 ${addPercent}%`,
    streak !== null && t`${streak} 板`,
    sealRatioMin !== null && t`封单占流通 ≥${sealRatioMin}%`,
    sealed !== null && t`首封 ${sealed}`,
    breaksMax !== null && t`炸板 ≤${breaksMax}`,
    gapMax !== null && t`离涨停 ≤${gapMax}%`,
    themes !== '' && t`题材 ${themes}`,
    rule.excludeSt && t`剔除 ST`,
    rule.excludeWide && t`剔除 20cm、30cm`,
    t`单票 ${cash} 元`,
    t`一天最多 ${plural(maxDrafts, { other: '# 张' })}`,
  ].filter((text): text is string => typeof text === 'string')
}

// ---- 规则表单 ----

/** 表单里都是文字；空的是不限。 */
export type RuleForm = {
  id: string
  name: string
  enabled: boolean
  mode: LimitUpMode
  streakMin: string
  streakMax: string
  sealRatioMin: string
  sealedFrom: string
  sealedTo: string
  breaksMax: string
  gapMax: string
  themes: string
  excludeSt: boolean
  excludeWide: boolean
  ticketCash: string
  addPercent: string
  maxDrafts: string
}

const BLANK: Omit<RuleForm, 'id'> = {
  name: '',
  enabled: false,
  mode: 'queue',
  streakMin: '',
  streakMax: '',
  sealRatioMin: '',
  sealedFrom: '',
  sealedTo: '',
  breaksMax: '',
  gapMax: '',
  themes: '',
  excludeSt: false,
  excludeWide: false,
  ticketCash: '',
  addPercent: '',
  maxDrafts: '',
}

export const blankForm = (): RuleForm => ({ ...BLANK, id: crypto.randomUUID() })

/** 示例：只演示怎么填，数字没有依据，单票金额留给人填。 */
export const exampleForms = (): RuleForm[] => [
  {
    ...blankForm(),
    name: t`示例：首板排队`,
    streakMin: '1',
    streakMax: '1',
    sealRatioMin: '1',
    sealedTo: '10:30',
    breaksMax: '0',
    excludeSt: true,
    excludeWide: true,
    maxDrafts: '3',
  },
  {
    ...blankForm(),
    name: t`示例：快封时扫板`,
    mode: 'sweep',
    gapMax: '1',
    addPercent: '0.5',
    excludeSt: true,
    excludeWide: true,
    maxDrafts: '3',
  },
]

const show = (value: number | string | null) => (value === null ? '' : String(value))
export const formOf = (rule: LimitUpRule): RuleForm => ({
  ...rule,
  streakMin: show(rule.streakMin),
  streakMax: show(rule.streakMax),
  sealRatioMin: show(rule.sealRatioMin),
  sealedFrom: show(rule.sealedFrom),
  sealedTo: show(rule.sealedTo),
  breaksMax: show(rule.breaksMax),
  gapMax: show(rule.gapMax),
  themes: rule.themes.join(' '),
  addPercent: show(rule.addPercent),
  maxDrafts: String(rule.maxDrafts),
})

/** 表单 → 规则；填得不对的返回那几项的名字。只留当前下法用得上的条件。 */
export function ruleOf(form: RuleForm): { rule: LimitUpRule } | { wrong: string[] } {
  const number = (text: string) => (text.trim() === '' ? null : Number(text))
  const clock = (text: string) => {
    const value = text.trim()
    return value === '' ? null : value.padStart(5, '0')
  }
  const queue = form.mode === 'queue'
  const parsed = limitUpRuleSchema.safeParse({
    ...form,
    streakMin: number(form.streakMin),
    streakMax: number(form.streakMax),
    sealRatioMin: queue ? number(form.sealRatioMin) : null,
    sealedFrom: queue ? clock(form.sealedFrom) : null,
    sealedTo: queue ? clock(form.sealedTo) : null,
    breaksMax: queue ? number(form.breaksMax) : null,
    gapMax: queue ? null : number(form.gapMax),
    themes: [...new Set(form.themes.split(/[\s,，、]+/u).filter((theme) => theme !== ''))],
    ticketCash: form.ticketCash.trim().replaceAll(',', ''),
    addPercent: queue ? null : (number(form.addPercent) ?? Number.NaN),
    maxDrafts: number(form.maxDrafts) ?? Number.NaN,
  })
  if (!parsed.success) return { wrong: [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))] }
  const rule = parsed.data
  if (rule.streakMin !== null && rule.streakMax !== null && rule.streakMin > rule.streakMax)
    return { wrong: ['streakMin', 'streakMax'] }
  if (rule.sealedFrom !== null && rule.sealedTo !== null && rule.sealedFrom > rule.sealedTo)
    return { wrong: ['sealedFrom', 'sealedTo'] }
  return { rule }
}
