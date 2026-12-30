// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, use, useEffect, useId, type RefObject } from 'react'
import type { TableRow } from '../table-rows'

// 品种详情的上一只 / 下一只接上分析工具里「一行一只票」的表（#2843，对齐表 TSP W16）：表把此刻屏幕上从上到下的品种顺序
// （分组折叠、按板数分层之后）报给宿主，宿主（panels/kit/analysis-body/table-sequence.ts）记到 kit/symbol/symbol-sequence.ts，名字写工具名。
// 表格件只管「我显示了哪些、什么顺序、哪一行被点了」；面板 id、联动组、工具名都在宿主那边，所以分析层不碰面板。
// 没有宿主（单测、Agent 的预览）就不报，表照常画。
// 思路参照 TSP 的列表导航（tick-stock-panel，MIT，提交 ee36b0f，frontend/src/lib/useListNav.ts、components/StockPreviewDialogContent.tsx，
// 2026-12-15 读）：详情按来源列表的当前顺序前后切。TSP 由打开详情的那张表把整张列表传给详情；我们的详情是联动组里的一个面板，
// 所以反过来由表报顺序，详情按联动组与当前品种去找（多张表都有这只时取最近点过的那张）。

/** 表报顺序要的几件事；对象在面板的一生里不变（effect 的依赖靠它不重跑）。 */
export type RowSequenceActions = {
  /** 这张表此刻显示的品种，从上到下。 */
  publish: (table: string, symbols: readonly string[]) => void
  /** 表卸掉了、或不再有能联动品种的行。 */
  retract: (table: string) => void
  /** 用户在这张表里点了一行：多张表都有当前品种时，详情跟它走。 */
  touch: (table: string) => void
}

/**
 * 个股预览（#2985）：从这张表的一行打开宿主的个股预览浮层，翻的是这张表此刻显示的顺序；anchor 是触发它的行（浮层从那里升起），
 * onReturn 在关掉时带回最后看的那只。宿主只对接了预览的工具给它（初版是「行情明细」）。
 */
export type RowPreview = {
  open: (table: string, symbol: string, anchor: Element | null, onReturn: (symbol: string) => void) => void
  /** 行上按哪个键打开（快捷键表里的 table.preview，写好的字，菜单行尾画它）；分析层不认快捷键表，由宿主给。 */
  shortcut?: string
  /** 这一下按键是不是打开预览。 */
  isKey: (event: {
    key: string
    code: string
    shiftKey: boolean
    altKey: boolean
    ctrlKey: boolean
    metaKey: boolean
  }) => boolean
}

export type RowSequenceHost = {
  readonly actions: RowSequenceActions
  /** 这个面板的表能不能打开个股预览；没有就不画预览的手势。 */
  readonly preview?: RowPreview
  /** 联动组此刻的品种：表里那一行标成「打开着的」（左边一道强调线，同自选）。 */
  readonly current: string | null
  /** 详情此刻跟着走的是这个面板里的哪张表（表的编号）；不是这个面板的表是 null。 */
  readonly source: string | null
}

export const RowSequenceContext = createContext<RowSequenceHost | null>(null)

/**
 * 一张分节的表此刻从上到下显示的品种：节按给的次序（按日分组、按板数分组的组，由调用方排好），节里的行已经排好、筛好；
 * 折起来的组没有行（GroupedTable 给的是只有组头的空节），所以不在里面；组尾淡的那一段（炸板、没接上的）照样在屏幕上，算进去。
 * 不联动品种的行（取不到编号）跳过。
 */
export function tableSymbols(
  sections: readonly { rows: readonly TableRow[] }[],
  symbolOf: (row: TableRow) => string | undefined,
): string[] {
  return sections.flatMap((section) => section.rows.flatMap((row) => symbolOf(row) ?? []))
}

/**
 * 表格件调：symbols 是此刻显示的品种（从上到下，可以有重复，宿主那边去重）；null 是这张表不联动品种，不报。
 * scope 与 selector 找「当前这一行」的元素：详情跟着这张表切换时，把它滚进视野（只滚纵向、只在看不全时滚，不平滑：
 * 行情表是高频刷新的面，不加装饰动效，docs/agents/ui-skills.md）。
 * 返回当前品种（不在这张表里是 null）与「点了这张表的一行」。
 */
export function useRowSequence(
  symbols: readonly string[] | null,
  scope: RefObject<HTMLElement | null>,
  selector: string,
  /** 当前那一行没挂着（长表只挂看得见的行）：叫表自己滚过去。 */
  bringIn?: (symbol: string) => void,
): {
  current: string | null
  touch: () => void
  /** 从这张表的一行打开个股预览（宿主没给就是 undefined）。 */
  preview?: Omit<RowPreview, 'open'> & {
    open: (symbol: string, anchor: Element | null, onReturn: (symbol: string) => void) => void
  }
} {
  const host = use(RowSequenceContext)
  const actions = host?.actions
  const table = useId()
  // 按内容比：行情每秒重画，数组每次都是新的，顺序没变就不重报。品种编号里没有换行。
  const key = symbols ? symbols.join('\n') : ''
  useEffect(() => {
    if (!actions) return
    if (key === '') actions.retract(table)
    else actions.publish(table, key.split('\n'))
  }, [actions, table, key])
  useEffect(() => () => actions?.retract(table), [actions, table])

  const current = host?.current != null && symbols?.includes(host.current) ? host.current : null
  const leading = host?.source === table
  useEffect(() => {
    if (!leading || current === null) return
    const row = scope.current?.querySelector<HTMLElement>(selector)
    if (row) revealRow(row)
    else bringIn?.(current)
    // 只在当前品种换了、或这张表成了详情跟着的那张时滚：行情重画不把用户滚开的表拉回来。
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- scope 与 selector 是固定的
  }, [current, leading])

  const preview = host?.preview
  return {
    current,
    touch: () => actions?.touch(table),
    ...(preview
      ? {
          preview: {
            ...preview,
            open: (symbol: string, anchor: Element | null, back: (symbol: string) => void) =>
              preview.open(table, symbol, anchor, back),
          },
        }
      : {}),
  }
}

/** 比这个还小的溢出不算能滚（像素）：fit 高度的表因为边框与取整常多出 1px，把它当滚动区会让行在格子里抖一下。 */
const MIN_OVERFLOW_PX = 2

/**
 * 把一行滚进视野，只滚纵向、只在看不全时滚：从最近的滚动区往外，每一层把它挪到刚好看得全（在上面看不全贴上沿、让开行上的 scroll-margin-top，
 * DataGrid 用它让开粘住的表头；在下面看不全贴下沿）。不用 scrollIntoView：它连横向也滚（宽表会被拉到行的左端），而且总要对齐。
 */
export function revealRow(row: HTMLElement): void {
  const margin = Number.parseFloat(getComputedStyle(row).scrollMarginTop) || 0
  for (let node = row.parentElement; node && node !== document.body; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    if (node.scrollHeight - node.clientHeight <= MIN_OVERFLOW_PX) continue
    const view = node.getBoundingClientRect()
    const box = row.getBoundingClientRect()
    const top = box.top - margin - view.top
    const bottom = box.bottom - (view.top + node.clientHeight)
    if (top < 0) node.scrollTop += top
    else if (bottom > 0) node.scrollTop += Math.min(bottom, top)
  }
}
