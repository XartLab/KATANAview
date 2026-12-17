// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { ConnectSuggestion } from '../kit/ConnectSuggestion'
import { PanelState } from '../kit/PanelState'
import { startReplayFromPanel } from '../kit/start-replay'
import type { PanelContext } from '../kit/types'
import { useAccountsSyncing } from './use-ledger'

/**
 * 账户面板的空态（只有它放入口）。其余台账面板没有账户时用 NoAccountsHint，不重复放这几个入口（#1076）。
 * 两种空态（#1459 决策 10）：同步中（本机服务的台账首推还没到）写「正在同步账户…」；没有账户写「还没有连接交易账户」。
 * 主按钮是「连接交易账户」（打开连接窗并直接进添加的提供方卡片页，#1671）：账户来自连接，不是自己记（用户 2026-10-30 定首屏以行情为主，#1452）；
 * 次按钮「用回放练习」走图表的回放入口；手动补录成交、导入 CSV 降成一行小链接。
 * 账户是什么、为什么只记不下单这些细节在帮助里（docs/user/trade-tables.md），空态里不讲。
 */
export function NoAccounts({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const syncing = useAccountsSyncing()
  // 同步中：本机服务的账户记录还在路上，这时说「还没有连接」是错的，也不放连接入口
  if (syncing) return <PanelState title={t`正在同步账户…`} />
  return (
    <PanelState title={t`还没有连接交易账户`}>
      <p>{t`连上交易账户后，仓位、订单和成交来自账户；账户是只读还是能下单，连接窗里逐个写明。`}</p>
      <ConnectSuggestion provider="qmt" ctx={ctx} />
      <div className="kc-panel-state-actions">
        <Button variant="primary" onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}>
          {t`连接交易账户`}
        </Button>
        <Button onClick={() => startReplayFromPanel(host, ctx.workspaceId)}>{t`用回放练习`}</Button>
      </div>
      <div className="kc-panel-state-links">
        <span>{t`手动记录：`}</span>
        <Button variant="link" onClick={() => ctx.openPanelDialog('execution')}>
          {t`补录成交…`}
        </Button>
        <Button variant="link" onClick={() => ctx.openPanelDialog('import')}>
          {t`导入 CSV…`}
        </Button>
      </div>
    </PanelState>
  )
}
