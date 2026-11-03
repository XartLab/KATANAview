// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { Account } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { ConfirmButton } from '../ledger-tables/ConfirmButton'
import { formatDateTimeOrDash } from '../ledger-tables/journal-view'
import { usePanelHost } from '../kit/host'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { EstimateBadge } from '../kit/EstimateBadge'
import { useReplayZoneFor } from './replay-zone'

// 暂停着的回放交易（退出回放、刷新页面后留下的）：继续要先开始回放，回放时刻不能比它记到的最后一刻早（Gateway 校验，接不上会说原因）；
// 也可以直接结束（有成交就弹结果）或删掉。

export function PausedList({ accounts, replaying }: { accounts: readonly Account[]; replaying: boolean }) {
  const host = usePanelHost()
  const { t } = useLingui()
  const [message, setMessage] = useState<string | null>(null)
  const zoneFor = useReplayZoneFor()
  if (accounts.length === 0) return null
  const run = (pending: Promise<{ ok: boolean; message?: string }>) =>
    void pending.then((result) => setMessage(result.ok ? null : (result.message ?? t`没做成`)))
  return (
    <ul className="kc-rt-paused" aria-label={t`暂停着的回放交易`}>
      <h4>{t`暂停着的回放交易（${accounts.length}）`}</h4>
      {accounts.map((account) => {
        const meta = account.replay
        const trades = host.ledger.queryAll({ kind: 'trades', account: account.id }).length
        return (
          <li key={account.id}>
            <span className="kc-rt-paused-name">
              {account.name}
              {meta?.fidelity === 'bar' && (
                <>
                  {' '}
                  <EstimateBadge />
                </>
              )}
              <small>
                {meta
                  ? t`${instrumentCode(meta.instrument)} · 记到 ${formatDateTimeOrDash(meta.lastTime, zoneFor(meta.instrument))} · `
                  : ''}
                {t`${plural(trades, { other: '# 笔成交' })}`}
              </small>
            </span>
            <Button
              size="sm"
              variant="primary"
              disabled={!replaying}
              title={
                replaying
                  ? t({ message: '接着这次回放交易做：账户和挂单接回来', context: 'tooltip' })
                  : t({ message: '先在图表上开始回放，再继续', context: 'tooltip' })
              }
              onClick={() => run(host.execution.resumeReplayAccount(account.id))}
            >
              {t`继续`}
            </Button>
            <ConfirmButton
              label={t`结束`}
              confirmLabel={t`确认结束？`}
              onConfirm={() => run(host.execution.finishReplayAccount(account.id))}
            />
            <ConfirmButton
              label={t`删除记录`}
              confirmLabel={t`确认删除？`}
              onConfirm={() => run(host.execution.deleteReplayRecord(account.id))}
            />
          </li>
        )
      })}
      {message && (
        <li role="status" className="kc-rt-note is-warn">
          {message}
        </li>
      )}
    </ul>
  )
}
