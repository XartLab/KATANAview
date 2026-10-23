// SPDX-License-Identifier: AGPL-3.0-only
import { parseDefinition, type AnalysisDefinition, type DefinitionCheck } from './definition'
import { parseScript, type ScriptCheck } from './script/definition'

// Agent 在回复里交出的分析工具（#182、决策记录 0011）：一个 ```a2ui 代码块，内容是一份定义的 JSON。
// 照聊天里交代码、交 Artifact 的通行做法用代码块：任何 Agent 都写得出，不用改 OpenAlice 的协议。纯函数。
// - 回复按代码块切成几段：字照旧画，工具画成卡片（先校验，不合规的说原因）。
// - 正在写、代码块还没收口的那一段先当「正在写」，不把半截 JSON 露出来。
// 指标脚本（决策记录 0036）同样用代码块交：```katana-script，内容是脚本的定义（声明 + AssemblyScript 源码），画成脚本卡，人点「加到图上」。

export const TOOL_FENCE = 'a2ui'
export const SCRIPT_FENCE = 'katana-script'

export type ReplySegment =
  | { kind: 'text'; text: string }
  /** source：代码块里的原文；check：校验的结果。 */
  | { kind: 'tool'; source: string; check: DefinitionCheck }
  | { kind: 'script'; source: string; check: ScriptCheck }
  /** 代码块开了头还没收口（Agent 正在写）；of：写的是分析工具还是指标脚本。 */
  | { kind: 'writing'; of: 'tool' | 'script' }

const OPEN = new RegExp('^```(' + TOOL_FENCE + '|' + SCRIPT_FENCE + ')[ \\t]*$', 'm')
const CLOSE = /^```[ \t]*$/m

export function splitReply(text: string): ReplySegment[] {
  const out: ReplySegment[] = []
  const pushText = (part: string) => {
    if (part.trim()) out.push({ kind: 'text', text: part })
  }
  let rest = text
  for (;;) {
    const open = OPEN.exec(rest)
    if (!open) break
    pushText(rest.slice(0, open.index))
    const script = open[1] === SCRIPT_FENCE
    const body = rest.slice(open.index + open[0].length)
    const close = CLOSE.exec(body)
    if (!close) {
      out.push({ kind: 'writing', of: script ? 'script' : 'tool' })
      return out
    }
    const source = body.slice(0, close.index).trim()
    out.push(
      script
        ? { kind: 'script', source, check: parseScript(source) }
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
    if (typeof record.call === 'string' && typeof record.args === 'object' && record.args !== null) {
      for (const [arg, given] of Object.entries(record.args as Record<string, unknown>)) {
        const literal =
          typeof given === 'string' || typeof given === 'number' || typeof given === 'boolean'
            ? String(given)
            : Array.isArray(given) && given.every((item) => typeof item === 'string' || typeof item === 'number')
              ? given.join(', ')
              : null
        const key = `${record.call}.${arg}=${literal}`
        if (literal !== null && !seen.has(key)) {
          seen.add(key)
          out.push({ call: record.call, arg, value: literal })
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
      if (typeof record.call === 'string') names.add(record.call)
      for (const item of Object.values(record)) walk(item)
    }
  }
  walk(definition.components)
  return [...names]
}
