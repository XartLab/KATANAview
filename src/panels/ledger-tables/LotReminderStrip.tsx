// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Bell } from 'lucide-react'
import { useAlertBook } from '../../connections/service/use-alert-mirror'
import { Button } from '../../ui/Button'
import { instrumentCode } from './ledger-view'
import { lotAvailability } from './lot-reminders'
import '../../styles/lot-reminders.css'

// 账户面板「仓位」页底下的持仓提醒入口（#3067）：仓位表是 KatanaUI 的 PositionsTable，0.8 的行操作只有平仓与止盈止损两格、
// 没有给应用加按钮的插槽（应搬到 KatanaUI：行操作插槽），所以 A 股多头仓位在表下一行一个「设持仓提醒…」，铃上写生效几条。
// 独立的仓位簿（PositionsBody）在行尾直接有铃。

export function LotReminderStrip({
  account,
  legs,
  onOpen,
}: {
  account: Pick<Account, 'costMethod'>
  legs: readonly { accountId: string; instrument: string; qty: string }[]
  onOpen: (leg: { accountId: string; instrument: string }) => void
}) {
  const { t } = useLingui()
  const alerts = useAlertBook().alerts
  const rows = legs.flatMap((leg) => {
    const state = lotAvailability(leg, account, alerts)
    return state ? [{ leg, state }] : []
  })
  if (rows.length === 0) return null
  return (
    <ul className="kc-lot-strip" aria-label={t`持仓提醒`}>
      {rows.map(({ leg, state }) => {
        const code = instrumentCode(leg.instrument)
        return (
          <li key={leg.instrument}>
            <Bell aria-hidden="true" className={state.count > 0 ? 'is-set' : undefined} />
            <b>{code}</b>
            <span>
              {state.count > 0 ? t`${plural(state.count, { other: '按买入批次 # 条提醒生效' })}` : t`还没设持仓提醒`}
            </span>
            <Button
              size="sm"
              disabled={!state.ok}
              title={state.ok ? undefined : state.why}
              aria-label={t`设持仓提醒：${code}`}
              onClick={() => onOpen(leg)}
            >
              {t`设持仓提醒…`}
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
