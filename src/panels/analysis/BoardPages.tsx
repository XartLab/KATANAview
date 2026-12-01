// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { pageName, type Board, type BoardAction } from '../../analysis/board'

// 看板顶上的页签条（#2194「盘前盘中盘后」：盘前、盘中、盘后）：分页的看板才有。切页走 BoardAction 的 page，跟别的布局改动一样经 ctx.dispatch 存进设置。
// 页名按模板取（pageName），随界面语言变；页签的写法同格头里的组件页签（kc-board-tab），摆在整张看板顶上、占一条 28px 的细条。
export function BoardPages({ board, onAct }: { board: Board; onAct: (action: BoardAction) => void }) {
  const { t } = useLingui()
  if (!board.pages || board.pages.length < 2) return null
  const current = board.page ?? 0
  return (
    <div className="kc-board-pages" role="tablist" aria-label={t`看板的页`}>
      {board.pages.map((page, index) => (
        <button
          key={page.id}
          type="button"
          role="tab"
          aria-selected={index === current}
          className={`kc-board-tab${index === current ? ' is-on' : ''}`}
          onClick={() => onAct({ type: 'page', index })}
        >
          {pageName(board, index)}
        </button>
      ))}
    </div>
  )
}
