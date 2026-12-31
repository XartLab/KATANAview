// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/loss-limits.css'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { RuleInfo } from '../../analysis/adapters/RuleInfo'
import { useSelector } from '@tanstack/react-store'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { AccountSection } from './AccountSection'
import { HistoryDialog } from './HistoryDialog'
import { LimitDialog, type LimitDialogTarget } from './LimitDialog'
import { ResetDialog } from './ResetDialog'
import { limitRows, summarize } from '../ledger-tables/loss-limits-model'
import { useRiskViews } from '../ledger-tables/use-risk-views'
import { useDisplayZone } from '../../time/use-display-zone'

// 亏损限额面板（目录「表格」组的「风险管理」，设计卡 LossLimits，#338，决策记录 0021）：
// 每个账户的日亏 / 日盈 / 连亏 / 笔数 / 敞口 / 集中度限额、使用度、越限时的动作和状态；限额在这里设，经确认才生效，放宽有 24 小时冷却。
// 检查和下锁都在本机服务里的风控（这里只显示和发改设置的命令）；只有经网关的账户（回放、模拟、实盘）有限额，手工、导入的账户服务里没有，不在这里。

type Dialog = { type: 'limit'; accountId: string; target: LimitDialogTarget } | { type: 'history' } | { type: 'reset' }

export function LossLimitsBody({ ctx }: { ctx: PanelContext }) {
  // 内嵌时外层已有台账框。账户未选或已失效时也不能退回全量。
  if (ctx.instance.kind === 'accounts') return <LossLimitsContent accountId={String(ctx.settings.account ?? '')} />
  return (
    <LedgerFrame ctx={ctx}>
      <LossLimitsContent />
    </LedgerFrame>
  )
}

function LossLimitsContent({ accountId }: { accountId?: string }) {
  const { t } = useLingui()
  useDisplayZone()
  const host = usePanelHost()
  const { accounts, views, now } = useRiskViews(accountId)
  const scoped = accountId !== undefined
  const status = useSelector(host.execution.store, (state) => state.riskStatus)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const totals = useMemo(() => {
    let count = 0
    let breached = 0
    let near = 0
    for (const account of accounts) {
      const view = views.get(account.id)
      if (!view) continue
      const sum = summarize(limitRows(view, account))
      count += sum.count
      breached += sum.breached
      near += sum.near
    }
    return { count, breached, near }
  }, [accounts, views])
  const history = useMemo(() => [...views.values()].flatMap((view) => view.history), [views])
  const { count, breached, near } = totals
  const opened = dialog?.type === 'limit' ? accounts.find((account) => account.id === dialog.accountId) : undefined
  const openedView = dialog?.type === 'limit' ? views.get(dialog.accountId) : undefined

  const pending = (type: 'pending.confirm' | 'pending.cancel', id: string) => {
    void host.riskAction({ type, id }).then((result) => setMessage(result.message))
  }

  return (
    <div className="kc-ll">
      <header className="kc-ll-head">
        <strong>{t`亏损限额`}</strong>
        <span className="kc-ll-sub">{t`按账户 · 按日（日界线：当天 0 点；回放账户按回放的时刻）· 对策略引擎下的单无效`}</span>
        <Button size="sm" onClick={() => setDialog({ type: 'history' })}>
          {t`触发历史`}
        </Button>
      </header>
      {status === 'unreadable' && (
        <p className="kc-lt-note is-warn" role="alert">
          {scoped ? (
            t`风控设置暂时无法读取，请在独立的风险管理面板中检查。`
          ) : (
            <>
              {t`风控设置读不出来（被改坏了）：为了不悄悄当作没有限额，先不让改。要重新开始就重置。`}
              <Button size="sm" variant="danger" onClick={() => setDialog({ type: 'reset' })}>
                {t`重置风控设置`}
              </Button>
            </>
          )}
        </p>
      )}
      <p className="kc-ll-message" role="status">
        {message ?? ''}
      </p>
      <div className="kc-ll-list">
        {accounts.length === 0 ? (
          scoped ? (
            <p className="kc-lt-hint">{t`所选账户暂不可用，请切换账户`}</p>
          ) : (
            <NoAccountsHint />
          )
        ) : (
          accounts.map((account) => {
            const view = views.get(account.id)
            return view ? (
              <AccountSection
                key={account.id}
                account={account}
                view={view}
                now={now}
                onAdd={() => setDialog({ type: 'limit', accountId: account.id, target: { mode: 'edit', limit: null } })}
                onEdit={(row) =>
                  setDialog({ type: 'limit', accountId: account.id, target: { mode: 'edit', limit: row.limit } })
                }
                onDelete={(row) =>
                  setDialog({ type: 'limit', accountId: account.id, target: { mode: 'delete', limit: row.limit } })
                }
                onPending={pending}
              />
            ) : account.source === 'manual' || account.source === 'import' ? (
              <p key={account.id} className="kc-lt-hint">
                {t`${account.name}：单不是在这里下的（手工、导入的账户只记已经发生的成交），没有限额，限额管不到它。`}
              </p>
            ) : scoped ? (
              <p key={account.id} className="kc-lt-hint">{t`该账户当前没有风险视图。`}</p>
            ) : null
          })
        )}
      </div>
      {(!scoped || views.size > 0) && (
        <footer className="kc-ll-foot-line">
          <span>{t`${plural(count, { other: '# 条限额' })} · 越限 ${breached} · 接近 ${near}`}</span>
          <span>{t`越限时由本机服务自己拒单、锁账户，这里只显示和改设置`}</span>
          <RuleInfo
            text={t`日亏限额 = 今日已平净盈亏（含手续费）+ 今日新开仓位的浮动和开仓手续费 + 今日付出的资金费（收到的不抵亏损，逐笔分开看）；「今日」盈亏与日盈上限的资金费收付相抵。资金费仅计台账里已有的今日记录（OKX、币安与模拟盘目前还不自动记录），隔夜仓位的浮动和昨日开仓手续费不计。日亏的浮动按标记价和最新价里亏得多的算，敞口按标记价算，标「估算」`}
          />
        </footer>
      )}
      {dialog?.type === 'limit' && opened && openedView && (
        <LimitDialog
          account={opened}
          view={openedView}
          target={dialog.target}
          onClose={() => setDialog(null)}
          onDone={setMessage}
        />
      )}
      {!scoped && dialog?.type === 'reset' && (
        <ResetDialog
          onConfirm={() => {
            void host.execution.risk
              .reset()
              .then((result) => setMessage(result.ok ? t`风控设置已重置` : result.message))
            setDialog(null)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'history' && (
        <HistoryDialog history={history} accounts={accounts} onClose={() => setDialog(null)} />
      )}
    </div>
  )
}
