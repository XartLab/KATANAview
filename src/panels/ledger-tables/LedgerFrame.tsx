// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { ConnectSuggestion } from '../kit/market/ConnectSuggestion'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { useAccountsSyncing, useLedgerState } from './use-ledger'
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
  const state = useLedgerState()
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
        <p>{t`这份代码读不懂库里的格式，为了不丢你敲进去的记录，台账先只读。先导出，再重置，然后用导入把记录放回来。`}</p>
      </PanelState>
    )
  return (
    <div className="kc-lt">
      {state === 'unavailable' && (
        <p className="kc-lt-note is-warn" role="status">
          {t`浏览器不让存数据（隐私窗口等）：记录只在这次打开页面期间有，关掉就没了。要留就导出整库。`}
        </p>
      )}
      {state === 'unsaved' && (
        <p className="kc-lt-note is-warn" role="status">
          {t`上一次改动没存下，只在这次打开页面期间有。先导出整库，再查浏览器的存储空间。`}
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
  if (syncing) return <PanelState title={t`正在同步账户…`} />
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
