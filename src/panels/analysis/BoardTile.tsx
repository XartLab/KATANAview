// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Maximize2, Minimize2, Plus, Table2, X } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { useCallback, useMemo, useState } from 'react'
import type { BoardAction, BoardTile as Tile } from '../../analysis/board'
import type { FetchSummary } from '../../analysis/fetching'
import { activeTool, BUILT_IN_TOOLS } from '../../analysis/tools'
import { renderProblem } from '../../i18n/problem'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { AnalysisBody } from './AnalysisBody'
import { boardToolName } from './board-tool-name'
import { useTileStatus } from './tile-status'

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
}: {
  ctx: PanelContext
  tile: Tile
  /** 格号（从 1 起，按阅读顺序，状态条不编号）；没有就不写。 */
  index?: number
  edit: boolean
  maximized: boolean
  onAct: (action: BoardAction) => void
  onMaximize: () => void
  onAddTab: () => void
}) {
  const { t, i18n } = useLingui()
  const [raw, setRaw] = useState(false)
  const tool = tile.tools[tile.active] ?? tile.tools[0]
  const name = boardToolName(tool)
  // 还没接数据源的占位自己写缺什么（cn-pending.ts），不再盖一层「未接到数据」。
  const pending = BUILT_IN_TOOLS.find((item) => item.id === tool)?.pending === true
  const mine = useSelector(usePanelHost().store, (state) => state.prefs.myTools)
  const datasets = useMemo(() => [...activeTool(tool, '', mine).datasets], [tool, mine])
  // 取数状况（analysis/fetching.ts）：整格没数时按它分「取数中、超时、返回为空、报错」写原因，不读画出来的字或类名（#1801，用户 2026-11-12 定）。
  const [fetch, setFetch] = useState<{ summary: FetchSummary | null; retry?: () => void }>({ summary: null })
  const onFetch = useCallback((summary: FetchSummary | null, retry: () => void) => setFetch({ summary, retry }), [])
  const status = useTileStatus(fetch.summary)
  const empty = !pending && !raw && status !== 'none' && status !== 'data'
  const reason =
    status === 'fetching'
      ? t`取数中`
      : status === 'timeout'
        ? t`超时：10 秒没有回应`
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
      },
      dispatch: (action) => {
        if (action.type !== 'set' || action.key !== 'params') return ctx.dispatch(action)
        onAct({ type: 'params', tile: tile.id, tool, params: String(action.value) })
        return { ok: true }
      },
    }),
    [ctx, tool, tile.id, tile.params, raw, onAct],
  )
  return (
    <section
      className={`kc-board-tile${tile.role ? ` is-${tile.role}` : ''}${maximized ? ' is-max' : ''}${pending ? ' is-pending' : ''}${empty ? ` is-idle is-${status}` : ''}`}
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
          <b className="kc-board-tile-title">{name}</b>
        )}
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
              <button
                type="button"
                className={`kc-board-ctl${raw ? ' is-on' : ''}`}
                aria-label={t`「${name}」的原数`}
                aria-pressed={raw}
                onClick={() => setRaw((value) => !value)}
              >
                <Table2 aria-hidden="true" />
              </button>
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
        <AnalysisBody key={tool} ctx={inner} onFetch={onFetch} />
      </div>
      {empty ? (
        <div className="kc-board-idle" role="status">
          <b>{t`未接到数据`}</b>
          <span className="kc-board-idle-reason">{reason}</span>
          {datasets.length > 0 ? <code>{datasets.join(' · ')}</code> : null}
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
