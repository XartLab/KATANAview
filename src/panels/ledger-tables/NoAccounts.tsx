// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useSyncExternalStore } from 'react'
import { localService } from '../../connections/service/local-service'
import { Button } from '../../ui/Button'
import { ConnectSuggestion } from '../kit/market/ConnectSuggestion'
import { PanelState } from '../kit/PanelState'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { useAccountsSyncing } from './use-ledger'

/**
 * 账户面板的空态：就地建议 + 一个「连接交易账户」。补录、导入在工具条的「台账」菜单里，这里不放（用户 2026-12-17：「太啰嗦了」）。
 * 本机服务在、还没有引擎连接时多一条不用密钥的路（#3324）：直接打开「策略引擎」表单，成交方式已选本机模拟撮合。
 */
export function NoAccounts({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const syncing = useAccountsSyncing()
  const hasEngine = useSelector(usePanelHost().store, (state) =>
    state.prefs.connections.some((item) => item.provider === 'engine'),
  )
  const status = () => localService.get().status
  const service = useSyncExternalStore(localService.subscribe, status, status)
  const trial = service === 'connected' && !hasEngine
  if (syncing) return <PanelState title={t`正在同步账户…`} />
  return (
    <PanelState
      title={t`还没有连接交易账户`}
      actions={
        <>
          <Button
            variant="primary"
            onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}
          >
            {t`连接交易账户`}
          </Button>
          {trial && (
            <Button
              onClick={() =>
                ctx.openDialog({
                  type: 'connections',
                  page: 'connections',
                  add: { provider: 'engine', matching: 'sandbox' },
                })
              }
            >
              {t`用本机模拟试跑`}
            </Button>
          )}
        </>
      }
    >
      {trial && <p>{t`没有交易所账户也能试：连「策略引擎」，用本机模拟撮合，只读公开行情，不用密钥。`}</p>}
      <ConnectSuggestion provider="qmt" ctx={ctx} />
    </PanelState>
  )
}
