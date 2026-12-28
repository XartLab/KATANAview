// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useMemo } from 'react'
import type { RowPreview, RowSequenceActions, RowSequenceHost } from '../../../analysis/adapters/row-sequence'
import type { LinkGroup } from '../../../ui/Led'
import { hotkeyKeys, keysText, matchHotkey } from '../../../hotkeys/match'
import { originOf, type StockPreview } from '../symbol/stock-preview'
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
  /** 从一张表的一行打开个股预览（#2985）：翻这张表最后报的顺序，名字写工具名。 */
  openPreview: RowPreview['open']
}

/** 表格里打开个股预览的键（快捷键表 table.preview）：分析层不认快捷键表，这里替它认。 */
const ROW_PREVIEW_KEYS: Omit<RowPreview, 'open'> = {
  get shortcut() {
    const keys = hotkeyKeys('table.preview')
    return keys ? keysText(keys) : undefined
  },
  isKey: (event) => matchHotkey(event, ['table']) === 'table.preview',
}

/**
 * 接了个股预览的分析工具（#2985）：初版只有「行情明细」（对齐卡定的两个入口之一，另一个是自选）；别的 A 股表（涨停池、连板梯队、龙虎榜……）
 * 加进来就有同样的手势，逐个接、逐个验。
 */
export const PREVIEW_TOOLS: ReadonlySet<string> = new Set(['cn-quotes'])

/**
 * 一个面板的报顺序。组与名字每次渲染都可能变，由 configure 跟上；没 configure 之前不在组里（不报）。
 * preview 给了：表报的顺序也跟到个股预览上（浮层开着、来源是这张表时按代码重新定位）。
 */
export function createTableSequence(panel: string, preview?: StockPreview): TableSequence {
  /** 这个面板里各张表最后报的顺序：换组、改名时拿它重报。 */
  const tables = new Map<string, readonly string[]>()
  let group: LinkGroup | null = null
  let name = ''
  const publish = (table: string, symbols: readonly string[]) => {
    publishSequence(tableKey(panel, table), group, name, symbols)
    preview?.update(tableKey(panel, table), symbols)
  }
  return {
    publish: (table, symbols) => {
      tables.set(table, symbols)
      publish(table, symbols)
    },
    retract: (table) => {
      tables.delete(table)
      retractSequence(tableKey(panel, table))
      // 表空了或卸掉了：开着的个股预览停在这一只，序号与前后邻居不能还是旧表的。
      preview?.update(tableKey(panel, table), [])
    },
    touch: (table) => touchSequence(tableKey(panel, table)),
    configure: (nextGroup, nextName) => {
      if (nextGroup === group && nextName === name) return
      group = nextGroup
      name = nextName
      for (const [table, symbols] of tables) publish(table, symbols)
    },
    openPreview: (table, symbol, anchor, onReturn) => {
      // 能点到行的表一定报过顺序。
      const symbols = tables.get(table)
      if (!symbols) return
      preview?.open({
        symbol,
        symbols,
        name,
        source: tableKey(panel, table),
        widget: panel,
        linked: group !== null,
        origin: originOf(anchor),
        onReturn,
      })
    },
  }
}

/** 分析工具的正文（AnalysisBody）用：给表格件的宿主（RowSequenceContext 的值）。 */
export function useTableSequence(
  panel: string,
  group: LinkGroup | null,
  name: string,
  symbol: string | null,
  /** 接个股预览的宿主（PanelHost.stockPreview）；不给是这个工具不接预览。 */
  preview?: StockPreview,
): RowSequenceHost {
  const actions = useMemo(() => createTableSequence(panel, preview), [panel, preview])
  // 布局 effect 先于表格件的普通 effect（父的布局 effect 在所有普通 effect 之前跑）：表第一次报的时候组与名字已经是这一次的。
  useLayoutEffect(() => actions.configure(group, name), [actions, group, name])

  const position = useSequencePosition(group, symbol)
  const prefix = tableKey(panel, '')
  const source = position?.panel.startsWith(prefix) ? position.panel.slice(prefix.length) : null
  return useMemo(
    () => ({
      actions,
      current: symbol,
      source,
      ...(preview
        ? { preview: { open: actions.openPreview, isKey: ROW_PREVIEW_KEYS.isKey, shortcut: ROW_PREVIEW_KEYS.shortcut } }
        : {}),
    }),
    [actions, symbol, source, preview],
  )
}
