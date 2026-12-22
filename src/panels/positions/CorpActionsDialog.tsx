// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { useDisplayZone } from '../../time/use-display-zone'
import type { PanelDialogProps } from '../kit/types'
import { CorpActions, readCorpData, useCorpEntries } from '../ledger-tables/CorpActions'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { asPnlFillsParams } from './PnlFillsDialog'

// 一条仓位的公司行为（#2984）：仓位簿点代码旁的「除权」打开。params 同「盈亏由哪些成交构成」：{ sources, label }。

export function CorpActionsDialog({ open, onClose, params }: PanelDialogProps) {
  const { t } = useLingui()
  const target = asPnlFillsParams(params)
  const zone = useDisplayZone()
  const entries = useCorpEntries({ sources: target?.sources ?? [] })
  const { accounts } = useLedgerRead(readCorpData)
  const currencyOf = (accountId: string) => accounts.find((account) => account.id === accountId)?.currency ?? ''
  const multi = new Set(entries.map((entry) => entry.instrument)).size > 1
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`公司行为：${target?.label ?? ''}`}
      // 这个对话框没有状态可说，不画标题前的状态灯（同确认框）
      plain
      description={t({
        message:
          '除权除息由模拟盘在除权日零点与每天 15:05 核对方案后追加记录，不改历史成交：送转按每 10 股的数折算、成本不变；红利从除权日起计入净值，到账时不扣税，卖出时按持有期补扣。',
        context: 'tooltip',
      })}
      width={720}
      className="kc-lt-dialog"
      footer={
        <>
          <span className="k-spacer" />
          <Button onClick={onClose}>{t`关闭`}</Button>
        </>
      }
    >
      <div className="kc-corp-dialog">
        {entries.length === 0 ? (
          <p>{t`这条仓位没有公司行为记录。`}</p>
        ) : (
          <CorpActions entries={entries} currency={currencyOf} zone={zone} multi={multi} heading={false} />
        )}
      </div>
    </ConsoleDialog>
  )
}
