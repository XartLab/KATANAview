// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { ConnectSuggestion } from '../kit/market/ConnectSuggestion'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { useLocalServiceDisconnected } from '../kit/use-service-down'
import { readAccounts } from './ledger-view'
import {
  rememberAccounts,
  useAccountsSyncing,
  useHasKnownAccounts,
  useLedgerRead,
  useLedgerState,
} from './use-ledger'
import { AccountStrip } from './AccountStrip'

// 四张表共用的外框：台账还在加载、旧格式只读、存不下时的说明。台账本身的状态在 ledger-store.ts（决策记录 0014）。

export function LedgerFrame({
  ctx,
  children,
  notes,
  strip = false,
}: {
  ctx: PanelContext
  children: ReactNode
  /** 表上方的说明行（例如双向持仓账户不对账）。 */
  notes?: ReactNode
  /** 表上面画账户条（仓位、订单、成交、账户四张表，照 TradingView 账户管理器）。 */
  strip?: boolean
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const state = useLedgerState()
  const serviceDown = useLocalServiceDisconnected()
  const synced = useSelector(host.execution.store, (item) => item.ledgerSynced)
  const accounts = useLedgerRead(readAccounts)
  useEffect(() => {
    if (synced) rememberAccounts(accounts.length)
  }, [synced, accounts.length])
  if (state === 'loading') return <PanelState tag={t({ message: '加载', context: 'status' })} title={t`台账加载中`} />
  if (state === 'locked')
    return (
      <PanelState
        tag={t`只读`}
        title={t`台账是旧格式`}
        actions={
          <>
            <Button onClick={() => ctx.openPanelDialog('export')}>{t`导出整库…`}</Button>
            <Button onClick={() => ctx.openPanelDialog('reset')}>{t`重置台账…`}</Button>
          </>
        }
      >
        <p>{t`代码读不懂库格式，为免丢记录台账先只读，先导出再重置，最后用导入把记录放回来`}</p>
      </PanelState>
    )
  return (
    <div className="kc-lt">
      {state === 'unavailable' && (
        <p className="kc-lt-note is-warn" role="status">
          {t`浏览器不让存数据，比如隐私窗口，记录只在本次打开期间有，要留就导出整库`}
        </p>
      )}
      {state === 'unsaved' && (
        <p className="kc-lt-note is-warn" role="status">
          {t`上次改动没存下，只在本次打开期间有，先导出整库，再查浏览器存储空间`}
        </p>
      )}
      {serviceDown && (
        <p className="kc-lt-note is-warn" role="status">
          {t`本机服务断了，正在重连，数据暂不更新`}
        </p>
      )}
      {strip && <AccountStrip privacy={ctx.settings.privacy === true} />}
      {notes}
      <div className="kc-lt-body">{children}</div>
    </div>
  )
}

/**
 * 账户面板以外的台账面板没有账户时的提示。给了 ctx 的（委托、成交、持仓、交易日志）带「添加账户」按钮，
 * 再加一行就地建议（决策记录 0062）：探到 QMT 就点一下连上。
 */
export function NoAccountsHint({ ctx }: { ctx?: Pick<PanelContext, 'openDialog'> } = {}) {
  const { t } = useLingui()
  const syncing = useAccountsSyncing()
  const serviceDown = useLocalServiceDisconnected()
  const known = useHasKnownAccounts()
  if (syncing) return <PanelState title={t`正在同步账户…`} />
  if (serviceDown)
    return (
      <PanelState title={t`本机服务断了`}>
        <p>{known ? t`正在重连并同步账户…` : t`正在重连本机服务，连上后自动恢复。`}</p>
      </PanelState>
    )
  return (
    <PanelState
      title={t`还没有账户`}
      actions={
        ctx && (
          <Button
            variant="primary"
            onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}
          >
            {t`连接交易账户`}
          </Button>
        )
      }
    >
      {ctx && <ConnectSuggestion provider="qmt" ctx={ctx} />}
    </PanelState>
  )
}
