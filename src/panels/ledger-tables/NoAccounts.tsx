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
import { useLocalServiceDisconnected } from '../kit/use-service-down'
import { useAccountsSyncing, useHasKnownAccounts } from './use-ledger'

/**
 * 账户面板的空态：就地建议 + 一个「连接交易账户」。补录、导入在工具条的「台账」菜单里，这里不放（用户 2026-12-17：「太啰嗦了」）。
 * 本机服务在、还没有引擎连接时多一条不用密钥的路（#3324）：直接开一个本机模拟账户，不要策略引擎（安装包不带引擎，
 * 走引擎那条路要先填文件夹，第一次用的人过不去）。
 * 有引擎连接而它没在跑：照实写它在启动、起不来（带原因）还是断开了，给下一步，不再说「还没有连接交易账户」。
 */
export function NoAccounts({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const syncing = useAccountsSyncing()
  const serviceDown = useLocalServiceDisconnected()
  const known = useHasKnownAccounts()
  const engine = useEngineProcess()
  const status = () => localService.get().status
  const service = useSyncExternalStore(localService.subscribe, status, status)
  if (syncing) return <PanelState title={t`正在同步账户…`} />
  if (serviceDown)
    return (
      <PanelState title={t`本机服务断了`}>
        <p>{known ? t`正在重连并同步账户…` : t`正在重连本机服务，连上后自动恢复。`}</p>
      </PanelState>
    )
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
                  add: { paperMarket: 'crypto' },
                })
              }
            >
              {t`开本机模拟账户`}
            </Button>
          )}
        </>
      }
    >
      {trial && <p>{t`没有交易所账户也能试：在本机模拟成交，不用密钥。`}</p>}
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
            {t`改开本机模拟账户`}
          </Button>
        </>
      }
    >
      {reason && <p>{reason}</p>}
    </PanelState>
  )
}
