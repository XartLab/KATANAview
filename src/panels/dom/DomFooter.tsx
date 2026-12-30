// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Lock, LockOpen, X } from 'lucide-react'
import { motion } from 'motion/react'
import { IconButton } from '../../ui/IconButton'
import type { PanelTrading } from '../ledger-tables/use-panel-trading'

// 盘口底栏（照 TradingView 新版盘口，用户 2026-12-17 的截图 02-dom）：× 撤全部买单、买量合计、锁、卖量合计、× 撤全部卖单。
// 合计跟压力条同一个范围（画出来的那些档）。锁：锁着 = 跟着买一走；点开停在这一屏，再点回到中间、重新锁上
// （TradingView 帮助中心把这个位置写成「回到中间」按钮，wiki Depth_Of_Market_(DOM) 的 [6]，2026-12-18 读）。

export function DomFooter({
  trading,
  bidTotal,
  askTotal,
  follow,
  onLock,
}: {
  trading: PanelTrading
  bidTotal: string
  askTotal: string
  follow: boolean
  onLock: () => void
}) {
  const { t } = useLingui()
  const buys = trading.marks.some((mark) => mark.side === 'buy')
  const sells = trading.marks.some((mark) => mark.side === 'sell')
  return (
    <div className="kc-dom-foot" role="group" aria-label={t`盘口底栏`}>
      {trading.account && (
        <IconButton
          label={t`撤全部买单`}
          className="kc-dom-foot-cancel"
          disabled={!trading.ready || !buys}
          onClick={() => trading.cancelSide('buy')}
        >
          <X />
        </IconButton>
      )}
      <span className="kc-dom-foot-total is-buy" aria-label={t`买量合计 ${bidTotal || '—'}`}>
        {bidTotal || '—'}
      </span>
      <IconButton
        label={follow ? t`跟着买一走：点一下停在这里` : t`停在这里：点一下回到中间`}
        aria-pressed={follow}
        className="kc-dom-foot-lock"
        onClick={onLock}
      >
        {/* 换图标时轻轻弹一下：锁开了、锁上了要看得出来 */}
        <motion.span
          key={follow ? 'lock' : 'open'}
          className="kc-dom-foot-icon"
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', duration: 0.25, bounce: 0.3 }}
        >
          {follow ? <Lock /> : <LockOpen />}
        </motion.span>
      </IconButton>
      <span className="kc-dom-foot-total is-sell" aria-label={t`卖量合计 ${askTotal || '—'}`}>
        {askTotal || '—'}
      </span>
      {trading.account && (
        <IconButton
          label={t`撤全部卖单`}
          className="kc-dom-foot-cancel"
          disabled={!trading.ready || !sells}
          onClick={() => trading.cancelSide('sell')}
        >
          <X />
        </IconButton>
      )}
    </div>
  )
}
