// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Maximize2, Minimize2, Plus, Table2, X } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { BoardAction, BoardTile as Tile } from '../../analysis/board'
import type { FetchSummary } from '../../analysis/fetching'
import { activeTool, BUILT_IN_TOOLS } from '../../analysis/tools'
import { renderProblem } from '../../i18n/problem'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { BRIEF_TOOLS } from '../../analysis/brief/doc'
import { AnalysisBody } from './AnalysisBody'
import { BriefTile } from './BriefTile'
import { boardToolName } from './board-tool-name'
import { useTileStatus } from './tile-status'

// 看板的一格：一行细的头（一个工具时是名字，叠了几个时是页签），下面是那份分析工具本身（跟单放一个分析面板是同一个正文）。
// 头上的控件平时不显示，指到这一格或焦点进来才出（照 OpenBB Workspace 的组件头，docs.openbb.co/workspace，2026-11-11 读）：
// 看原数、放大；编辑布局时换成加页签、移除，头是拖动的把手（位置与大小由 BoardBody 里的网格管）。
//
// 头的写法照「工业文档」的终端方言（docs/design/board-visual-language.md，#1801）：最前面一块反白的铭牌，写格号（按阅读顺序，
// 说「第 04 格」时指的就是它）与工具编号（命令行与 Agent 认的那个编号）；编号只是把真实的编号写出来，不是装饰。
// 整格没数时（取数状况由分析组件交上来，tile-status.ts 分成在取、超时、返回为空、报错），正文藏起来（输入控件留着），铺点网，
// 中间一块铭牌：第一行「未接到数据」，第二行原因，第三行数据集编号；超时与报错的在铭牌里放「重试」。一张看板上只有这一种空态。

export function BoardTile({
  ctx,
  tile,
  index,
  edit,
  maximized,
  onAct,
  onMaximize,
  onAddTab,
  onDataTime,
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
  /** 这一格取到的 A 股数据（cn.* 数据集）描述的最晚时刻；没有是 null。看板的文头按它写交易日。 */
  onDataTime?: (tile: string, asOf: number | null) => void
}) {
  const { t, i18n } = useLingui()
  const [raw, setRaw] = useState(false)
  const tool = tile.tools[tile.active] ?? tile.tools[0]
  const name = boardToolName(tool)
  // 稿件格（#1802）：早报、复盘总结、明日验证画专门的格子体，没有「原数」，也不盖「未接到数据」的铭牌（稿件格自己写空态）。
  const brief = BRIEF_TOOLS[tool] as (typeof BRIEF_TOOLS)[string] | undefined
  const pending = BUILT_IN_TOOLS.find((item) => item.id === tool)?.pending === true
  const mine = useSelector(usePanelHost().store, (state) => state.prefs.myTools)
  const datasets = useMemo(() => [...activeTool(tool, '', mine).datasets], [tool, mine])
  const [fetch, setFetch] = useState<{ summary: FetchSummary | null; retry?: () => void }>({ summary: null })
  const onFetch = useCallback((summary: FetchSummary | null, retry: () => void) => setFetch({ summary, retry }), [])
  const status = useTileStatus(fetch.summary)
  const dataTime = useMemo(() => {
    const times = Object.entries(fetch.summary?.asOf ?? {})
      .filter(([dataset]) => dataset.startsWith('cn.'))
      .map(([, at]) => at)
    return times.length > 0 ? Math.max(...times) : null
  }, [fetch.summary])
  useEffect(() => {
    onDataTime?.(tile.id, dataTime)
    return () => onDataTime?.(tile.id, null)
  }, [onDataTime, tile.id, dataTime])
  const empty = !brief && !pending && !raw && status !== 'none' && status !== 'data'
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
        <span className="kc-board-tile-plate" aria-hidden="true">
          {index !== undefined ? <span className="kc-board-tile-index">{String(index).padStart(2, '0')}</span> : null}
          <span className="kc-board-tile-code">{tool}</span>
        </span>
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
              {!brief && (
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
        {brief ? (
          <BriefTile key={tool} ctx={inner} module={brief} />
        ) : (
          <AnalysisBody key={tool} ctx={inner} onFetch={onFetch} />
        )}
      </div>
      {empty ? (
        <div className="kc-board-idle" role="status">
          <div className="kc-board-idle-plate">
            <b>{t`未接到数据`}</b>
            <span className="kc-board-idle-reason">{reason}</span>
            {datasets.length > 0 ? <code>{datasets.join(' · ')}</code> : null}
            {(status === 'timeout' || status === 'error') && fetch.retry ? (
              <button type="button" className="kc-board-idle-retry" onClick={fetch.retry}>
                {t`重试`}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}
