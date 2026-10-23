// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 指标脚本的定义（决策记录 0036）：一段 AssemblyScript 源码 + 一份声明。声明说画什么（叠主图还是副图、每个输出槽画成什么、什么颜色），
// 代码只往槽里写数。先校验声明，校验不过不编译。纯函数。

/** 指标脚本图层的 ref：定义文本存在图层的 script 上（图表面板与对话里的脚本卡共用）。 */
export const SCRIPT_REF = 'script'

export const OUTPUT_KINDS = ['line', 'step', 'histogram', 'columns', 'circles', 'marker'] as const
export type OutputKind = (typeof OUTPUT_KINDS)[number]

export type ScriptOutput = { title: string; kind: OutputKind; color: string }

export type ScriptDefinition = {
  title: string
  /** 叠在主图上（价格坐标），否则开一格副图。 */
  overlay: boolean
  /** 第 i 个是 `out(i, 值)` 的那个槽。 */
  outputs: ScriptOutput[]
  source: string
}

export type ScriptCheck = { ok: true; definition: ScriptDefinition } | { ok: false; problems: string[] }

export const MAX_SCRIPT_CHARS = 32_000
export const MAX_OUTPUTS = 16
const MAX_TITLE = 64
// 颜色只收十六进制（#rgb、#rrggbb、#rrggbbaa），跟图表的系列色写法一致。
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i

const isTitle = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_TITLE

export function checkScript(value: unknown): ScriptCheck {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { ok: false, problems: [t`定义要是一个对象`] }
  const record = value as Record<string, unknown>
  const problems: string[] = []
  if (!isTitle(record.title)) problems.push(t`title 要是 1 到 ${MAX_TITLE} 个字的名字`)
  if (record.overlay !== undefined && typeof record.overlay !== 'boolean') problems.push(t`overlay 要是 true 或 false`)
  if (typeof record.source !== 'string' || record.source.trim() === '') problems.push(t`source 要是脚本的源码`)
  const outputs = Array.isArray(record.outputs) ? record.outputs : null
  if (!outputs || outputs.length === 0 || outputs.length > MAX_OUTPUTS)
    problems.push(t`outputs 要有 1 到 ${MAX_OUTPUTS} 个输出`)
  else
    outputs.forEach((output: unknown, index) => {
      const item = (typeof output === 'object' && output !== null ? output : {}) as Record<string, unknown>
      if (!isTitle(item.title)) problems.push(t`输出 ${index} 的 title 要是 1 到 ${MAX_TITLE} 个字的名字`)
      if (!OUTPUT_KINDS.includes(item.kind as OutputKind))
        problems.push(t`输出 ${index} 的 kind 只能是 ${OUTPUT_KINDS.join(', ')}`)
      if (typeof item.color !== 'string' || !COLOR.test(item.color))
        problems.push(t`输出 ${index} 的 color 要是十六进制颜色（如 #e85a12）`)
    })
  if (problems.length > 0) return { ok: false, problems }
  return {
    ok: true,
    definition: {
      title: (record.title as string).trim(),
      overlay: record.overlay !== false,
      outputs: (outputs as Record<string, unknown>[]).map((item) => ({
        title: (item.title as string).trim(),
        kind: item.kind as OutputKind,
        color: item.color as string,
      })),
      source: record.source as string,
    },
  }
}

/** 存在图层上的是 JSON 文本。 */
export function parseScript(text: string): ScriptCheck {
  if (text.length > MAX_SCRIPT_CHARS) return { ok: false, problems: [t`定义太长（最多 ${MAX_SCRIPT_CHARS} 个字）`] }
  try {
    return checkScript(JSON.parse(text))
  } catch (error) {
    return { ok: false, problems: [t`不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`] }
  }
}
