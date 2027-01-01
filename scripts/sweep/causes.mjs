// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检的归类与判定（纯函数，单测在 scripts/panel-sweep-gate.test.ts）：一条条毛病 → 根因 → 跟基线比 → 红不红。

import { byName } from '../quick-related.mjs'

/** 排得下排不下由用它的那一层决定，不怪组件库里的基础件；其余（对比度、名称、角色、焦点框）算画它的那个件的。 */
const LAYOUT = new Set([
  'overlap',
  'off-panel',
  'cut-text',
  'stacked-text',
  'small-target',
  'wordy',
  'layout-shift',
  'delayed-layout-shift',
  'skeleton-mismatch',
  'half-empty',
  'bare-empty',
  'bad-value',
  'raw-key',
  'dead-button',
  'unclickable',
  'stuck-loading',
  'visual-quality:dead-space',
  'visual-quality:controls',
  'visual-quality:chrome',
  'visual-quality:layout',
  'visual-quality:hierarchy',
  'visual-quality:clipping',
  'visual-quality:occlusion',
  'visual-quality:typography-advisory',
  'visual-quality:kpi-advisory',
])
/** 打不开和白屏是没测到，不是毛病：进不了基线，也登记不成误报。 */
const UNMEASURED = new Set(['no-open', 'blank'])

/** 会往清单里记毛病的检查（checkOf 的全部取值）。 */
export const CHECK_GROUPS = [
  'a11y',
  'axe',
  'console',
  'dead-buttons',
  'delayed-layout-shift',
  'keyboard',
  'layout-shift',
  'measure',
  'reconnect',
  'skeleton',
  'slow',
  'style-cost',
  'theme',
  'visual-quality',
  'worst-empty',
]

const plain = (text) =>
  text
    .replace(/https?:\/\/\S+/g, '#')
    .replace(/[\d.,%+-]+/g, '#')
    .slice(0, 120)

/** 只负责触发、包一层的件，不画东西，毛病算里面或外面那个的。 */
const WRAPPER = /(Trigger|Tooltip|Provider|Boundary|Slot|Portal|Menu)$/

export function blame(finding, index) {
  const { comps: chain = [], cls = '', token = '' } = finding.owner ?? {}
  if (token) {
    const def = index.tokens?.get(token)
    if (def) return { component: '', cls: token, repo: def.repo, file: def.file }
    return { component: '', cls: token, repo: '', file: '' }
  }
  const comps = chain.filter((name) => !WRAPPER.test(name))
  const inApp = (name) => index.components.has(name)
  const name = comps.find((c) => inApp(c) || (!LAYOUT.has(finding.rule) && index.library.has(c))) ?? ''
  if (name && inApp(name)) return { component: name, cls, repo: 'KATANAview', file: index.components.get(name) }
  if (name) return { component: name, cls: '', repo: 'KatanaUI', file: index.library.get(name) }
  return { component: '', cls, repo: cls ? 'KATANAview' : '', file: index.classes.get(cls) ?? '' }
}

/**
 * 跳不跳要看数据哪一帧到。同一个提交在 CI 上全量跑两次：只在一个尺寸出现的跳动有 6 个面板对不上，
 * 至少两个尺寸（各开一次）都出现的 59 与 67 个面板全都对得上。所以两个尺寸以上才当新问题拦，只在一个尺寸的列出来不拦。
 */
const STEADY_SIZES = 2
const SHIFT = 'layout-shift'
function steadyShifts(findings) {
  const sizes = new Map()
  for (const f of findings)
    if (f.rule === SHIFT) sizes.set(f.panel, new Set([...(sizes.get(f.panel) ?? []), ...f.sizes]))
  return new Set([...sizes].filter(([, seen]) => seen.size >= STEADY_SIZES).map(([panel]) => panel))
}
/** 跳动记在哪个组件头上也随到达先后变，跟已知清单比时只看面板。 */
const hasShift = (causes, panel) =>
  Object.entries(causes ?? {}).some(([key, panels]) => key.startsWith(`${SHIFT}|`) && panels.includes(panel))
const knows = (causes, key, panel) =>
  key.startsWith(`${SHIFT}|`) ? hasShift(causes, panel) : !!causes?.[key]?.includes(panel)

/** 一处撑开，下面的全跟着挪：每个面板只留挪得最多的那一条。 */
function mainShifts(findings) {
  const moved = (f) => Number(/([\d.]+)(px|）)/.exec(f.what)?.[1] ?? 0)
  const most = new Map()
  for (const f of findings) {
    const at = `${f.rule} ${f.panel}`
    if (f.rule.endsWith('layout-shift') && !(moved(most.get(at) ?? f) > moved(f))) most.set(at, f)
  }
  return findings.filter((f) => !f.rule.endsWith('layout-shift') || most.get(`${f.rule} ${f.panel}`) === f)
}

/** 同一条规则、同一个组件、同一个样式类算一个根因；认不出组件的按现象归。 */
export function toCauses(findings, index) {
  const causes = new Map()
  const steady = steadyShifts(findings)
  for (const f of mainShifts(findings)) {
    if (UNMEASURED.has(f.rule)) continue
    const at = blame(f, index)
    // 跳动时挪开的是一片，量到的样式类每次不一样；算到组件为止。
    if (at.component && f.rule.endsWith('layout-shift')) at.cls = ''
    const key = [f.rule, at.component || at.cls ? `${at.component}.${at.cls}` : plain(`${f.what} ${f.where}`)].join('|')
    let cause = causes.get(key)
    if (!cause) causes.set(key, (cause = { key, rule: f.rule, ...at, panels: [], count: 0, sample: null }))
    cause.count += f.count ?? 1
    if (!cause.panels.includes(f.panel)) cause.panels.push(f.panel)
    cause.sample ??= { panel: f.panel, name: f.name, size: f.sizes[0], what: f.what, where: f.where, text: f.text }
  }
  for (const cause of causes.values()) {
    cause.panels.sort(byName)
    if (cause.rule === SHIFT) cause.unsteady = cause.panels.filter((panel) => !steady.has(panel))
  }
  return [...causes.values()].sort((a, b) => b.panels.length - a.panels.length || (a.key < b.key ? -1 : 1))
}

/** 误报登记：{ key, reason, panels? }。返回剩下的根因、被登记掉的、对不上任何根因的登记。 */
export function dropFalsePositives(causes, registered) {
  for (const entry of registered)
    if (!entry.key || !(entry.reason?.trim().length >= 10))
      throw new Error(`误报登记要写 key 和理由（至少 10 个字）：${JSON.stringify(entry)}`)
  const used = new Set()
  const kept = []
  for (const cause of causes) {
    const hits = registered.filter((entry) => entry.key === cause.key)
    for (const hit of hits) used.add(hit)
    const waived = (panel) => hits.some((entry) => !entry.panels || entry.panels.includes(panel))
    const panels = cause.panels.filter((panel) => !waived(panel))
    if (panels.length) kept.push({ ...cause, panels })
  }
  return { kept, stale: registered.filter((entry) => !used.has(entry)) }
}

export const toPairs = (causes) => Object.fromEntries(causes.map((c) => [c.key, c.panels]))

/** 已知清单（基线、主线最近一次）里没有的：整个根因是新的，或老根因蔓延到了新面板。 */
export function newProblems(causes, ...known) {
  const old = (c, panel) => c.unsteady?.includes(panel) || known.some((list) => knows(list, c.key, panel))
  return causes
    .map((c) => ({ ...c, panels: c.panels.filter((panel) => !old(c, panel)) }))
    .filter((c) => c.panels.length)
}

/** 一条规则是哪项检查报的。 */
export function checkOf(rule) {
  if (rule === 'page-error' || rule === 'console-error') return 'console'
  if (rule === 'dead-button' || rule === 'unclickable') return 'dead-buttons'
  if (rule === 'half-empty' || rule === 'bare-empty') return 'worst-empty'
  const prefix = [
    'axe',
    'a11y',
    'keyboard',
    'interrupt',
    'skeleton',
    'style-cost',
    'delayed-layout-shift',
    'layout-shift',
    'theme',
    'visual-quality',
    'slow',
    'reconnect',
  ]
  return prefix.find((name) => rule.startsWith(name)) ?? 'measure'
}

/** 一组规则要靠哪几项检查才算查过；没写的就是同名那一项。 */
const COVERED_BY = {
  a11y: ['a11y-accessible-name', 'a11y-role-match'],
  console: ['measure'],
  keyboard: ['keyboard-walk'],
  measure: ['measure', 'worst-long', 'worst-one', 'worst-empty'],
  skeleton: ['skeleton-match'],
  theme: ['themes'],
}

/** 报这条规则的检查这次跑了没有：单独跑的检查没跑，登记的误报对不上是正常的。 */
export const ranFor = (rule, checks) => (COVERED_BY[checkOf(rule)] ?? [checkOf(rule)]).some((c) => checks.includes(c))

/** 这次这个面板上，报这条规则的检查真查过没有：打不开、白屏，或那项检查一个对象都没查到，都不算查过。 */
export function coverageCheck({ inventory, findings, metrics }) {
  const failed = new Set(findings.filter((f) => UNMEASURED.has(f.rule)).map((f) => f.panel))
  const shown = new Set(
    inventory.filter((row) => row.opened && !row.blank.length && !failed.has(row.panel)).map((row) => row.panel),
  )
  const now = coverageOf(metrics)
  return (rule, panel) => {
    const group = checkOf(rule)
    return shown.has(panel) && (COVERED_BY[group] ?? [group]).every((check) => now[check]?.includes(panel))
  }
}

/**
 * 基线只减不增：旧基线里这次还在的留下，其余去掉；covered 说没查过的原样留着（没测到不等于修好了）。
 * 只有新接上的检查（old.checks 里没有的）才把现有问题记进来，记过一次以后同样只减。
 */
export function shrinkBaseline(old, causes, covered) {
  const now = toPairs(causes)
  const left = {}
  for (const [key, panels] of Object.entries(old?.causes ?? {})) {
    const still = panels.filter((panel) => !covered(key.split('|')[0], panel) || knows(now, key, panel))
    if (still.length) left[key] = still
  }
  const known = new Set(old?.checks ?? [])
  for (const c of causes) if (!known.has(checkOf(c.rule))) left[c.key] = c.panels
  return { checks: CHECK_GROUPS, causes: sortKeys(left) }
}
const sortKeys = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1)))

/** 每条检查真查到了东西的面板。 */
export function coverageOf(metrics) {
  const coverage = {}
  for (const m of metrics) if (m.checked > 0) (coverage[m.check] ??= new Set()).add(m.panel)
  return Object.fromEntries(Object.entries(coverage).map(([check, panels]) => [check, [...panels].sort(byName)]))
}

/**
 * 没测到的，一条都不能当通过：面板没跑完、白屏、打不开；某条检查一个对象都没查到；以前查得到的面板这次查不到。
 */
export function unmeasured({ expected, inventory, findings, metrics, checks, before = {} }) {
  const out = []
  const seen = new Map(inventory.map((row) => [row.panel, row]))
  if (expected.length === 0) out.push('一个面板都没查')
  for (const panel of expected) {
    const row = seen.get(panel)
    if (!row) out.push(`${panel}：没跑完，没有结果`)
    else if (row.opened === 0) out.push(`${panel}：打不开`)
    else if (row.blank.length) out.push(`${panel}：白屏（${row.blank.join('、')}）`)
  }
  for (const f of findings)
    if (f.rule === 'no-open' && seen.get(f.panel)?.opened)
      out.push(`${f.panel}：${f.sizes.join('、')} 打不开，${f.what}`)
  const now = coverageOf(metrics)
  for (const check of checks) {
    const known = before[check]
    if (known) {
      const lost = expected.filter((p) => seen.has(p) && known.includes(p) && !now[check]?.includes(p))
      if (lost.length) out.push(`${check}：以前查得到，这次一个对象都没查到：${lost.join('、')}`)
    } else if (expected.length && !now[check]) out.push(`${check}：所有面板加起来一个对象都没查到`)
  }
  return out
}
