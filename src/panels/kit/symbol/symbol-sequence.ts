// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { LinkGroup } from '../../../ui/Led'

// 品种详情的「上一只 / 下一只」（#2720，对齐表 TSP W16）：顺序取来源列表（自选）此刻显示的顺序（按列排序、分组折叠、筛选之后的那一串）。
// 来源列表把它显示的品种按顺序报到这里（按面板 id 记，带联动组），详情按自己的联动组与当前品种找到所在的那张列表、算第几只。
// 面板之间不互相引用（.dependency-cruiser.cjs），共用的放 kit；这里只是看得见的顺序（界面状态），不进面板设置、不存档。
// 换品种本身照旧走详情面板自己的 ctx.dispatch({ type: 'symbol' })（controller.panelAction），同组的面板跟着换，这里不改任何面板。
// 思路参照 TSP 个股预览的上一只 / 下一只（tick-stock-panel，MIT，提交 51f0929，frontend/src/lib/useListNav.ts 与 components/NavPager.tsx：
// 按所在列表的当前顺序前后切，显示「n / N」，焦点在输入框里时不切；2026-12-06 读）。TSP 首尾循环、用左右方向键，
// 我们照 #2720 的实现决定到头停住、用 [ 与 ]（方向键在详情里留给滚动），按我们的面板与联动组重写。
// 看板里的 A 股表（#2843）也经这里报：一张表一份，panel 写「面板 id#表的编号」（analysis-body/table-sequence.ts）；名字是工具名（「涨停池」）。
// 同一只票在一张表里出现几次（龙虎榜一只票几条上榜理由、异动一只票几条）只留第一次：不然 ] 会在两次之间来回、走不到后面，计数也虚高。
// 去重的思路照 TSP 的 uniqueBy（tick-stock-panel，MIT，提交 ee36b0f，frontend/src/lib/listNav.ts，2026-12-15 读：按 key 去重、保留首次出现）。

export type SymbolSequence = {
  /** 报这张列表的面板 id（看板里的表是「面板 id#表的编号」）。 */
  readonly panel: string
  readonly group: LinkGroup
  /** 列表的名字（「自选」「我的 A 股」），详情上写「自选「…」第 3 / 48 只」。 */
  readonly name: string
  readonly symbols: readonly string[]
}

/** 点过的列表按最近点击排在前面，其余按最近报到排序，避免异步加载的表抢走导航。 */
let sequences: readonly (SymbolSequence & { touched: boolean })[] = []
const listeners = new Set<() => void>()

const emit = () => {
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const sameSymbols = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((symbol, index) => symbol === b[index])

/** 去掉重复的品种，留第一次出现的位置（见文件头）。 */
export const uniqueSymbols = (symbols: readonly string[]): string[] => [...new Set(symbols)]

/** 来源列表报一声它此刻显示的顺序；不在联动组里（group 为 null）的不报（详情跟不到它）。顺序没变不通知。 */
export function publishSequence(
  panel: string,
  group: LinkGroup | null,
  name: string,
  symbols: readonly string[],
): void {
  const before = sequences.find((item) => item.panel === panel)
  if (group === null) return retractSequence(panel)
  const unique = uniqueSymbols(symbols)
  if (before && before.group === group && before.name === name && sameSymbols(before.symbols, unique)) return
  if (before?.group === group) {
    sequences = sequences.map((item) => (item === before ? { ...item, name, symbols: unique } : item))
  } else {
    const others = sequences.filter((item) => item !== before)
    sequences = [
      ...others.filter((item) => item.touched),
      { panel, group, name, symbols: unique, touched: false },
      ...others.filter((item) => !item.touched),
    ]
  }
  emit()
}

/** 来源列表关掉了（或不再给顺序，例：合并行）。 */
export function retractSequence(panel: string): void {
  if (!sequences.some((item) => item.panel === panel)) return
  sequences = sequences.filter((item) => item.panel !== panel)
  emit()
}

/** 用户在这张列表里点了一行：它挪到最前面，同组几张列表都含这只品种时详情跟它走。 */
export function touchSequence(panel: string): void {
  const found = sequences.find((item) => item.panel === panel)
  if (!found || (sequences[0] === found && found.touched)) return
  sequences = [{ ...found, touched: true }, ...sequences.filter((item) => item !== found)]
  emit()
}

/** 详情上要的：在哪张列表里、第几只（从 0 数）、上一只与下一只（到头是 null，不循环）。 */
export type SequencePosition = {
  /** 详情此刻跟着走的是哪张列表（SymbolSequence.panel）：看板里那张表据此把当前这一行滚进视野。 */
  readonly panel: string
  readonly name: string
  readonly index: number
  readonly total: number
  readonly previous: string | null
  readonly next: string | null
}

/** 在这一组的列表里找当前品种：最近在用的那张优先；哪张都没有是 null。 */
export function sequencePosition(
  all: readonly SymbolSequence[],
  group: LinkGroup | null,
  symbol: string | null,
): SequencePosition | null {
  if (group === null || symbol === null) return null
  for (const sequence of all) {
    if (sequence.group !== group) continue
    const index = sequence.symbols.indexOf(symbol)
    if (index < 0) continue
    return {
      panel: sequence.panel,
      name: sequence.name,
      index,
      total: sequence.symbols.length,
      previous: index > 0 ? sequence.symbols[index - 1] : null,
      next: index < sequence.symbols.length - 1 ? sequence.symbols[index + 1] : null,
    }
  }
  return null
}

/** 详情面板读：来源列表的顺序变了（重新排序、加减品种）位置跟着变。 */
export function useSequencePosition(group: LinkGroup | null, symbol: string | null): SequencePosition | null {
  const all = useSyncExternalStore(
    subscribe,
    () => sequences,
    () => sequences,
  )
  return sequencePosition(all, group, symbol)
}
