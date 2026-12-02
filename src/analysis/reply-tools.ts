// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这里的话是校验出的原因，跟定义的校验同一类（definition.ts）：写给 Agent 和作者看，不随界面语言变 */
import { callName } from './binding'
import type { CitedSource } from './cite-source'
import { hasUrl, parseDefinition, type AnalysisDefinition, type DefinitionCheck } from './definition'
import { parseScript, type ScriptCheck } from './script/definition'
import { BRIEF_FENCE } from './brief/doc'

// Agent 在回复里交出的分析工具（#182、决策记录 0011）：一个 ```a2ui 代码块，内容是一份定义的 JSON。
// 照聊天里交代码、交 Artifact 的通行做法用代码块：任何 Agent 都写得出，不用改 OpenAlice 的协议。纯函数。
// - 回复按代码块切成几段：字照旧画，工具画成卡片（先校验，不合规的说原因）。
// - 正在写、代码块还没收口的那一段先当「正在写」，不把半截 JSON 露出来。
// 指标脚本（决策记录 0036）同样用代码块交：```katana-script，内容是脚本的定义（声明 + AssemblyScript 源码），画成脚本卡，人点「加到图上」。
// A 股看板的稿（#1802）用 ```katana-brief：对话里只画一张结果小卡，稿由稿件库认、自动落进看板的格子当草稿（brief/doc.ts）。

export const TOOL_FENCE = 'a2ui'
export const SCRIPT_FENCE = 'katana-script'

export type ReplySegment =
  | { kind: 'text'; text: string }
  /** source：代码块里的原文；check：校验的结果。 */
  | { kind: 'tool'; source: string; check: DefinitionCheck }
  | { kind: 'script'; source: string; check: ScriptCheck }
  /** 稿（#1802）：原文交给稿件库认，这里不校验。index 是这条回复里第几个稿（同一份回复只收一次，按它认）。 */
  | { kind: 'brief'; source: string; index: number }
  /** 代码块开了头还没收口（Agent 正在写）；of：写的是分析工具、指标脚本还是稿。 */
  | { kind: 'writing'; of: 'tool' | 'script' | 'brief' }

const OPEN = new RegExp('^```(' + TOOL_FENCE + '|' + SCRIPT_FENCE + '|' + BRIEF_FENCE + ')[ \\t]*$', 'm')
const CLOSE = /^```[ \t]*$/m

export function splitReply(text: string): ReplySegment[] {
  const out: ReplySegment[] = []
  const pushText = (part: string) => {
    if (part.trim()) out.push({ kind: 'text', text: part })
  }
  let rest = text
  let briefs = 0
  for (;;) {
    const open = OPEN.exec(rest)
    if (!open) break
    pushText(rest.slice(0, open.index))
    const of = open[1] === SCRIPT_FENCE ? 'script' : open[1] === BRIEF_FENCE ? 'brief' : 'tool'
    const body = rest.slice(open.index + open[0].length)
    const close = CLOSE.exec(body)
    if (!close) {
      out.push({ kind: 'writing', of })
      return out
    }
    const source = body.slice(0, close.index).trim()
    out.push(
      of === 'script'
        ? { kind: 'script', source, check: parseScript(source) }
        : of === 'brief'
          ? { kind: 'brief', source, index: briefs++ }
          : { kind: 'tool', source, check: parseDefinition(source) },
    )
    rest = body.slice(close.index + close[0].length)
  }
  pushText(rest)
  return out
}

/** Agent 写进函数参数里的字面量（品种、周期、阈值）：卡片上列出来，让人看清哪些是 Agent 给的（决策记录 0011）。 */
export function agentParams(definition: AnalysisDefinition): { call: string; arg: string; value: string }[] {
  const out: { call: string; arg: string; value: string }[] = []
  const seen = new Set<string>()
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (typeof value !== 'object' || value === null) return
    const record = value as Record<string, unknown>
<<<<<<< HEAD
    if (typeof record['@call'] === 'string' && typeof record.args === 'object' && record.args !== null) {
=======
    const name = callName(record)
    if (name !== undefined && typeof record.args === 'object' && record.args !== null) {
>>>>>>> origin/main
      for (const [arg, given] of Object.entries(record.args as Record<string, unknown>)) {
        const literal =
          typeof given === 'string' || typeof given === 'number' || typeof given === 'boolean'
            ? String(given)
            : Array.isArray(given) && given.every((item) => typeof item === 'string' || typeof item === 'number')
              ? given.join(', ')
              : null
<<<<<<< HEAD
        const key = `${record['@call']}.${arg}=${literal}`
        if (literal !== null && !seen.has(key)) {
          seen.add(key)
          out.push({ call: record['@call'], arg, value: literal })
=======
        const key = `${name}.${arg}=${literal}`
        if (literal !== null && !seen.has(key)) {
          seen.add(key)
          out.push({ call: name, arg, value: literal })
>>>>>>> origin/main
        }
      }
    }
    for (const item of Object.values(record)) walk(item)
  }
  walk(definition.components)
  return out
}

/** 定义里调了哪些平台函数（去重，按出现的先后）。 */
export function usedFunctions(definition: AnalysisDefinition): string[] {
  const names = new Set<string>()
  const walk = (value: unknown) => {
    if (Array.isArray(value)) for (const item of value) walk(item)
    else if (typeof value === 'object' && value !== null) {
      const record = value as Record<string, unknown>
<<<<<<< HEAD
      if (typeof record['@call'] === 'string') names.add(record['@call'])
=======
      const name = callName(record)
      if (name !== undefined) names.add(name)
>>>>>>> origin/main
      for (const item of Object.values(record)) walk(item)
    }
  }
  walk(definition.components)
  return [...names]
}

// 回复里的来源脚注（#1069）：话里数的后面写 [^dataset:cn.limitUp] 或 [^external:某财经早报]，画成来源角标（Cite）。
// - 数据集 id 要是已连接的服务提供的数据集；不认识的不画，报一条原因（跟坏工具定义一样报进校验）。
// - external 只写标题和出处文字，标题里有网址的不画、报原因：不放链接（决策记录 0011）。
// - 相邻的几个脚注合成一枚角标（写第一个的名字加 +N）。代码块和行内代码里的不算。
// 纯函数：认数据集靠调用方给的 lookup（ui 与 analysis 不认识连接）。

const FOOTNOTE = /\[\^(dataset|external):([^\]\n]*)\]/
/** 一串紧挨着的脚注（中间只隔空白）。 */
const RUN = /(?:\[\^(?:dataset|external):[^\]\n]*\][ \t]*)+/g
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/
const DATASET_ID = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/

/** 一篇文字里最多画几枚角标：再多是在刷屏。 */
export const MAX_FOOTNOTE_CITES = 30
/** 外部来源的标题最长多少字。 */
export const MAX_EXTERNAL_TITLE = 80
/** 占位符：私有区的两个字符夹一个序号，Markdown 渲染时换成角标的位置。输入里原有的这两个字符先去掉。 */
export const SLOT_OPEN = '\uE000'
export const SLOT_CLOSE = '\uE001'

export type Footnotes = {
  /** 脚注换成了占位符的文字。 */
  text: string
  /** 按占位符序号排的角标来源（一个占位符一组）。 */
  cites: CitedSource[][]
  /** 没画出来的脚注和原因。 */
  problems: string[]
}

export function extractFootnotes(text: string, dataset: (id: string) => CitedSource | null): Footnotes {
  const cites: CitedSource[][] = []
  const problems: string[] = []
  const clean = text.replaceAll(SLOT_OPEN, '').replaceAll(SLOT_CLOSE, '')
  const replace = (part: string) =>
    part.replace(RUN, (run) => {
      const sources: CitedSource[] = []
      for (const token of run.match(new RegExp(FOOTNOTE.source, 'g')) ?? []) {
        const [, kind, raw] = FOOTNOTE.exec(token)!
        const value = raw.trim()
        if (kind === 'dataset') {
          const found = DATASET_ID.test(value) ? dataset(value) : null
          if (found) sources.push(found)
          else problems.push(`脚注 ${token} 没有画：不是已连接的服务提供的数据集`)
        } else if (!value) problems.push(`脚注 ${token} 没有画：外部来源要写标题`)
        else if (hasUrl(value)) problems.push(`脚注 ${token} 没有画：标题里有网址，来源只写标题，不放链接`)
        else if (value.length > MAX_EXTERNAL_TITLE)
          problems.push(`脚注 ${token} 没有画：标题太长（超过 ${MAX_EXTERNAL_TITLE} 个字）`)
        else sources.push({ kind: 'external', id: value, name: value, params: {} })
      }
      if (sources.length === 0) return ''
      if (cites.length >= MAX_FOOTNOTE_CITES) {
        problems.push(`脚注太多：只画前 ${MAX_FOOTNOTE_CITES} 枚`)
        return ''
      }
      cites.push(sources)
      return `${SLOT_OPEN}${cites.length - 1}${SLOT_CLOSE}`
    })
  // split 带捕获组：奇数位是代码，原样留着。
  const out = clean
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : replace(part)))
    .join('')
  return { text: out, cites, problems }
}
