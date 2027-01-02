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
import { clockPageId, latestDataDay } from '../../analysis/board-clock'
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
import { Popover, PopoverAnchor, PopoverContent } from '@katana-ui/react'
import { usePageMotion, useZoomMotion } from '../../ui/board-motion'
import type { ThemeOverview } from '../../analysis/adapters/board-focus'
import { ThemeRail } from './ThemeRail'
import { StockRail } from './StockRail'
import { ThemeStrip } from './ThemeStrip'
import { useClockBoard } from './use-clock-board'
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
// 只在编辑时才把网格报回来的布局存下去。跟它不一样的地方：我们是 40 列、格子之间默认没有缝（一整块台面用细线分格）；「盘前盘中盘后」用一条分隔线衔接各格（#3978）。
// 面板窄了、矮了怎么排见 board-fit.ts：窄了合并或堆叠，矮了行高有下限、放不下就上下滚动（#1801）。

/** 整屏联动（题材条、点题材整屏亮出它的票、股票栏）只有这张看板有。 */
const THEMED = 'cn-review'
/** 「盘前盘中盘后」格子之间和四边的缝（像素），照用户认可的样例。 */
const DESK_GAP = 1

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
  // 行高要按面板的高度分：量网格区的高，跟着面板大小变。
  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const measure = () => {
      setHeight(element.clientHeight)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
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
  const opener = useRef<HTMLElement | null>(null)
  const point = useRef<{ x: number; y: number } | null>(null)
  // 退场动画仍要读锚点，关闭后保留上次位置，下次打开才更新。
  const [anchor, setAnchor] = useState({ x: 0, y: 0 })
  const [detail, setDetail] = useState<string | ThemeOverview | null>(null)
  const overview = typeof detail === 'string' ? null : detail
  const [detailOpen, setDetailOpen] = useState(false)
  const openDetail = useCallback(
    (target: string | ThemeOverview) => {
      const from = document.activeElement
      if (from instanceof HTMLElement && !from.closest('.kc-stock-rail')) {
        opener.current = from
        const rect = from.getBoundingClientRect()
        setAnchor(point.current ?? { x: rect.right, y: rect.top + rect.height / 2 })
      }
      setDetail(target)
      setBoardUi(id, { stock: typeof target === 'string' ? target : null })
      setDetailOpen(true)
    },
    [id],
  )
  const closeDetail = useCallback(() => {
    setDetailOpen(false)
    if (document.activeElement?.closest('.kc-stock-rail') && opener.current?.isConnected)
      opener.current.focus({ preventScroll: true })
  }, [])
  const pickTheme = useCallback(
    (name: string, requested?: ThemeOverview) => {
      if (requested) openDetail(requested)
      else {
        setBoardUi(id, { stock: null })
        setDetailOpen(false)
      }
      if (name !== String(ctx.settings.sector ?? ''))
        latest.current.dispatch({ type: 'set', key: 'sector', value: name })
    },
    [ctx.settings.sector, id, openDetail],
  )
  const { focus, tables } = themes
  const tileThemes = useMemo<TileThemes | undefined>(
    () => (themed ? { focus, pick: pickTheme, onStock: openDetail } : undefined),
    [themed, focus, pickTheme, openDetail],
  )
  // 一只票是哪个题材（给图标用）：涨停原因里的第一个，那天没涨停的看前一个交易日的。
  const themeOf = useMemo(() => {
    if (!themed) return null
    const rows = (table: typeof tables.today) => (table.status === 'ready' ? table.rows : [])
    const known = themesBySymbol(rows(tables.today), rows(tables.previous))
    return (symbol: string) => known.get(symbol)?.[0]
  }, [themed, tables])
  const stock = themed ? ui.stock : null
  // 「主线」点开一只票就在它那一行里看，这时不再开右边那一栏。
  const inline = board?.tiles.some((tile) => tile.tools[tile.active] === 'cn-day-trails') ?? false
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
            onPointerDownCapture={(event) => {
              if (event.currentTarget.contains(event.target as Node))
                point.current = { x: event.clientX, y: event.clientY }
            }}
            onKeyDownCapture={(event) => {
              point.current = null
              if (!themed || event.key !== 'Escape' || event.defaultPrevented) return
              // 弹层、菜单、组件库开着时 Esc 是关它们的；输入框里的 Esc 归输入框。
              const target = event.target as HTMLElement
              if (
                !event.currentTarget.contains(target) ||
                target.closest(OWN_ESCAPE) ||
                document.querySelector('[role="menu"]')
              )
                return
              if (detailOpen) closeDetail()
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
            {/* 「主线」自己就按题材排：那一页不再叠一条题材。 */}
            {themed && !board.tiles.some((tile) => tile.tools.includes('cn-day-trails')) ? (
              <ThemeStrip themes={themes} onPick={pickTheme} />
            ) : null}
            <div className="kc-board-stage">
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
              <Popover
                open={detailOpen && themed && (overview !== null || (stock !== null && !inline))}
                onOpenChange={(open) => {
                  if (!open) closeDetail()
                }}
                closeOnScroll
              >
                <PopoverAnchor
                  aria-hidden
                  style={{ position: 'fixed', left: anchor.x, top: anchor.y, pointerEvents: 'none' }}
                />
                <PopoverContent
                  side="right"
                  align="center"
                  appearance={{ material: 'window' }}
                  className="kc-stock-popover p-0 overflow-hidden"
                  data-updown={tone}
                  aria-label={overview ? t`题材走势` : t`股票栏`}
                  onOpenAutoFocus={(event) => event.preventDefault()}
                >
                  {overview ? (
                    <ThemeRail key={overview.day + overview.name} overview={overview} onClose={closeDetail} />
                  ) : (
                    typeof detail === 'string' && (
                      <StockRail
                        symbol={detail}
                        themes={themes}
                        tradeDate={tradeDate}
                        onStock={(symbol) => {
                          setDetail(symbol)
                          setBoardUi(id, { stock: symbol })
                          ctx.dispatch({ type: 'symbol', symbol })
                        }}
                        onTheme={pickTheme}
                        onClose={closeDetail}
                      />
                    )
                  )}
                </PopoverContent>
              </Popover>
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
