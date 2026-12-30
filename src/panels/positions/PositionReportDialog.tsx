// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PanelDialogProps } from '../kit/types'
import { AccountReportDialog } from '../ledger-tables/AccountReportDialog'
import { positionReportCsv, readPositionReport } from './position-report'

export function PositionReportDialog({ open, onClose }: PanelDialogProps) {
  const { t } = useLingui()
  return (
    <AccountReportDialog
      open={open}
      onClose={onClose}
      title={t`导出台账仓位报告`}
      description={t`读取所选账户已记入本机台账的全部当前持仓，不受仓位表的分组、折叠及显示条数影响。`}
      hint={t`仅含台账推导的持仓数量和开仓均价，不含行情估值、在途委托、已平仓记录或交易所分仓快照（含已同步）；空值表示未记录或不适用；如有差异，请在交易所核对。`}
      accountNote={(account) =>
        account.venue?.positions !== undefined || account.venue?.mismatch.length
          ? t`台账与场所仓位表可能不一致；本文件不含场所分仓，不能代替场所持仓报表。`
          : null
      }
      empty={t`这个账户没有台账持仓`}
      preview={(count) => t`将导出 ${count} 行台账持仓`}
      read={readPositionReport}
      csv={positionReportCsv}
      filename="positions-report.csv"
    />
  )
}
