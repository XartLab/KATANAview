// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PanelDialogProps } from '../kit/types'
import { AccountReportDialog } from '../ledger-tables/AccountReportDialog'
import { orderReportCsv, readOrderReport } from './order-report'

export function OrderReportDialog({ open, onClose }: PanelDialogProps) {
  const { t } = useLingui()
  return (
    <AccountReportDialog
      open={open}
      onClose={onClose}
      title={t`导出订单报告`}
      description={t`读取所选账户的全部台账委托和拒绝意图，不受订单表的筛选、折叠及显示条数影响。`}
      hint={t`导出本机已记入台账的记录，不向交易所补取历史；包含完整品种、母单编号及 UTC 时间；空值表示台账未记或不适用。`}
      empty={t`这个账户没有订单记录`}
      preview={(count) => t`将导出 ${count} 行（包含母单、子单与被拒绝的意图）`}
      read={readOrderReport}
      csv={orderReportCsv}
      filename="orders-report.csv"
    />
  )
}
