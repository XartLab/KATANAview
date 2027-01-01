// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  useDeferredValue,
} from 'react'
import { useContainerWidth, type Layout } from 'react-grid-layout'
import {
  applyBoardAction,
  BOARD_COLS,
  boardText,
  isAshareBoard,
  readBoard,
  regionOf,
  tileMinSize,
  type BoardAction,
} from '../../analysis/board'
import { latestDataDay } from '../../analysis/board-clock'
import { clockPageId } from '../../analysis/cn-phase'
import { now as clockNow } from '../../connections/clock'
import { useNow } from '../../ui/use-now'
import { TableDensityContext } from '../../analysis/adapters/density'
import { toolSize } from '../../analysis/tool-meta'
import { activeTool } from '../../analysis/tools'
import { openSourceIds } from '../../connections/connect/connection'
import { datasetProvider } from '../../connections/sources/sources'
import { Button } from '../../ui/Button'
import { ashareUpDown } from '../../styles/appearance'
import { UpDownContext } from '../../analysis/adapters/board-cell'
import { SymbolThemeContext } from '../../analysis/adapters/theme-icon'
import { themesBySymbol } from '@katanaview/market/cn-themes'
import { usePanelHost } from '../kit/host'
import { useSelector } from '@tanstack/react-store'
import { renderProblem } from '../../i18n/problem'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { setBoardUi, useBoardUi } from './board-ui'
import { fitBoard } from './board-fit'
import { BoardLibrary } from './BoardLibrary'
import { BoardUpdate } from './BoardUpdate'
import { boardToolName } from './board-tool-name'
import { BoardPage } from './BoardPage'
import { keepPages, type KeptPage } from './board-keep'
import { defaultStock } from '../../analysis/stock-rail-model'
import { usePageMotion, useZoomMotion } from '../../ui/board-motion'
import { PicksStrip } from './PicksStrip'
import { StockRail } from './StockRail'
import { ThemeStrip } from './ThemeStrip'
import { useClockBoard } from './use-clock-board'
import { useDeskPicks } from './use-desk-picks'
import { useThemeFocus } from './use-theme-focus'
import type { TileThemes } from './use-tile-theme'
import 'react-grid-layout/css/styles.css'
import '../../styles/board.css'
import '../../styles/theme-focus.css'

// 看板的正文（#782，用户 2026-11-11 定「组件网格」方向）：一张 40 列的网格填满面板，每格一份分析工具。
// 布局存在面板的 board 设置里（analysis/board.ts），改布局跟改别的设置一样走 ctx.dispatch：跟着工作区存、能撤销、进 Agent 日志。
//
// 网格用 react-grid-layout（MIT）：编辑布局时拖格头换位置、拖右边与下边改大小，格子互不重叠、往上靠拢。
// 接法照 zadescoxp/order-flow-screener 的 components/GridWorkspace.tsx（Apache-2.0，2026-11-12 读；用户 2026-11-12：
// 「把参照仓库的网格工作区搬进看板」）：量容器的宽高、行高按一屏的行数分匀、只在编辑时开拖动与改大小、往上靠拢、
// 只在编辑时才把网格报回来的布局存下去。跟它不一样的地方：我们是 40 列、格子之间默认没有缝（一整块台面用细线分格）；「盘前盘中盘后」一格一框、留 4px 的缝（#3124，用户照样例定）。
// 面板窄了、矮了怎么排见 board-fit.ts：窄了合并或堆叠，矮了行高有下限、放不下就上下滚动（#1801）。

/** 整屏联动（题材条、点题材整屏亮出它的票、股票栏）只有这张看板有。 */
const THEMED = 'cn-review'
/** 「盘前盘中盘后」格子之间和四边的缝（像素），照用户认可的样例。 */
const DESK_GAP = 4
/** 股票栏的宽（像素）：日 K 60 根一根约 4.6 像素，封板四项两列放得下；对得上 theme-focus.css 的 --kc-stock-rail。 */
const RAIL_PX = 300
/** 看板被推窄后至少还要这么宽（像素）。依据：#3124 要求 1257 宽的窗口里格子不能挤坏，看过图的最窄的宽就是它；再窄报头的数会被切掉。 */
const MIN_PUSHED_PX = 1257

/** 多久看一次留着的页过没过时（毫秒）：跟换页的钟一样，晚半分钟看不出来。 */
const KEEP_TICK_MS = 30_000

/** 自己要用 Esc 的地方：输入框、组件库、点开了下拉或弹层的按钮。 */
const OWN_ESCAPE = 'input, textarea, select, .kc-board-library, [aria-haspopup][aria-expanded="true"]'

/**
 * 拖格子时 react-draggable 往页头塞一条 `*::selection`，再给 body 换类名：拖起、放下各把整页样式重算一遍（实测一次约 90 毫秒）。
 * 它认这个 id，已经有了就不塞；拖的时候不选中字由 board.css 的 user-select 管。
 */
const DRAG_STYLE_ID = 'react-draggable-style-el'
function holdDragStyle() {
  if (document.getElementById(DRAG_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = DRAG_STYLE_ID
  document.head.append(style)
}

export function BoardBody({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const id = ctx.instance.id
  const ui = useBoardUi(id)
  const read = useMemo(() => readBoard(ctx.settings.board), [ctx.settings.board])
  const board = useClockBoard(read?.board ?? null, ctx.settings.tradeDate)
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  // 没选过涨跌颜色时，A 股看板这一块红涨绿跌（决策记录 0019）。
  const updown = useSelector(host.store, (state) => ashareUpDown(state.prefs.appearance.updownChoice))
  const tone = board && isAshareBoard(board) ? updown : undefined
  const [maximized, setMaximized] = useState<string | null>(null)
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true })
  const [height, setHeight] = useState(0)
  // 网格与股票栏一起占的宽：股票栏开着、把网格推窄时，网格自己量到的已经是推窄后的。
  const [stage, setStage] = useState(0)
  // 行高要按面板的高度分：量网格区的高，跟着面板大小变。
  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const measure = () => {
      setHeight(element.clientHeight)
      setStage(element.parentElement?.clientWidth ?? 0)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (element.parentElement) observer.observe(element.parentElement)
    measure()
    return () => observer.disconnect()
  }, [containerRef])
  // 各格的回调要稳定（格子的上下文按它 memo），所以读最新的布局与 dispatch 走 ref；在提交之后记下，不在渲染里写 ref。
  const latest = useRef({ board, dispatch: ctx.dispatch, edit: false })
  const act = useCallback((action: BoardAction) => {
    const current = latest.current.board
    if (!current) return
    const next = applyBoardAction(current, action)
    if (next !== current) latest.current.dispatch({ type: 'set', key: 'board', value: boardText(next) })
  }, [])
  // 网格每次重排都会报一遍布局（挂上、面板变宽、别的格子被挤开）；只有人在编辑布局时才存。
  const onLayoutChange = useCallback(
    (next: Layout) => {
      // 合并或堆叠时排出来的位置是算的，不是人摆的：不存（latest.current.edit 只在原布局下为真）。
      if (!latest.current.edit) return
      act({ type: 'layout', items: next.map(({ i, x, y, w, h }) => ({ id: i, x, y, w, h })) })
    },
    [act],
  )
  const themed = board?.preset === THEMED
  const gap = themed ? DESK_GAP : 0
  // 跟着面板大小排（board-fit.ts）：够宽是存着的布局；窄了合并成 20 列或堆成一列，只用来显示，不存、不能拖。
  const fit = useMemo(() => (board ? fitBoard(board, width, height, gap) : null), [board, width, height, gap])
  const editable = ui.edit && fit?.mode === 'full'
  useLayoutEffect(() => {
    latest.current = { board, dispatch: ctx.dispatch, edit: editable }
  })
  useEffect(() => {
    if (editable) holdDragStyle()
  }, [editable])
  const layout: Layout = useMemo(() => {
    if (!board || !fit) return []
    const byId = new Map(board.tiles.map((tile) => [tile.id, tile]))
    return fit.places.map((place) => {
      const tile = byId.get(place.id)
      const min = tile && fit.mode === 'full' ? tileMinSize(tile) : { w: 1, h: 1 }
      return { i: place.id, x: place.x, y: place.y, w: place.w, h: place.h, minW: min.w, minH: min.h, maxW: fit.cols }
    })
  }, [board, fit])
  // 格号：按阅读顺序（先上后下、同一行先左后右）从 1 编，报头不带格头、不编号。
  const numbers = useMemo(() => {
    const ordered = (board?.tiles ?? [])
      .filter((tile) => regionOf(tile) !== 'masthead')
      .sort((a, b) => a.y - b.y || a.x - b.x)
    return new Map(ordered.map((tile, at) => [tile.id, at + 1]))
  }, [board])

  // 有格子要的数据集没有连接提供：看板顶上给一次入口（各格只写一行原因）。
  const lacking = (board?.tiles ?? []).flatMap((tile) =>
    [...activeTool(tile.tools[tile.active] ?? tile.tools[0], '', mine).datasets].filter(
      (id) => !datasetProvider(id, connections, choices),
    ),
  )
  const lackingAshare = lacking.some((id) => id.startsWith('cn.'))

  // 整屏联动（#3124）：选中的题材就是联动组的 sector 通道，跟着面板的设置走，换页、换日期都留着；名单按看的那天现认。
  const tradeDate = String(ctx.settings.tradeDate ?? '')
  const themes = useThemeFocus(String(ctx.settings.sector ?? ''), tradeDate, themed)
  const pickTheme = useCallback(
    (name: string) => void latest.current.dispatch({ type: 'set', key: 'sector', value: name }),
    [],
  )
  /** 股票栏是从哪儿点开的：关掉以后焦点还给它。 */
  const opener = useRef<HTMLElement | null>(null)
  const openStock = useCallback(
    (symbol: string) => {
      const from = document.activeElement
      // 栏里换另一只票时，还是还给最初那一行。
      if (from instanceof HTMLElement && !from.closest('.kc-stock-rail')) opener.current = from
      setBoardUi(id, { stock: symbol, railClosed: false })
    },
    [id],
  )
  const closeStock = useCallback(
    (railClosed: boolean) => {
      const from = document.activeElement
      const rail = from?.closest('.kc-stock-rail')
      // 焦点在栏里才动它；那一行已经不在表里了，就落在看板上，Esc 照样收得到。
      if (rail) {
        const row = opener.current?.isConnected ? opener.current : rail.closest<HTMLElement>('.kc-board')
        row?.focus({ preventScroll: true })
      }
      setBoardUi(id, { stock: null, ...(railClosed ? { railClosed } : {}) })
    },
    [id],
  )
  const picks = useDeskPicks()
  /** 从「今天盯的」那一排点开的：「主线」页也给它开股票栏。 */
  const [railFor, setRailFor] = useState<string | null>(null)
  const seeStock = (symbol: string) => {
    openStock(symbol)
    ctx.dispatch({ type: 'symbol', symbol })
  }
  const { focus, tables } = themes
  const tileThemes = useMemo<TileThemes | undefined>(
    () => (themed ? { focus, pick: pickTheme, onStock: openStock } : undefined),
    [themed, focus, pickTheme, openStock],
  )
  // 一只票是哪个题材（给图标用）：涨停原因里的第一个，那天没涨停的看前一个交易日的。
  const themeOf = useMemo(() => {
    if (!themed) return null
    const rows = (table: typeof tables.today) => (table.status === 'ready' ? table.rows : [])
    const known = themesBySymbol(rows(tables.today), rows(tables.previous))
    return (symbol: string) => known.get(symbol)?.[0]
  }, [themed, tables])
  // 窗口够宽：股票栏一直在右边，格子让出它的宽；没点过票时放板数最高的那只（选了题材就在它的票里找）。
  // 不够宽：点了票才出，盖在右边的格子上，别的格子不动。
  const roomy = stage - RAIL_PX >= MIN_PUSHED_PX
  const suggested = useMemo(() => defaultStock(tables.pools[0], focus), [tables, focus])
  const stock = !themed || ui.railClosed ? null : (ui.stock ?? (roomy ? (suggested?.symbol ?? null) : null))
  // 「主线」点开一只票就在它那一行里看，这时不再开右边那一栏。
  const inline = board?.tiles.some((tile) => tile.tools[tile.active] === 'cn-day-trails') ?? false
  const railed = stock !== null && (!inline || railFor === stock)
  const pushed = railed && roomy
  // 点题材、换股票：题材条和点中的记号先变，各格随后在过渡里分片重画，不把一帧卡住。
  const latestTiles = useMemo(
    () => ({ ctx, themes: tileThemes, stock: themed ? (stock ?? '') : null }),
    [ctx, tileThemes, themed, stock],
  )
  const lazy = useDeferredValue(latestTiles)
  // 看过的页留着（board-keep.ts）；渲染时对上，不靠 effect 晚一拍。
  const now = useNow(KEEP_TICK_MS, clockNow)
  const [kept, setKept] = useState<readonly KeptPage[]>([])
  const pages = keepPages(kept, {
    shown: board?.pages?.[board.page ?? 0]?.id ?? '',
    drawn: String(lazy.ctx.settings.tradeDate ?? ''),
    date: tradeDate,
    clock: `${latestDataDay(now)} ${clockPageId(now, tradeDate)}`,
    now,
  })
  if (pages !== kept) setKept(pages)
  usePageMotion(containerRef, board?.page ?? 0)
  const rememberPlace = useZoomMotion(containerRef, maximized)
  const maximize = useCallback(
    (tileId: string) => {
      // 放大的一格从网格顶上盖下来：先滚回顶上，放大期间网格不滚。
      rememberPlace(tileId)
      containerRef.current?.scrollTo({ top: 0 })
      setMaximized((current) => (current === tileId ? null : tileId))
    },
    [containerRef, rememberPlace],
  )
  const addTab = useCallback((tileId: string) => setBoardUi(id, { library: { into: tileId } }), [id])

  if (!board) {
    return (
      <PanelState title={t`看板的布局读不出来`}>
        <p>{t`存着的布局不是看板认得的写法，请在工具条的「工具」里换成一份内置工具，或重新从模板新建`}</p>
      </PanelState>
    )
  }
  const library = ui.library
  const target = library?.into ? board.tiles.find((tile) => tile.id === library.into) : undefined
  const used = new Set((target ? [target] : board.tiles).flatMap((tile) => tile.tools))
  const cols = fit?.cols ?? BOARD_COLS
  const rowHeight = fit?.rowHeight ?? 0
  return (
    <TableDensityContext value="compact">
      <UpDownContext value={tone}>
        <SymbolThemeContext value={themeOf}>
          <div
            className={`kc-board${ui.edit ? ' is-edit' : ''}${themed ? ' is-desk' : ''}`}
            data-updown={tone}
            // 点过看板哪里，Esc 都收得到（点在字上时焦点落在这里）。
            tabIndex={themed ? -1 : undefined}
            // 往下走的那一程就收：点过一行，表里那一行是选中的，等表先「清选择」要按两下 Esc。
            onKeyDownCapture={(event) => {
              if (!themed || event.key !== 'Escape' || event.defaultPrevented) return
              // 弹层、菜单、组件库开着时 Esc 是关它们的；输入框里的 Esc 归输入框。
              const target = event.target as HTMLElement
              if (
                !event.currentTarget.contains(target) ||
                target.closest(OWN_ESCAPE) ||
                document.querySelector('[role="menu"]')
              )
                return
              if (ui.stock !== null) closeStock(false)
              else if (focus.status !== 'none') pickTheme('')
              else return
              event.preventDefault()
              event.stopPropagation()
            }}
          >
            {ui.edit
              ? (read?.problems ?? []).map((problem) => {
                  const tile = board.tiles.find((item) => item.id === problem.tile)
                  const name = boardToolName(tile?.tools[tile.active] ?? problem.tile)
                  return (
                    <div key={problem.tile} className="kc-board-banner" role="status">
                      <b>{t`「${name}」的区域降成了次级`}</b>
                      <span className="kc-board-banner-dot" aria-hidden="true">
                        ·
                      </span>
                      <span>{renderProblem(problem.reason, i18n)}</span>
                    </div>
                  )
                })
              : null}
            {lacking.length > 0 ? (
              <div className="kc-board-banner" role="status">
                <b>{lackingAshare ? t`未连接 A 股数据源` : t`未连接数据源`}</b>
                <span className="kc-board-banner-dot" aria-hidden="true">
                  ·
                </span>
                <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections' })}>
                  {t`连接…`}
                </Button>
              </div>
            ) : null}
            <BoardUpdate
              board={board}
              before={String(ctx.settings.boardBefore ?? '')}
              onChange={({ board: next, before }) => {
                // 先记换之前的：按一次工作区的撤销就回到换之前的布局。
                ctx.dispatch({ type: 'set', key: 'boardBefore', value: before })
                if (next !== undefined) ctx.dispatch({ type: 'set', key: 'board', value: next })
              }}
            />
            {themed && picks.symbols.length > 0 ? (
              <PicksStrip
                symbols={picks.symbols}
                themes={themes}
                tradeDate={tradeDate}
                stock={stock}
                onStock={(symbol) => {
                  setRailFor(symbol)
                  seeStock(symbol)
                }}
              />
            ) : null}
            {/* 「主线」自己就按题材排：那一页不再叠一条题材。 */}
            {themed && !board.tiles.some((tile) => tile.tools.includes('cn-day-trails')) ? (
              <ThemeStrip themes={themes} onPick={pickTheme} />
            ) : null}
            <div className={`kc-board-stage${pushed ? ' is-pushed' : ''}`}>
              <div
                className={`kc-board-grid is-${fit?.mode ?? 'full'}${fit?.scroll ? ' is-scroll' : ''}${maximized ? ' has-max' : ''}`}
                ref={containerRef}
                // 编辑布局时在格点上打一层点（board.css）：点距就是一列宽、一行高，拖格子时看得见往哪一格落。
                // --board-view-h：网格看得见的高；放大的一格盖满它（网格能滚动时，网格本身比它高）。
                style={
                  {
                    '--board-col': `${(width - gap) / cols}px`,
                    '--board-row': `${rowHeight + gap}px`,
                    '--board-view-h': `${height}px`,
                  } as CSSProperties
                }
              >
                {board.tiles.length === 0 ? (
                  <PanelState
                    title={t`看板里还没有组件`}
                    actions={<Button onClick={() => setBoardUi(id, { library: {} })}>{t`添加组件`}</Button>}
                  >
                    <p>{t`从组件库里挑分析工具放进来，一格一个，也可以几个叠在一格里当页签`}</p>
                  </PanelState>
                ) : mounted && width > 0 && height > 0 ? (
                  pages.map((page) => (
                    <BoardPage
                      key={page.serial}
                      shown={page.leftAt === null}
                      tiles={board.tiles}
                      layout={layout}
                      width={width}
                      cols={cols}
                      rowHeight={rowHeight}
                      gap={gap}
                      editable={editable}
                      onLayoutChange={onLayoutChange}
                      numbers={themed ? undefined : numbers}
                      maximized={maximized}
                      ctx={lazy.ctx}
                      edit={ui.edit}
                      onAct={act}
                      onMaximize={maximize}
                      onAddTab={addTab}
                      themes={lazy.themes}
                      stock={lazy.stock}
                    />
                  ))
                ) : null}
              </div>
              {stock !== null && railed ? (
                <StockRail
                  symbol={stock}
                  suggested={ui.stock === null ? suggested : null}
                  themes={themes}
                  tradeDate={tradeDate}
                  overlay={!pushed}
                  onStock={seeStock}
                  onAlert={(symbol) => ctx.openDialog({ type: 'alert', symbol })}
                  onTheme={pickTheme}
                  onClose={() => {
                    setRailFor(null)
                    closeStock(true)
                  }}
                />
              ) : null}
            </div>
            {library ? (
              <BoardLibrary
                used={used}
                into={target ? boardToolName(target.tools[target.active] ?? target.tools[0]) : undefined}
                onAdd={(tool) => {
                  act({ type: 'add', tool, ...(target ? { into: target.id } : { size: toolSize(tool) }) })
                  // 往一格里叠页签是一次一个；新开格子可以连着加几个，抽屉留着。
                  if (target) setBoardUi(id, { library: null })
                }}
                onClose={() => setBoardUi(id, { library: null })}
              />
            ) : null}
          </div>
        </SymbolThemeContext>
      </UpDownContext>
    </TableDensityContext>
  )
}
