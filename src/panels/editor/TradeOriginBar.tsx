// SPDX-License-Identifier: AGPL-3.0-only
import { PnlText } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import type { BacktestTrade } from '../../connections/sources/research'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { signed } from '../kit/number-text'
import type { TradeOrigin } from './trade-origin'

export function TradeOriginBar({
  trade,
  origin,
  sourceChanged,
  onJump,
  onClose,
}: {
  trade: BacktestTrade
  origin: TradeOrigin
  sourceChanged: boolean
  onJump: (line: number) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const sideLabel = trade.side === 'long' ? t`多` : t`空`
  const entryPrimary = origin.entryLines[0]
  const exitPrimary = origin.exitLines[0]
  const sep = t`、`
  const entryText = origin.entryLines.join(sep)
  const exitText = origin.exitLines.join(sep)

  return (
    <div
      className="kc-editor-origin"
      role="status"
      data-testid="editor-trade-origin"
      data-trade-origin-line={entryPrimary !== undefined ? String(entryPrimary) : undefined}
    >
      <span className="kc-editor-origin-head">
        <strong>{t`交易 #${trade.id + 1}`}</strong>
        <span>{sideLabel}</span>
        <PnlText as="strong" value={trade.pnl}>
          {signed(trade.pnl)}
        </PnlText>
      </span>
      <span className="kc-editor-origin-links">
        {entryPrimary !== undefined ? (
          <Button size="sm" variant="ghost" onClick={() => onJump(entryPrimary)}>
            {t`进场 第 ${entryText} 行`}
          </Button>
        ) : (
          <span className="kc-editor-origin-note">{t`未定位到进场代码行`}</span>
        )}
        {!trade.open &&
          (origin.systemExit === 'margin-call' ? (
            <span className="kc-editor-origin-note">{t`出场：强平`}</span>
          ) : origin.systemExit === 'ruined' ? (
            <span className="kc-editor-origin-note">{t`出场：爆仓`}</span>
          ) : exitPrimary !== undefined ? (
            <Button size="sm" variant="ghost" onClick={() => onJump(exitPrimary)}>
              {t`出场 第 ${exitText} 行`}
            </Button>
          ) : null)}
        {(origin.entryAmbiguous || origin.exitAmbiguous) && (
          <span className="kc-editor-origin-note">{t`多处同名下单`}</span>
        )}
        {sourceChanged && <span className="kc-editor-origin-note">{t`脚本已改，行号仅供参考`}</span>}
      </span>
      <IconButton label={t`取消交易定位`} onClick={onClose}>
        <X />
      </IconButton>
    </div>
  )
}
