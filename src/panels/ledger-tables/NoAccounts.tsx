// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { ConnectSuggestion } from '../kit/market/ConnectSuggestion'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { useAccountsSyncing } from './use-ledger'

/** 账户面板的空态：就地建议 + 一个「连接交易账户」。补录、导入在工具条的「台账」菜单里，这里不放（用户 2026-12-17：「太啰嗦了」）。 */
export function NoAccounts({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const syncing = useAccountsSyncing()
  if (syncing) return <PanelState title={t`正在同步账户…`} />
  return (
    <PanelState
      title={t`还没有连接交易账户`}
      actions={
        <Button variant="primary" onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}>
          {t`连接交易账户`}
        </Button>
      }
    >
      <ConnectSuggestion provider="qmt" ctx={ctx} />
    </PanelState>
  )
}
