// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '../../ui/Button'
import { useLingui } from '@lingui/react/macro'
import { boardText, type Board } from '../../analysis/board'
import { boardAge, keepBoard, upgradeBoard } from '../../analysis/board-upgrade'

/**
 * 改过布局的旧看板：不替人换，写一句「有新版面」，一点就换；换完写「已换成新版面」，能撤销。
 * 没改过的读出来就是新版面（analysis/board-upgrade.ts），不经过这里。
 */
export function BoardUpdate({
  board,
  replaced,
  onChange,
  onDismiss,
}: {
  board: Board
  /** 刚换过：换之前的布局。 */
  replaced: string | null
  onChange: (board: string, replaced: string | null) => void
  onDismiss: () => void
}) {
  const { t } = useLingui()
  if (replaced !== null)
    return (
      <div className="kc-board-banner" role="status">
        <b>{t`已换成新版面`}</b>
        <Button size="sm" onClick={() => onChange(replaced, null)}>
          {t`撤销`}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          {t`知道了`}
        </Button>
      </div>
    )
  if (boardAge(board) !== 'custom') return null
  return (
    <div className="kc-board-banner" role="status">
      <b>{t`有新版面`}</b>
      <span>{t`你改过这张看板的布局，所以没有自动换`}</span>
      <Button size="sm" onClick={() => onChange(boardText(upgradeBoard(board)), boardText(board))}>
        {t`换成新版面`}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onChange(boardText(keepBoard(board)), null)}>
        {t`留着现在的`}
      </Button>
    </div>
  )
}
