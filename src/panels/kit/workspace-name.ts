// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 新建工作区的默认名（#1506，规格 #1460 实现决定 7）：不在创建时按当时的语言写死，存「这是自动起的名字」的标记，显示时再翻；
// 用户改过名（renameWorkspace 去掉标记）的照用户写的显示。三种自动名：新建的「工作区 N」、克隆的「<原名> 副本」、导入的「<原名> 导入」，
// 克隆和导入的原名本身也可能是自动名，所以标记是递归的。文案归「新建数据的名字」一类（context newdata），受设置里「新建数据的名字」开关管。
// 存档里的 name 仍写创建时那种语言的文字：它是标记读不出来（旧存档、被改坏）时的兜底，也是日志、Agent 读回的名字。

/** 有名字的工作区里和命名有关的两个字段。 */
type Named = { name: string; autoName?: AutoName }

export type AutoName = { kind: 'tab'; n: number } | { kind: 'copy' | 'import'; of: AutoName | string }

/** 嵌套最多几层：再深就不存标记，名字按文字写死（避免存档里无限嵌套）。 */
const MAX_DEPTH = 4
const MAX_BASE = 61

const depth = (auto: AutoName): number =>
  typeof auto === 'string' || auto.kind === 'tab' ? 1 : 1 + depth(auto.of as AutoName)

/** 标记 → 当前语言的名字（调用时取当时的语言）。 */
export function autoNameText(auto: AutoName): string {
  if (auto.kind === 'tab') {
    const n = auto.n
    return t({ message: `工作区 ${n}`, context: 'newdata' })
  }
  const base = (typeof auto.of === 'string' ? auto.of : autoNameText(auto.of)).slice(0, MAX_BASE)
  return auto.kind === 'copy'
    ? t({ message: `${base} 副本`, context: 'newdata' })
    : t({ message: `${base} 导入`, context: 'newdata' })
}

/** 带标记的名字：存档里写的 name 是创建时的文字，标记留给显示时再翻。 */
export const autoNamed = (auto: AutoName): { name: string; autoName: AutoName } => ({
  name: autoNameText(auto),
  autoName: auto,
})

/**
 * 克隆或导入时新工作区的名字：原名是自动名就跟着原名的标记，是用户写的就按文字。
 * 嵌套太深的不存标记，名字按文字写死。
 */
export function derivedNamed(kind: 'copy' | 'import', source: Named): { name: string; autoName?: AutoName } {
  const auto: AutoName = { kind, of: source.autoName ?? source.name }
  return depth(auto) <= MAX_DEPTH ? autoNamed(auto) : { name: autoNameText({ kind, of: workspaceName(source) }) }
}

/** 界面上显示的工作区名：有自动名标记就按当前语言翻，否则就是存的名字。 */
export const workspaceName = (workspace: Named): string =>
  workspace.autoName ? autoNameText(workspace.autoName) : workspace.name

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
