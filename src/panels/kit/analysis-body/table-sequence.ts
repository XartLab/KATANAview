// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useMemo } from 'react'
import type { RowSequenceActions, RowSequenceHost } from '../../../analysis/adapters/row-sequence'
import type { LinkGroup } from '../../../ui/Led'
import { publishSequence, retractSequence, touchSequence, useSequencePosition } from '../symbol/symbol-sequence'

// 分析工具（单放的分析面板与看板的每一格）里的表报顺序的宿主（#2843，TSP W16）：表格件经 analysis/adapters/row-sequence.ts 报上来，
// 这里补上面板 id、联动组与名字（工具名，跟格子标题一致：「涨停池」），记进 kit/symbol/symbol-sequence.ts，详情的上一只 / 下一只就认得它。
// 一个面板里可以有几张表（看板的每一格、一份工具里的两张表），各用「面板 id#表的编号」记；规则照 publishSequence：
// 不在联动组里的不报，换了组或工具名改了（切语言）整批重报，表卸掉（关面板、换工具、换页签、格子移出看板）就撤回。

/** 面板 id 与表的编号之间的分隔：面板 id 是 nanoid 一类的字（不带 #），表的编号是 React 的 useId。 */
const SEPARATOR = '#'
export const tableKey = (panel: string, table: string): string => `${panel}${SEPARATOR}${table}`

export type TableSequence = RowSequenceActions & {
  /** 联动组或名字变了：记下新的，这个面板里报过的表按新的组与名字重报（组成了 null 就是全撤）；都没变什么也不做。 */
  configure: (group: LinkGroup | null, name: string) => void
}

/** 一个面板的报顺序。组与名字每次渲染都可能变，由 configure 跟上；没 configure 之前不在组里（不报）。 */
export function createTableSequence(panel: string): TableSequence {
  /** 这个面板里各张表最后报的顺序：换组、改名时拿它重报。 */
  const tables = new Map<string, readonly string[]>()
  let group: LinkGroup | null = null
  let name = ''
  const publish = (table: string, symbols: readonly string[]) =>
    publishSequence(tableKey(panel, table), group, name, symbols)
  return {
    publish: (table, symbols) => {
      tables.set(table, symbols)
      publish(table, symbols)
    },
    retract: (table) => {
      tables.delete(table)
      retractSequence(tableKey(panel, table))
    },
    touch: (table) => touchSequence(tableKey(panel, table)),
    configure: (nextGroup, nextName) => {
      if (nextGroup === group && nextName === name) return
      group = nextGroup
      name = nextName
      for (const [table, symbols] of tables) publish(table, symbols)
    },
  }
}

/** 分析工具的正文（AnalysisBody）用：给表格件的宿主（RowSequenceContext 的值）。 */
export function useTableSequence(
  panel: string,
  group: LinkGroup | null,
  name: string,
  symbol: string | null,
): RowSequenceHost {
  const actions = useMemo(() => createTableSequence(panel), [panel])
  // 布局 effect 先于表格件的普通 effect（父的布局 effect 在所有普通 effect 之前跑）：表第一次报的时候组与名字已经是这一次的。
  useLayoutEffect(() => actions.configure(group, name), [actions, group, name])

  const position = useSequencePosition(group, symbol)
  const prefix = tableKey(panel, '')
  const source = position?.panel.startsWith(prefix) ? position.panel.slice(prefix.length) : null
  return useMemo(() => ({ actions, current: symbol, source }), [actions, symbol, source])
}
