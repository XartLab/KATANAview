// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import { cnRefOf } from '@katanaview/market/cn-code'
import {
  CN_WATCH_LIMITS,
  parseRuleDraft,
  type CnCheckState,
  type CnRuleProblem,
  type CnScope,
  type CnSealMetric,
  type CnStockEvent,
  type CnWatchRule,
  type CnWatchRuleDraft,
  type CnWatchTier,
} from '@katanaview/market/cn-watch-rules'
import type { Severity } from '@katana-ui/react'

// 「设置 › A 股异动」（#3038）的纯逻辑：名字表、规则一句话的概括、最近一次判定的结论怎么写、草稿的校验与范围的整理。
// 判定在本机服务里（cn-watch-rules.ts），这里只管怎么给人看；文案是 Lingui 描述符，组件里用 i18n._ 翻。

export const KIND_NAMES = {
  stock: msg`个股异动`,
  sector: msg`板块异动`,
  seal: msg`封单预警`,
} satisfies Record<CnWatchRule['kind'], MessageDescriptor>

/** 个股异动的名字：带上下文（A 股异动），英文按这里的意思单独翻（「炸板」不是泛泛的 Broken）。 */
export const EVENT_NAMES = {
  limit_up: msg({ message: '涨停', context: 'A 股异动' }),
  limit_broken: msg({ message: '炸板', context: 'A 股异动' }),
  resealed: msg({ message: '回封', context: 'A 股异动' }),
  limit_down: msg({ message: '跌停', context: 'A 股异动' }),
  limit_down_open: msg({ message: '跌停翘板', context: 'A 股异动' }),
  rocket: msg({ message: '快速拉升', context: 'A 股异动' }),
  dive: msg({ message: '快速下跌', context: 'A 股异动' }),
} satisfies Record<CnStockEvent, MessageDescriptor>

/** 内置的「板块异动」那一条的名字。 */
export const BOARD_RULE_NAME = msg({ message: '板块异动', context: 'A 股异动' })

export const TIER_NAMES = {
  action: msg`需要处理`,
  notice: msg`请知悉`,
  record: msg`记录`,
} satisfies Record<CnWatchTier, MessageDescriptor>

/** 层级的语气：需要处理的是危险色描边，请知悉中性，记录中性描边（颜色只重复字的意思，字写全）。 */
export const TIER_TONE: Readonly<Record<CnWatchTier, { tone: Severity; outlined: boolean }>> = {
  action: { tone: 'danger', outlined: true },
  notice: { tone: 'neutral', outlined: false },
  record: { tone: 'neutral', outlined: true },
}

export const SEAL_UNITS = {
  amount: msg`万元`,
  qty: msg`手`,
  ratio: msg`%`,
} satisfies Record<CnSealMetric, MessageDescriptor>

export const STATE_NAMES = {
  fired: msg`已触发`,
  cooldown: msg`冷却中`,
  coverage: msg`覆盖不足`,
  waiting: msg`记基线`,
  holding: msg`已在线外`,
  quiet: msg`条件未到`,
  blind: msg`判断不了`,
  closed: msg`不在盘中`,
  nodata: msg`取不到数据`,
  nosource: msg`没连 A 股`,
  disabled: msg`已停用`,
} satisfies Record<CnCheckState, MessageDescriptor>

/** 结论的语气：触发是好消息（ok），冷却与覆盖不足提醒一下（warn），取不到数据是问题（danger），其余中性。 */
export const STATE_TONE: Readonly<Record<CnCheckState, Severity>> = {
  fired: 'ok',
  cooldown: 'warn',
  coverage: 'warn',
  blind: 'warn',
  nodata: 'danger',
  nosource: 'danger',
  waiting: 'neutral',
  holding: 'neutral',
  quiet: 'neutral',
  closed: 'neutral',
  disabled: 'neutral',
}

/** 带符号、两位小数的百分数：+3.12%、−1.50%（负号用真的减号，数字等宽时对得齐）。 */
export function signedPercent(value: number): string {
  const text = Math.abs(value).toFixed(2)
  return value > 0 ? `+${text}%` : value < 0 ? `\u2212${text}%` : `${text}%`
}

/** 千分位整数（封单额万元、手数）。 */
export const grouped = (value: number) => Math.round(value).toLocaleString('en-US')

/** 规则的可编辑部分（去掉 id、内置标记、时刻），编辑器从它起步。 */
export function draftFromRule(rule: CnWatchRule): CnWatchRuleDraft {
  const { id: _id, builtin: _builtin, createdAt: _created, updatedAt: _updated, ...draft } = rule
  return draft as CnWatchRuleDraft
}

/** 指定标的那一格的字 → 品种 id：逗号、空格、换行隔开，600519、sh600519、600519.SH 都认；认不出的另列出来。 */
export function parseSymbols(text: string): { symbols: string[]; unknown: string[] } {
  const symbols: string[] = []
  const unknown: string[] = []
  for (const part of text.split(/[\s,，、;；]+/)) {
    if (part === '') continue
    const ref = cnRefOf(part)
    if (ref === null) unknown.push(part)
    else if (!symbols.includes(ref)) symbols.push(ref)
  }
  return { symbols, unknown }
}

/** 自选列表里的 A 股（代码.XSHG / XSHE / BJSE），最多 500 只（服务的上限）；分节、别的市场跳过。 */
export function watchlistSymbols(items: readonly { type: string; ref?: string }[]): string[] {
  return items
    .flatMap((item) =>
      item.type === 'symbol' && item.ref && /^\d{6}\.(XSHG|XSHE|BJSE)$/.test(item.ref) ? [item.ref] : [],
    )
    .slice(0, CN_WATCH_LIMITS.symbols)
}

type ListLike = { id: string; name: string; items: readonly { type: string; ref?: string }[] }

/**
 * 自选范围按分组 id 重读当前成员（保存时调）：分组改了名、加减了品种，存进去的是现在的；分组删了回 'gone'，编辑器提示换一个。
 * 不是自选范围的原样回。
 */
export function refreshWatchlistScope(scope: CnScope, lists: readonly ListLike[]): CnScope | 'gone' {
  if (scope.type !== 'watchlist') return scope
  const list = lists.find((item) => item.id === scope.id)
  if (!list) return 'gone'
  return { type: 'watchlist', id: list.id, name: list.name, symbols: watchlistSymbols(list.items) }
}

/** 规则跟的自选分组在本浏览器里没有了：回仍在盯的只数；没删、不是自选范围是 null。 */
export function goneWatchlist(scope: CnScope, lists: readonly { id: string }[]): number | null {
  return scope.type === 'watchlist' && !lists.some((list) => list.id === scope.id) ? scope.symbols.length : null
}

/** 本浏览器建过（或在这里选了自选分组）的规则：只有这些，没改过分组也跟着本浏览器的自选同步。 */
const CREATED_KEY = 'katana.cnWatch.createdRules'

export function createdRuleIds(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Set<string> {
  try {
    const value: unknown = JSON.parse(storage?.getItem(CREATED_KEY) ?? '[]')
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

export function rememberCreatedRule(id: string, storage: Storage | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(CREATED_KEY, JSON.stringify([...createdRuleIds(storage).add(id)].slice(-CN_WATCH_LIMITS.rules)))
  } catch {
    // 存不下（隐私模式、超额）：这条规则只在分组改动时同步。
  }
}

/**
 * 要同步给服务的自选规则：分组还在、成员（或名字）跟存的不一样的，回改好的规则。分组删了的不动（规则行照旧按存的成员判，
 * 编辑时提示）。服务看不到工作区的自选（自选存在页面这一边），所以只能页面开着时同步。
 */
export function staleWatchlistRules<Rule extends CnWatchRule>(rules: readonly Rule[], lists: readonly ListLike[]) {
  return rules.flatMap((rule) => {
    if (rule.kind === 'sector' || rule.scope.type !== 'watchlist') return []
    const next = refreshWatchlistScope(rule.scope, lists)
    if (next === 'gone' || next.type !== 'watchlist') return []
    const same = next.name === rule.scope.name && next.symbols.join() === rule.scope.symbols.join()
    return same ? [] : [{ ...rule, scope: next }]
  })
}

/** 校验不过时写在哪一格旁边：字段名 → 编辑器里那一格的键。 */
export function problemField(problem: CnRuleProblem): string {
  const head = problem.field.split('.')[0] ?? problem.field
  return head === 'rule' ? 'name' : head
}

/** 保存前在页面里先校验一遍（跟服务同一份 parseRuleDraft）。 */
export const checkDraft = (draft: CnWatchRuleDraft) => parseRuleDraft(draft)

/** 范围的类别 → 名字。 */
export const SCOPE_NAMES = {
  all: msg`全市场`,
  watchlist: msg`自选分组`,
  sector: msg`板块成分`,
  symbols: msg`指定标的`,
} satisfies Record<CnScope['type'], MessageDescriptor>

/** 冷却的几档的名字：0 不冷却，1440 当天一次，别的写分钟。 */
export function cooldownName(minutes: number, t: (descriptor: MessageDescriptor) => string): string {
  if (minutes === 0) return t(msg`不冷却`)
  if (minutes >= 1440) return t(msg`当天一次`)
  return t(msg`${minutes} 分钟`)
}

type HitChartTarget = { symbol: string; name: string; at: number }

/** 规则最近命中的个股（非板块规则且带品种引用）：点一下跳到那张图触发的那一根。 */
export function hitChartTarget(
  rule: Pick<CnWatchRule, 'kind'>,
  last: { at: number; name: string; symbol?: string } | null | undefined,
): HitChartTarget | null {
  if (rule.kind === 'sector' || !last?.symbol) return null
  const symbol = last.symbol.trim()
  return symbol ? { symbol, name: last.name, at: last.at } : null
}
