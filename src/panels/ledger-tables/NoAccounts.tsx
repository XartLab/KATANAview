// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSyncExternalStore } from 'react'
import { engineStageText } from '../../connections/service/engine-process'
import { localService } from '../../connections/service/local-service'
import { Button } from '../../ui/Button'
import { ConnectSuggestion } from '../kit/market/ConnectSuggestion'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { useEngineProcess, type EngineProcess } from '../kit/use-engine-process'
import { useAccountsSyncing } from './use-ledger'

/**
 * 账户面板的空态：就地建议 + 一个「连接交易账户」。补录、导入在工具条的「台账」菜单里，这里不放（用户 2026-12-17：「太啰嗦了」）。
 * 本机服务在、还没有引擎连接时多一条不用密钥的路（#3324）：直接打开「策略引擎」表单，成交方式已选本机模拟撮合。
 * 有引擎连接而它没在跑：照实写它在启动、起不来（带原因）还是断开了，给下一步，不再说「还没有连接交易账户」。
 */
export function NoAccounts({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const syncing = useAccountsSyncing()
  const engine = useEngineProcess()
  const status = () => localService.get().status
  const service = useSyncExternalStore(localService.subscribe, status, status)
  if (syncing) return <PanelState title={t`正在同步账户…`} />
  if (service === 'connected' && engine && engine.phase !== 'running')
    return <EngineNotRunning ctx={ctx} engine={engine} />
  const trial = service === 'connected' && !engine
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

function EngineNotRunning({ ctx, engine }: { ctx: PanelContext; engine: EngineProcess }) {
  const { t } = useLingui()
  const { phase, row, failure, connection } = engine
  const settings = (
    <Button onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', connection: connection.id })}>
      {t`引擎设置`}
    </Button>
  )
  if (phase === 'starting' || phase === 'restarting')
    return (
      <PanelState title={t`策略引擎正在启动…`} actions={settings}>
        <p>{engineStageText(row?.stage) ?? row?.reason}</p>
      </PanelState>
    )
  const failed = phase === 'failed'
  const reason = failure || (failed ? row?.reason : undefined)
  return (
    <PanelState
      title={failed ? t`策略引擎没有起来` : t`策略引擎已断开`}
      actions={
        <>
          <Button variant="primary" onClick={failed ? engine.restart : engine.start}>
            {failed ? t`重新启动` : t`连接`}
          </Button>
          {settings}
          <Button
            onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: { paperMarket: 'ashare' } })}
          >
            {t`改开模拟盘账户`}
          </Button>
        </>
      }
    >
      {reason && <p>{reason}</p>}
    </PanelState>
  )
}
