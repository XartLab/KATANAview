// SPDX-License-Identifier: AGPL-3.0-only

// 工作区自动名的标记（#1506，规格 #1460 实现决定 7）。不带 Lingui 宏：工作区模型（workspace/model.ts）要用它，
// 而浏览器测试在 Node 里直接加载模型，宏在那里展不开（scripts/e2e-node-macros.test.ts）。按当前语言翻成文字在 workspace-name.ts。

/** 有名字的工作区里和命名有关的两个字段。 */
export type Named = { name: string; autoName?: AutoName }

/** 自动起的名字：新建的「工作区 N」、克隆的「<原名> 副本」、导入的「<原名> 导入」；原名本身也可能是自动名，所以标记是递归的。 */
export type AutoName = { kind: 'tab'; n: number } | { kind: 'copy' | 'import'; of: AutoName | string }

/** 嵌套最多几层：再深就不存标记，名字按文字写死（避免存档里无限嵌套）。 */
export const MAX_DEPTH = 4
export const MAX_BASE = 61

const depth = (auto: AutoName): number =>
  typeof auto === 'string' || auto.kind === 'tab' ? 1 : 1 + depth(auto.of as AutoName)

/**
 * 存档里 name 写的兜底文字（不分语言，标记读不出来时才会显示）：界面、日志、Agent 读回的名字都经 workspaceName，不读它。
 */
function fallbackText(auto: AutoName): string {
  if (auto.kind === 'tab') return `Tab ${auto.n}`
  const base = typeof auto.of === 'string' ? auto.of : fallbackText(auto.of)
  return `${base.slice(0, MAX_BASE)} ${auto.kind === 'copy' ? 'copy' : 'import'}`
}

/** 带标记的名字。 */
export const autoNamed = (auto: AutoName): { name: string; autoName: AutoName } => ({
  name: fallbackText(auto),
  autoName: auto,
})

/**
 * 克隆或导入时新工作区的名字：原名是自动名就跟着原名的标记，是用户写的就按文字。
 * 嵌套太深的不存标记，名字按文字写死。
 */
export function derivedNamed(kind: 'copy' | 'import', source: Named): { name: string; autoName?: AutoName } {
  const auto: AutoName = { kind, of: source.autoName ?? source.name }
  return depth(auto) <= MAX_DEPTH ? autoNamed(auto) : { name: fallbackText({ kind, of: source.name }) }
}

/** 存档里读出来的标记：形状不对的当没有（名字兜底），不拦整个存档。 */
export function decodeAutoName(value: unknown, level = 1): AutoName | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || level > MAX_DEPTH) return undefined
  const raw = value as { kind?: unknown; n?: unknown; of?: unknown }
  if (raw.kind === 'tab')
    return typeof raw.n === 'number' && Number.isInteger(raw.n) && raw.n >= 1 && raw.n <= 9999
      ? { kind: 'tab', n: raw.n }
      : undefined
  if (raw.kind !== 'copy' && raw.kind !== 'import') return undefined
  if (typeof raw.of === 'string')
    return raw.of !== '' && raw.of.length <= 64 ? { kind: raw.kind, of: raw.of } : undefined
  const inner = decodeAutoName(raw.of, level + 1)
  return inner ? { kind: raw.kind, of: inner } : undefined
}
