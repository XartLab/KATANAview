// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { History, Maximize2, Minimize2, Plus, Table2, X } from 'lucide-react'
import { EmphasisProvider, Tabs, TabsList, TabsTrigger } from '@katana-ui/react'
import { useSelector } from '@tanstack/react-store'
import {
  createElement,
  Fragment,
  memo,
  useCallback,
  useEffect,
  useContext,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { REGION_EMPHASIS, regionOf, type BoardAction, type BoardTile as Tile } from '../../analysis/board'
import type { AnalysisDefinition } from '../../analysis/definition'
import type { FetchSummary } from '../../analysis/fetching'
import { pastDay } from '../../analysis/off-day'
import { activeTool, BUILT_IN_TOOLS } from '../../analysis/tools'
import { viewCandidates } from '../../analysis/view-switch'
import { datasetName } from '../../connections/sources/dataset-names'
import { now as clockNow } from '../../connections/clock'
import { knownDataset } from '../../connections/sources/sources'
import { renderProblem } from '../../i18n/problem'
import { useNow } from '../../ui/use-now'
import { FreshnessIndicator } from '../kit/market/FreshnessIndicator'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { BRIEF_TOOLS } from '../../analysis/brief/doc'
import { WEB_PAGE_TOOL } from '../../analysis/web-page'
import { MONITOR_TOOL } from '../../analysis/monitor-feed'
import { BoardCellContext } from '../../analysis/adapters/board-cell'
import { BoardFocusContext, BoardRelatedContext, BoardStockContext } from '../../analysis/adapters/board-focus'
import { isStock } from '../../analysis/stock-rail-model'
import { AnalysisBody } from '../kit/analysis-body/AnalysisBody'
import { PageGateContext } from '../kit/analysis-body/page-gate'
import { BriefTile } from './BriefTile'
import { MonitorTile } from './MonitorTile'
import { TileInfo } from './TileInfo'
import { boardToolIcon } from './board-tool-icon'
import { boardToolName } from './board-tool-name'
import { ViewSwitch } from './ViewSwitch'
import { useViewSource } from '../kit/analysis-body/view-source'
import { WebPageTile } from './WebPageTile'
import { createTileAnswer, openAll } from './tile-answer'
import { askSkipped, hasNothing, NOTHING_SKIPPED, shownTab, skipsOf, skipTool, unskip } from './tile-skip'
import { preparingText } from '../../analysis/fetching'
import { LOADING_TIMEOUT_MS, SKELETON_DELAY_MS, tilePhase, useLasting, useTileStatus } from './tile-status'
import { useTileTheme, type TileThemes } from './use-tile-theme'
import { useWholeRows } from './whole-rows'
import { LoadingSkeleton } from '../../ui/LoadingSkeleton'

// 看板的一格：一行细的头（一个工具时是名字，叠了几个时是页签），下面是那份分析工具本身（跟单放一个分析面板是同一个正文）。
// 头上的控件平时不显示，指到这一格或焦点进来才出（照 OpenBB Workspace 的组件头，docs.openbb.co/workspace，2026-11-11 读）：
// 看原数、放大；编辑布局时换成加页签、移除，头是拖动的把手（位置与大小由 BoardBody 里的网格管）。

// 记住上一次画的：看板因为别的缘故重画时（换题材的头一帧），这一格不跟着画。
export const BoardTile = memo(function BoardTile({
  ctx,
  tile,
  index,
  edit,
  maximized,
  onAct,
  onMaximize,
  onAddTab,
  themes,
  stock = null,
}: {
  ctx: PanelContext
  tile: Tile
  /** 格号（从 1 起，按阅读顺序，报头不编号）；没有就不写。 */
  index?: number
  edit: boolean
  maximized: boolean
  onAct: (action: BoardAction) => void
  onMaximize: (tileId: string) => void
  onAddTab: (tileId: string) => void
  /** 整屏联动（#3124）：只有「盘前盘中盘后」给，别的看板没有。 */
  themes?: TileThemes
  /** 右栏显示的那只票：格子里认得的件把它点亮。 */
  stock?: string | null
}) {
  const { t, i18n } = useLingui()
  const [raw, setRaw] = useState(false)
  // 稿件格的「历史」（#3014）：开着时格子正文换成按交易日的历史列表，跟「原数」一样是这一格的看法，只在内存里。
  const [history, setHistory] = useState(false)
  const desk = themes !== undefined
  // 默认的页签这天没有数（往日的盘中快照、没开着服务那天的竞价）时先看下一个有数的（tile-skip.ts）。
  const [stored, setSkips] = useState(NOTHING_SKIPPED)
  const day = String(ctx.settings.tradeDate ?? '')
  const skips = skipsOf(stored, day)
  const { shown, passed } = shownTab(skips, tile.tools, tile.active, desk && !edit)
  // 往日判断在格子外壳上，不论哪个布局（#3124）：每一格的数据日期对不上就写「这天没有」，新加的格子不用自己记得。
  const past = usePastDay(day)
  // 看最近一天时数会来（开盘前开着看板，9:30 以后才有封板盘口）：隔一会儿问一次，来了就回到前面的页签。往日的不会再来。
  const recheck = useEffectEvent(async () => {
    const back = await askSkipped(skips)
    if (back.length > 0) setSkips((old) => unskip(skipsOf(old, day), back))
  })
  // 切走的页（BoardPage.tsx）不问；切回来时没取到的那格再取一次。
  const gate = useContext(PageGateContext)
  const waiting = passed && past === null
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => {
      if (gate?.shown() ?? true) void recheck()
    }, RECHECK_MS)
    return () => clearInterval(timer)
  }, [waiting, gate])
  const tool = tile.tools[shown] ?? tile.tools[0]
  const tabs = useTabMark(shown, tile.tools)
  const region = regionOf(tile)
  const name = boardToolName(tool)
  const Icon = boardToolIcon(tool)
  // 稿件格（#1802）：早报、复盘总结、明日验证画专门的格子体，没有「原数」。
  const brief = BRIEF_TOOLS[tool] as (typeof BRIEF_TOOLS)[string] | undefined
  // 存过往日的稿时「历史」常显在格头（不藏进指到才出的控件里），用户找得到；没存过时照旧。
  const [hasDrafts, setHasDrafts] = useState(false)
  const pinned = brief !== undefined && (history || hasDrafts)
  const historyButton = brief ? (
    <button
      type="button"
      className={`kc-board-ctl${history ? ' is-on' : ''}${pinned ? ' is-pinned' : ''}`}
      aria-label={t`「${name}」的历史`}
      aria-pressed={history}
      onClick={() => setHistory((value) => !value)}
    >
      <History aria-hidden="true" />
    </button>
  ) : null
  // 网页格（#2746）：画专门的格子体，不取数，没有「原数」与换画法（决策记录 0040：只做参考）。
  const web = tool === WEB_PAGE_TOOL
  // 监控通知格：画专门的格子体，读告警镜像与收件箱、不走数据集，同网页格没有「原数」与换画法。
  const custom = web || tool === MONITOR_TOOL
  // 还没接数据源的占位自己写缺什么（cn-pending.ts），不再盖一层「未接到数据」。
  const pending = BUILT_IN_TOOLS.find((item) => item.id === tool)?.pending === true
  const mine = useSelector(usePanelHost().store, (state) => state.prefs.myTools)
  const active = useMemo(
    () => activeTool(tool, '', mine),
    // 名字与说明按当前语言取，语言变了重算。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [tool, mine, i18n.locale],
  )
  const datasets = useMemo(() => [...active.datasets], [active])
  // 换画法（issue #2225）：同一份数据换着画，选的存在这一格的 views 里（工具编号 → 组件名）；稿件格与占位格没有。
  const viewSource = useViewSource()
  const candidates = useMemo(
    () => (!brief && !custom && !pending && active.definition ? viewCandidates(active.definition, viewSource) : []),
    [brief, custom, pending, active, viewSource],
  )
  const chosen = tile.views?.[tool]
  const view = chosen !== undefined && candidates.includes(chosen) ? chosen : candidates[0]
  // 工具定义里的长说明（Text 的 note）：不占格子的地方，收进格头的 ⓘ（TileInfo.tsx），跟数据从哪来写在一起。
  // 网页格的定义只有一句「只在看板里用」（给单放进分析组件面板的情形），在看板里不出。
  const note = useMemo(() => (custom ? '' : noteOf(active.definition)), [custom, active])
  // 取数状况（analysis/fetching.ts）：整格没数时按它分「取数中、超时、返回为空、报错」写原因，不读画出来的字或类名（#1801，用户 2026-11-12 定）。
  const [fetch, setFetch] = useState<{ tool?: string; day?: string; summary: FetchSummary | null; retry?: () => void }>(
    { summary: null },
  )
  const onFetch = useCallback(
    (summary: FetchSummary | null, retry: () => void) => setFetch({ tool, day, summary, retry }),
    [tool, day],
  )
  // 换了页签、日期的头一次渲染手里还是上一个的取数状况：不算，不然会把那天没有数记到新日期头上，也会闪一下取数中。
  const summary = fetch.tool === tool && fetch.day === day ? fetch.summary : null
  const status = useTileStatus(summary)
  // 这一格画什么只看这一处判定（tile-status.ts）。
  const phase = tilePhase(status, summary)
  const empty = !pending && !brief && !custom && !raw && phase !== 'shown' && phase !== 'refreshing'
  // 头一次取数 150ms 内到了就不画灰条。
  const slow = useLasting(empty && status === 'fetching', SKELETON_DELAY_MS)
  const preparing = status === 'preparing' ? (summary?.preparing ?? null) : null
  // 不是取坏了，是本来就没有：不写「报错」，也不给「重试」。
  const absent =
    status === 'error' && (summary?.queries ?? []).every((query) => query.lastError === null || query.absent === true)
  const again = useEffectEvent(() => {
    if (status === 'timeout' || (status === 'error' && !absent)) fetch.retry?.()
  })
  useEffect(() => gate?.onShow(again), [gate])
  const reason =
    status === 'timeout'
      ? t`超时：${LOADING_TIMEOUT_MS / 1000} 秒没有回应`
      : status === 'empty'
        ? t`返回为空`
        : status === 'error' && summary?.error
          ? absent
            ? renderProblem(summary.error, i18n)
            : t`报错：${renderProblem(summary.error, i18n)}`
          : preparing
            ? t`还在取，取完自动显示`
            : ''
  // 这一格自己的面板上下文：工具是这一格的，输入值存在看板布局里这一格名下；别的（品种、板块、交易日的联动）照旧走面板。
  const root = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useWholeRows(body)
  const { linked, watchRows, shared, related, note: themeNote } = useTileTheme(tool, themes, root)
  // 右上角的一句结论（tile-answer.ts）：只有整屏联动的看板写。
  // 换了日期重新算，不留上一个日期的表。
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const answer = useMemo(() => (desk ? createTileAnswer(tool) : null), [desk, tool, day])
  const answerText = useSyncExternalStore(answer?.subscribe ?? NO_SUBSCRIBE, answer?.text ?? NO_ANSWER, NO_ANSWER)
  const blank = useSyncExternalStore(answer?.subscribe ?? NO_SUBSCRIBE, answer?.blank ?? NOT_BLANK, NOT_BLANK)
  // 由取数结果推导的状态在渲染时调整（React 文档的写法）：每个工具只记一次，后面的都没有就停回第一个，让它自己写为什么没有。
  if (desk && !skips.none.has(tool) && hasNothing(tool, summary, blank))
    setSkips(skipTool(skips, tool, summary?.queries ?? []))
  const watched = useMemo(() => openAll(watchRows, answer?.open), [watchRows, answer])
  const inner = useMemo<PanelContext>(
    () => ({
      ...ctx,
      settings: {
        ...ctx.settings,
        tool,
        definition: '',
        params: tile.params?.[tool] ?? '',
        show: raw ? 'raw' : '',
        views: tile.views ? JSON.stringify(tile.views) : '',
        // 按票变暗的格子一行都不去掉：连板梯队自己那套按行业名筛的不再叠上去。
        ...(linked?.kind === 'stocks' ? { sector: '' } : {}),
      },
      dispatch: (action) => {
        if (themes && action.type === 'set' && action.key === 'sector') {
          // 从格子里点题材跟题材条一样：再点一下已选中的就取消。
          const on = themes.focus.status !== 'none' && themes.focus.name === action.value
          themes.pick(on ? '' : String(action.value))
          return { ok: true }
        }
        if (themes && action.type === 'symbol' && action.symbol && isStock(action.symbol)) themes.onStock(action.symbol)
        if (action.type !== 'set' || action.key !== 'params') return ctx.dispatch(action)
        onAct({ type: 'params', tile: tile.id, tool, params: String(action.value) })
        return { ok: true }
      },
    }),
    [ctx, tool, tile.id, tile.params, tile.views, raw, onAct, linked, themes],
  )
  // 选了题材，格头右边那句结论换成这一格跟它的关系（整句在悬停里），取消后换回来：不另占一行，正文不动。
  const theme = empty || pending ? null : themeNote
  const said = theme ?? answerText
  const spoken = theme !== null && region === 'masthead'
  return (
    <section
      ref={root}
      className={`kc-board-tile is-${region}${maximized ? ' is-max' : ''}${pending ? ' is-pending' : ''}${empty ? ` is-idle is-${absent ? 'empty' : status}` : ''}`}
      aria-label={name}
      data-tile={tile.id}
    >
      {/* 双击格头空白处放大、再双击还原；页签和钮自己的双击不算。键盘走「放大」钮。 */}
      <header
        ref={tabs}
        className="kc-board-tile-head"
        onMouseDown={(event) => {
          if (!edit && event.detail > 1) event.preventDefault()
        }}
        onDoubleClick={(event) => {
          // 弹层在别处画、事件照样冒到这里：只认格头里的。
          const target = event.target as Element
          if (edit || !event.currentTarget.contains(target) || target.closest('button, a, input')) return
          onMaximize(tile.id)
        }}
      >
        {index !== undefined ? (
          <span className="kc-board-tile-index" aria-hidden="true">
            {String(index).padStart(2, '0')}
          </span>
        ) : null}
        {desk && Icon ? createElement(Icon, { className: 'kc-board-tile-icon', 'aria-hidden': true }) : null}
        {tile.tools.length > 1 ? (
          <Tabs
            bare
            className="contents"
            value={String(shown)}
            onValueChange={(next) => {
              const index = Number(next)
              if (Number.isNaN(index)) return
              setSkips({ ...skips, touched: true })
              onAct({ type: 'activate', tile: tile.id, index })
            }}
          >
            <TabsList variant="bare" className="kc-board-tabs" aria-label={t`这一格的组件`}>
              {tile.tools.map((id, index) => (
                <TabsTrigger
                  bare
                  key={id}
                  value={String(index)}
                  title={
                    passed && skips.none.has(id) ? t`${boardToolName(id)}：这天没有数，先看后面的` : boardToolName(id)
                  }
                  className={[
                    'kc-board-tab',
                    index === shown ? 'is-on' : '',
                    passed && skips.none.has(id) ? 'is-none' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {boardToolName(id)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : (
          <>
            {!desk && Icon ? createElement(Icon, { className: 'kc-board-tile-icon', 'aria-hidden': true }) : null}
            <b className="kc-board-tile-title">{name}</b>
          </>
        )}
        <TileInfo name={name} note={note} queries={fetch.summary?.queries ?? []} />
        {said && !spoken ? (
          <span className="kc-board-answer" title={said}>
            {/* 结论放不下整句不写；题材这句放不下就省略，宽度只吃页签剩下的。 */}
            <span className={theme === null ? undefined : 'min-w-0 flex-1 basis-0 truncate text-right'}>{said}</span>
          </span>
        ) : null}
        {pinned && !edit ? historyButton : null}
        <span className="kc-board-ctls">
          {edit ? (
            <>
              <button
                type="button"
                className="kc-board-ctl"
                aria-label={t`给「${name}」这一格加页签`}
                onClick={() => onAddTab(tile.id)}
              >
                <Plus aria-hidden="true" />
              </button>
              <button
                type="button"
                className="kc-board-ctl"
                aria-label={tile.tools.length > 1 ? t`关掉页签「${name}」` : t`移除「${name}」`}
                onClick={() => onAct({ type: 'close', tile: tile.id, index: tile.active })}
              >
                <X aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              {candidates.length > 0 && (
                <ViewSwitch
                  candidates={candidates}
                  value={view}
                  tool={name}
                  className="kc-board-ctl"
                  onChange={(next) =>
                    onAct({ type: 'view', tile: tile.id, tool, view: next === candidates[0] ? null : next })
                  }
                />
              )}
              {!pinned && historyButton}
              {!brief && !custom && (
                <button
                  type="button"
                  className={`kc-board-ctl${raw ? ' is-on' : ''}`}
                  aria-label={t`「${name}」的原数`}
                  aria-pressed={raw}
                  onClick={() => setRaw((value) => !value)}
                >
                  <Table2 aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="kc-board-ctl kc-board-max"
                aria-label={maximized ? t`还原「${name}」` : t`放大「${name}」`}
                aria-pressed={maximized}
                onClick={() => onMaximize(tile.id)}
              >
                {maximized ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
              </button>
            </>
          )}
        </span>
        {/* 新鲜度徽标（#2720）：一直在，不随格头控件藏起来；点一下跟「重试」同一条路（整块重建、重新取）。 */}
        {!brief && !pending && fetch.summary && fetch.summary.queries.length > 0 ? (
          <FreshnessIndicator sources={fetch.summary.queries} onReload={fetch.retry} />
        ) : null}
      </header>
      {/* 报头只有一行数、没有格头：短句只给读屏。 */}
      {spoken ? <p className="sr-only">{t`全市场的数`}</p> : null}
      <div className="kc-board-tile-body" ref={body}>
        {/* 区域定这一格里工具的默认分量（决策记录 0059）：认分量的 KatanaUI 件自己读，不认的照 standard 画。 */}
        <BoardCellContext value>
          <EmphasisProvider value={REGION_EMPHASIS[region]}>
            {brief ? (
              <BriefTile
                key={tool}
                ctx={inner}
                module={brief}
                history={history}
                onHistory={setHistory}
                onPast={setHasDrafts}
              />
            ) : web ? (
              <WebPageTile key={tool} ctx={inner} />
            ) : custom ? (
              <MonitorTile key={tool} ctx={inner} />
            ) : (
              <BoardFocusContext value={shared}>
                <BoardRelatedContext value={related}>
                  <BoardStockContext value={stock}>
                    <AnalysisBody
                      key={`${tool}|${past ?? ''}`}
                      ctx={inner}
                      onFetch={onFetch}
                      compact
                      watchRows={watched}
                      pastDay={past}
                    />
                  </BoardStockContext>
                </BoardRelatedContext>
              </BoardFocusContext>
            )}
          </EmphasisProvider>
        </BoardCellContext>
      </div>
      {empty && status === 'fetching' && region !== 'masthead' ? (
        !slow ? null : (
          // 头一次在取：照要来的内容画几行灰条，数到了原地换上；取什么写给读屏。
          <div className="kc-board-loading">
            <LoadingSkeleton label={t`取数中`} lines={LOADING_LINES} rows />
          </div>
        )
      ) : empty ? (
        <div className="kc-board-idle" role="status">
          <b>
            {preparing
              ? renderProblem(preparingText(preparing), i18n)
              : status === 'fetching'
                ? t`取数中`
                : absent
                  ? t`这天没有`
                  : t`未接到数据`}
          </b>
          {preparing?.total ? (
            <progress value={preparing.done ?? 0} max={preparing.total} aria-label={t`首次准备的进度`} />
          ) : null}
          <span className="kc-board-idle-reason">{reason}</span>
          {datasets.length > 0 ? (
            // 一个名字一个行内块（#2869）：名单折行时整个名字换到下一行，不拆成「市」/「场情绪」；点跟着前一个名字。
            <code>
              {datasets.map((id, index) => (
                <Fragment key={id}>
                  {index > 0 ? ' ' : null}
                  <span className="kc-board-idle-name">
                    {datasetName(i18n, id, knownDataset(id)?.spec.name)}
                    {index < datasets.length - 1 ? ' ·' : null}
                  </span>
                </Fragment>
              ))}
            </code>
          ) : null}
          {(status === 'timeout' || (status === 'error' && !absent)) && fetch.retry ? (
            <button type="button" className="kc-board-idle-retry" onClick={fetch.retry}>
              {t`重试`}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
})

/** 量选中页签的位置和宽，写给那条下划线（theme-focus.css）。页签宽会变（字体到位、语言换了），跟着重量。 */
function useTabMark(shown: number, tools: readonly string[]) {
  const [host, setHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const list = host?.querySelector<HTMLElement>('.kc-board-tabs')
    if (!list) return
    const measure = () => {
      const on = list.querySelector<HTMLElement>('[aria-selected="true"]')
      if (!on) return
      list.style.setProperty('--tab-x', `${on.offsetLeft}px`)
      list.style.setProperty('--tab-width', String(on.offsetWidth))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [host, shown, tools])
  return setHost
}

/** 没有数的页签隔多久再问一次（毫秒）：竞价、封板盘口都是整分钟才变得有数的，问的是本机服务。 */
const RECHECK_MS = 60_000
/** 取数时画几行灰条：高格子也只占上面一截，不铺满。 */
const LOADING_LINES = 5
/** 看的是哪个往日；过了 09:25、换了天跟着变。 */
const usePastDay = (day: string): string | null => pastDay(day, useNow(60_000, clockNow))
const NOT_BLANK = () => false
const NO_SUBSCRIBE = () => () => {}
const NO_ANSWER = () => null

/** 工具定义里 note 文字（说明，几段用换行连起来）；没有是空。 */
function noteOf(definition: AnalysisDefinition | null): string {
  return (definition?.components ?? [])
    .flatMap((item) =>
      item.component === 'Text' && item.variant === 'note' && typeof item.text === 'string' ? [item.text] : [],
    )
    .join('\n')
}
