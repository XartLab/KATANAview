// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Maximize2, Minimize2, Plus, Table2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { BoardAction, BoardTile as Tile } from '../../analysis/board'
import type { PanelContext } from '../kit/types'
import { BRIEF_TOOLS } from '../../analysis/brief/doc'
import { AnalysisBody } from './AnalysisBody'
import { BriefTile } from './BriefTile'
import { boardToolName } from './board-tool-name'

// 看板的一格：一行细的头（一个工具时是名字，叠了几个时是页签），下面是那份分析工具本身（跟单放一个分析面板是同一个正文）。
// 头上的控件平时不显示，指到这一格或焦点进来才出（照 OpenBB Workspace 的组件头，docs.openbb.co/workspace，2026-11-11 读）：
// 看原数、放大；编辑布局时换成加页签、移除，头是拖动的把手（位置与大小由 BoardBody 里的网格管）。

export function BoardTile({
  ctx,
  tile,
  edit,
  maximized,
  onAct,
  onMaximize,
  onAddTab,
}: {
  ctx: PanelContext
  tile: Tile
  edit: boolean
  maximized: boolean
  onAct: (action: BoardAction) => void
  onMaximize: () => void
  onAddTab: () => void
}) {
  const { t } = useLingui()
  const [raw, setRaw] = useState(false)
  const tool = tile.tools[tile.active] ?? tile.tools[0]
  const name = boardToolName(tool)
  // 稿件格（#1802）：早报、复盘总结、明日验证画专门的格子体，没有「原数」。
  const brief = BRIEF_TOOLS[tool] as (typeof BRIEF_TOOLS)[string] | undefined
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
      className={`kc-board-tile${tile.role ? ` is-${tile.role}` : ''}${maximized ? ' is-max' : ''}`}
      aria-label={name}
      data-tile={tile.id}
    >
      <header className="kc-board-tile-head">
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
        {brief ? <BriefTile key={tool} ctx={inner} module={brief} /> : <AnalysisBody key={tool} ctx={inner} />}
      </div>
    </section>
  )
}
