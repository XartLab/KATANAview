// SPDX-License-Identifier: AGPL-3.0-only

// 自选列表与分组的自动名标记（照工作区的 workspace-auto-name.ts，#1506）：新建的「自选」「列表 N」「分组 N」、复制的「<原名> 副本」。
// 不带 Lingui 宏：自选模型（watchlists.ts）要用它，而 Node 里的 e2e 直接加载模型。按当前语言翻成文字在 watchlist-name.ts。

/** 自动起的名字。复制的原名可能也是自动名，所以标记是递归的；原名是用户写的就存文字。 */
export type ListAutoName =
  | { kind: 'default' }
  /** 「已删除的品种」那张列表（watchlists.ts 的 DELETED_LIST_ID）。 */
  | { kind: 'deleted' }
  | { kind: 'list' | 'group'; n: number }
  | { kind: 'copy'; of: ListAutoName | string }
  /** 旗标列表的名字：跟颜色走（color 是 FLAG_COLORS 里的一种）。 */
  | { kind: 'flag'; color: string }

/** 嵌套最多几层：再深就不存标记，名字按文字写死（避免存档里无限嵌套）。 */
export const MAX_DEPTH = 4

const depth = (auto: ListAutoName): number =>
  auto.kind === 'copy' && typeof auto.of !== 'string' ? 1 + depth(auto.of) : 1

/** 复制时新名字的标记：原名是自动名就跟着它，是用户写的就按文字；嵌套太深的按文字写死。 */
export function copyAutoName(source: { name: string; autoName?: ListAutoName }): ListAutoName | undefined {
  const of = source.autoName ?? source.name
  const auto: ListAutoName = { kind: 'copy', of }
  if (typeof of === 'string') return auto
  return depth(auto) <= MAX_DEPTH ? auto : undefined
}

/** 存档里读出来的标记：形状不对的当没有（名字兜底），不拦整个存档。 */
export function decodeListAutoName(value: unknown, level = 1): ListAutoName | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || level > MAX_DEPTH) return undefined
  const raw = value as { kind?: unknown; n?: unknown; of?: unknown; color?: unknown }
  if (raw.kind === 'default') return { kind: 'default' }
  if (raw.kind === 'deleted') return { kind: 'deleted' }
  if (raw.kind === 'flag')
    return typeof raw.color === 'string' && raw.color !== '' && raw.color.length <= 16
      ? { kind: 'flag', color: raw.color }
      : undefined
  if (raw.kind === 'list' || raw.kind === 'group')
    return typeof raw.n === 'number' && Number.isInteger(raw.n) && raw.n >= 1 && raw.n <= 9999
      ? { kind: raw.kind, n: raw.n }
      : undefined
  if (raw.kind !== 'copy') return undefined
  if (typeof raw.of === 'string') return raw.of !== '' && raw.of.length <= 64 ? { kind: 'copy', of: raw.of } : undefined
  const inner = decodeListAutoName(raw.of, level + 1)
  return inner ? { kind: 'copy', of: inner } : undefined
}
