// SPDX-License-Identifier: AGPL-3.0-only
import { HoldToConfirm } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { readLiveOrders, readPositions } from '../ledger-tables/ledger-view'
import { useLedgerRead, useLedgerState } from '../ledger-tables/use-ledger'
import { countOpenPositions, ESTOP_HOLD_MS, estopTone } from './monitor-model'

/**
 * 急停常驻（它调的是全局 risk.estop()：上交易锁、撤所有账户的挂单，不只停策略实例，#2358 审查）。
 * 有没停的实例、活动挂单或未平仓位时是危险色，三样都没有时是中性色（estopTone，纯函数）；台账没就绪（不知道有没有）按危险色。
 */
export function EstopButton({
  instances,
  onConfirm,
}: {
  instances: readonly { state: string }[] | null
  onConfirm: () => void
}) {
  const { t } = useLingui()
  const ledger = useLedgerState()
  const orders = useLedgerRead(readLiveOrders)
  const positions = useLedgerRead(readPositions)
  const known = ledger === 'ready' || ledger === 'unsaved'
  const tone = estopTone({
    instances,
    workingOrders: known ? orders.length : null,
    openPositions: known ? countOpenPositions(positions) : null,
  })
  return (
    <HoldToConfirm
      holdMs={ESTOP_HOLD_MS}
      onConfirm={onConfirm}
      tone={tone === 'danger' ? 'danger' : 'default'}
      hint={t`按住 ${ESTOP_HOLD_MS / 1000} 秒确认：锁交易、停引擎、撤挂单（止损留着，不平仓）`}
    >
      {t`急停`}
    </HoldToConfirm>
  )
}
