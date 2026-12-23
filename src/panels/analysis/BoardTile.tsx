// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { History, Info, Maximize2, Minimize2, Plus, Table2, X } from 'lucide-react'
import { EmphasisProvider } from '@katana-ui/react'
import { useSelector } from '@tanstack/react-store'
import { createElement, useCallback, useMemo, useState } from 'react'
import { REGION_EMPHASIS, regionOf, type BoardAction, type BoardTile as Tile } from '../../analysis/board'
import type { AnalysisDefinition } from '../../analysis/definition'
import type { FetchSummary } from '../../analysis/fetching'
import { activeTool, BUILT_IN_TOOLS } from '../../analysis/tools'
import { viewCandidates } from '../../analysis/view-switch'
import { datasetName } from '../../connections/sources/dataset-names'
import { knownDataset } from '../../connections/sources/sources'
import { renderProblem } from '../../i18n/problem'
import { Tooltip } from '../../ui/Tooltip'
import { FreshnessIndicator } from '../kit/market/FreshnessIndicator'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { BRIEF_TOOLS } from '../../analysis/brief/doc'
import { WEB_PAGE_TOOL } from '../../analysis/web-page'
import { MONITOR_TOOL } from '../../analysis/monitor-feed'
import { BoardCellContext } from '../../analysis/adapters/board-cell'
import { AnalysisBody } from '../kit/analysis-body/AnalysisBody'
import { BriefTile } from './BriefTile'
import { MonitorTile } from './MonitorTile'
import { boardToolIcon } from './board-tool-icon'
import { boardToolName } from './board-tool-name'
import { ViewSwitch } from './ViewSwitch'
import { useViewSource } from '../kit/analysis-body/view-source'
import { WebPageTile } from './WebPageTile'
import { LOADING_TIMEOUT_MS, useTileStatus } from './tile-status'

// 看板的一格：一行细的头（一个工具时是名字，叠了几个时是页签），下面是那份分析工具本身（跟单放一个分析面板是同一个正文）。
// 头上的控件平时不显示，指到这一格或焦点进来才出（照 OpenBB Workspace 的组件头，docs.openbb.co/workspace，2026-11-11 读）：
// 看原数、放大；编辑布局时换成加页签、移除，头是拖动的把手（位置与大小由 BoardBody 里的网格管）。

export function BoardTile({
  ctx,
  tile,
  index,
  edit,
  maximized,
  onAct,
  onMaximize,
  onAddTab,
  source,
}: {
  ctx: PanelContext
  tile: Tile
  /** 格号（从 1 起，按阅读顺序，报头不编号）；没有就不写。 */
  index?: number
  edit: boolean
  maximized: boolean
  onAct: (action: BoardAction) => void
  onMaximize: () => void
  onAddTab: () => void
  /** 这一格自己的来源行：只在跟看板报头写的来源不一样时才有（tile-source.ts 的 boardSources），一样的报头已经写了。 */
  source: string | null
}) {
  const { t, i18n } = useLingui()
  const [raw, setRaw] = useState(false)
  // 稿件格的「历史」（#3014）：开着时格子正文换成按交易日的历史列表，跟「原数」一样是这一格的看法，只在内存里。
  const [history, setHistory] = useState(false)
  const tool = tile.tools[tile.active] ?? tile.tools[0]
  const region = regionOf(tile)
  const name = boardToolName(tool)
  const Icon = boardToolIcon(tool)
  // 稿件格（#1802）：早报、复盘总结、明日验证画专门的格子体，没有「原数」。
  const brief = BRIEF_TOOLS[tool] as (typeof BRIEF_TOOLS)[string] | undefined
  // 存过往日的稿时「历史」常显在格头（不藏进指到才出的控件里），用户找得到；没存过时照旧。
  const [past, setPast] = useState(false)
  const pinned = brief !== undefined && (history || past)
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
  // 工具定义里的长说明（Text 的 note）：不占格子的地方，收进格头信息按钮的提示。
  // 网页格的定义只有一句「只在看板里用」（给单放进分析组件面板的情形），在看板里不出。
  const note = useMemo(() => (custom ? '' : noteOf(active.definition)), [custom, active])
  // 取数状况（analysis/fetching.ts）：整格没数时按它分「取数中、超时、返回为空、报错」写原因，不读画出来的字或类名（#1801，用户 2026-11-12 定）。
  const [fetch, setFetch] = useState<{ summary: FetchSummary | null; retry?: () => void }>({ summary: null })
  const onFetch = useCallback((summary: FetchSummary | null, retry: () => void) => setFetch({ summary, retry }), [])
  const status = useTileStatus(fetch.summary)
  const empty = !pending && !brief && !custom && !raw && status !== 'none' && status !== 'data'
  const reason =
    status === 'fetching'
      ? t`取数中`
      : status === 'timeout'
        ? t`超时：${LOADING_TIMEOUT_MS / 1000} 秒没有回应`
        : status === 'empty'
          ? t`返回为空`
          : status === 'error' && fetch.summary?.error
            ? t`报错：${renderProblem(fetch.summary.error, i18n)}`
            : ''
  // 这一格自己的面板上下文：工具是这一格的，输入值存在看板布局里这一格名下；别的（品种、板块、交易日的联动）照旧走面板。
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
      },
      dispatch: (action) => {
        if (action.type !== 'set' || action.key !== 'params') return ctx.dispatch(action)
        onAct({ type: 'params', tile: tile.id, tool, params: String(action.value) })
        return { ok: true }
      },
    }),
    [ctx, tool, tile.id, tile.params, tile.views, raw, onAct],
  )
  return (
    <section
      className={`kc-board-tile is-${region}${maximized ? ' is-max' : ''}${pending ? ' is-pending' : ''}${empty ? ` is-idle is-${status}` : ''}`}
      aria-label={name}
      data-tile={tile.id}
    >
      <header className="kc-board-tile-head">
        {index !== undefined ? (
          <span className="kc-board-tile-index" aria-hidden="true">
            {String(index).padStart(2, '0')}
          </span>
        ) : null}
        {tile.tools.length > 1 ? (
          <div className="kc-board-tabs" role="tablist" aria-label={t`这一格的组件`}>
            {tile.tools.map((id, index) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={index === tile.active}
                className={`kc-board-tab${index === tile.active ? ' is-on' : ''}`}
                onClick={() => onAct({ type: 'activate', tile: tile.id, index })}
              >
                {boardToolName(id)}
              </button>
            ))}
          </div>
        ) : (
          <>
            {Icon ? createElement(Icon, { className: 'kc-board-tile-icon', 'aria-hidden': true }) : null}
            <b className="kc-board-tile-title">{name}</b>
          </>
        )}
        {note ? (
          <Tooltip label={note} side="bottom">
            <button type="button" className="kc-board-info" aria-label={t`「${name}」的说明`}>
              <Info aria-hidden="true" />
            </button>
          </Tooltip>
        ) : null}
        {/* 新鲜度徽标（#2720）：一直在，不随格头控件藏起来；点一下跟「重试」同一条路（整块重建、重新取）。 */}
        {!brief && !pending && fetch.summary && fetch.summary.queries.length > 0 ? (
          <FreshnessIndicator sources={fetch.summary.queries} onReload={fetch.retry} />
        ) : null}
        {pinned && !edit ? historyButton : null}
        <span className="kc-board-ctls">
          {edit ? (
            <>
              <button
                type="button"
                className="kc-board-ctl"
                aria-label={t`给「${name}」这一格加页签`}
                onClick={onAddTab}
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
                className="kc-board-ctl"
                aria-label={maximized ? t`还原「${name}」` : t`放大「${name}」`}
                aria-pressed={maximized}
                onClick={onMaximize}
              >
                {maximized ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
              </button>
            </>
          )}
        </span>
      </header>
      <div className="kc-board-tile-body">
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
                onPast={setPast}
              />
            ) : web ? (
              <WebPageTile key={tool} ctx={inner} />
            ) : custom ? (
              <MonitorTile key={tool} ctx={inner} />
            ) : (
              <AnalysisBody key={tool} ctx={inner} onFetch={onFetch} compact />
            )}
          </EmphasisProvider>
        </BoardCellContext>
      </div>
      {source && !empty && !pending ? <div className="kc-board-source">{source}</div> : null}
      {empty ? (
        <div className="kc-board-idle" role="status">
          <b>{t`未接到数据`}</b>
          <span className="kc-board-idle-reason">{reason}</span>
          {datasets.length > 0 ? (
            <code>{datasets.map((id) => datasetName(i18n, id, knownDataset(id)?.spec.name)).join(' · ')}</code>
          ) : null}
          {(status === 'timeout' || status === 'error') && fetch.retry ? (
            <button type="button" className="kc-board-idle-retry" onClick={fetch.retry}>
              {t`重试`}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/** 工具定义里 note 文字（说明，几段用换行连起来）；没有是空。 */
function noteOf(definition: AnalysisDefinition | null): string {
  return (definition?.components ?? [])
    .flatMap((item) =>
      item.component === 'Text' && item.variant === 'note' && typeof item.text === 'string' ? [item.text] : [],
    )
    .join('\n')
}
