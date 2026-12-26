// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { boardText, type Board } from '../../analysis/board'
import { keepBoard, updateBanner, upgradeBoard } from '../../analysis/board-upgrade'
import { Button } from '../../ui/Button'

/**
 * 改过布局的旧看板：不替人换，写一句「有新版面」，一点就换；换完写「已换成新版面」，能撤销，刷新后也能，直到点「知道了」。
 * 换完又改过布局就收起撤销：放回去会把后来的改动一起丢掉。没改过的读出来就是新版面（analysis/board-upgrade.ts），不经过这里。
 */
export function BoardUpdate({
  board,
  before,
  onChange,
}: {
  board: Board
  /** 换之前的布局（面板设置 boardBefore）；没换过、撤销了、点过「知道了」是空串。 */
  before: string
  /** board 不写是布局不动。 */
  onChange: (next: { board?: string; before: string }) => void
}) {
  const { t } = useLingui()
  const banner = updateBanner(board, before)
  // 点了按钮，那条提示就换成另一条：焦点跟到新一条的第一个按钮，键盘不用重新找。
  const root = useRef<HTMLDivElement>(null)
  const pressed = useRef(false)
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    root.current?.querySelector('button')?.focus()
  }, [banner])
  const press = (next: { board?: string; before: string }) => {
    pressed.current = true
    onChange(next)
  }
  if (banner === 'done')
    return (
      <div key="done" ref={root} className="kc-board-banner" role="status">
        <b>{t`已换成新版面`}</b>
        <Button size="sm" onClick={() => press({ board: before, before: '' })}>
          {t`撤销`}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => press({ before: '' })}>
          {t`知道了`}
        </Button>
      </div>
    )
  if (banner === null) return null
  return (
    <div key="offer" ref={root} className="kc-board-banner" role="status">
      <b>{t`有新版面`}</b>
      <span>{t`你改过这张看板的布局，所以没有自动换`}</span>
      <Button size="sm" onClick={() => press({ board: boardText(upgradeBoard(board)), before: boardText(board) })}>
        {t`换成新版面`}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => press({ board: boardText(keepBoard(board)), before: '' })}>
        {t`留着现在的`}
      </Button>
    </div>
  )
}
