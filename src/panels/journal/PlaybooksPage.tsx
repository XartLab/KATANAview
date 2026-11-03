// SPDX-License-Identifier: AGPL-3.0-only
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { type LedgerAction, type Playbook, statsByPlaybook } from '@katanaview/ledger'
import { zonedClock } from '../../time/clock'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { PanelState } from '../kit/PanelState'
import { ConfirmButton } from '../ledger-tables/ConfirmButton'
import { formatAmount, formatPercent, formatPnl, formatRatio, pnlClass } from '../ledger-tables/journal-view'
import { PlaybookDialog } from './PlaybookDialog'
import type { TripRow } from './trips-view'
import type { LedgerOutcome } from '../../ledger/outcome'

// 剧本页（照 ATAS X Playbooks，#232 实测：标题「Create and track performance of your trading strategies」、Add Playbook、
// 空态「No playbooks yet」）：增删改剧本，每个剧本的净盈亏、胜率、笔数、盈亏比、平均盈亏。
// 统计用的行是按时段、账户、品种过滤后的（剧本过滤不管用：这一页就是按剧本分开看），币种跟统计页选的那一种。

export function PlaybooksPage({
  playbooks,
  rows,
  currency,
  annualDays,
  act,
}: {
  playbooks: readonly Playbook[]
  /** 已按时段、账户、品种过滤、没按剧本过滤的交易（按一笔算）。 */
  rows: readonly TripRow[]
  currency: string
  annualDays: number
  act: (action: LedgerAction) => LedgerOutcome
}) {
  // undefined：对话框关着；null：新建；Playbook：编辑
  const [editing, setEditing] = useState<Playbook | null | undefined>(undefined)
  const { t } = useLingui()
  const [message, setMessage] = useState<string | null>(null)
  const clock = zonedClock(useDisplayZone())
  const stats = useMemo(
    () => statsByPlaybook(rows, currency, { clock, annualDays }),
    [rows, currency, annualDays, clock],
  )
  const unfiled = stats.get(null)
  const remove = (playbook: Playbook) => {
    const result = act({ type: 'playbook.delete', id: playbook.id })
    setMessage(result.message ?? null)
  }
  return (
    <div className="kc-jr-playbooks">
      <header className="kc-jr-pb-head">
        <div>
          <h3>{t`交易剧本`}</h3>
          <p>{t`创建剧本，分别看每一套交易打法的成绩。在「日志」页给每笔平仓选剧本。`}</p>
        </div>
        <Button variant="primary" onClick={() => setEditing(null)}>
          <Plus aria-hidden="true" /> {t`新建剧本`}
        </Button>
      </header>
      {message && (
        <p className="kc-jr-note-line" role="status">
          {message}
        </p>
      )}
      {playbooks.length === 0 ? (
        <PanelState
          title={t`还没有剧本`}
          actions={
            <Button variant="primary" onClick={() => setEditing(null)}>
              {t`新建剧本`}
            </Button>
          }
        >
          <p>{t`给自己的交易打法起个名字，把成交归到它下面，就能看每个打法赚没赚钱。`}</p>
        </PanelState>
      ) : (
        <div className="kc-jr-pb-table" role="table" aria-label={t`剧本`}>
          <div className="kc-jr-pb-row is-head" role="row">
            <span role="columnheader">{t`剧本`}</span>
            <span role="columnheader" className="is-end">
              {t`净盈亏（${currency}）`}
            </span>
            <span role="columnheader" className="is-end">
              {t`胜率`}
            </span>
            <span role="columnheader" className="is-end">
              {t`笔数`}
            </span>
            <span role="columnheader" className="is-end">
              {t`盈亏比`}
            </span>
            <span role="columnheader" className="is-end">
              {t`平均盈 / 亏`}
            </span>
            <span role="columnheader" />
          </div>
          {playbooks.map((playbook) => {
            const s = stats.get(playbook.id)
            return (
              <div key={playbook.id} className="kc-jr-pb-row" role="row">
                <span role="cell" className="kc-jr-pb-name">
                  <b aria-hidden="true">{playbook.icon || '·'}</b>
                  <span>
                    <strong>{playbook.name}</strong>
                    {playbook.description && <small>{playbook.description}</small>}
                  </span>
                </span>
                <span role="cell" className={`is-end kc-jr-num ${pnlClass(s?.netPnl ?? null)}`}>
                  {s ? formatPnl(s.netPnl) : '—'}
                </span>
                <span role="cell" className="is-end kc-jr-num">
                  {formatPercent(s?.winRate ?? null)}
                </span>
                <span role="cell" className="is-end kc-jr-num">
                  {s?.trades ?? 0}
                </span>
                <span role="cell" className="is-end kc-jr-num">
                  {formatRatio(s?.profitFactor ?? null)}
                </span>
                <span role="cell" className="is-end kc-jr-num">
                  {s?.avgWin ? <span className="is-up">{formatAmount(s.avgWin, 2)}</span> : '—'}
                  {' / '}
                  {s?.avgLoss ? <span className="is-down">{formatAmount(s.avgLoss, 2)}</span> : '—'}
                </span>
                <span role="cell" className="kc-jr-pb-actions">
                  <IconButton label={t`编辑剧本：${playbook.name}`} onClick={() => setEditing(playbook)}>
                    <Pencil />
                  </IconButton>
                  <ConfirmButton
                    label={t`删除剧本：${playbook.name}`}
                    confirmLabel={t`确认删除？`}
                    onConfirm={() => remove(playbook)}
                  >
                    <Trash2 aria-hidden="true" />
                  </ConfirmButton>
                </span>
              </div>
            )
          })}
          {unfiled && unfiled.trades > 0 && (
            <div className="kc-jr-pb-row is-unfiled" role="row">
              <span role="cell" className="kc-jr-pb-name">
                <b aria-hidden="true">·</b>
                <span>
                  <strong>{t`没有剧本`}</strong>
                  <small>{t`还没归到任何剧本的成交`}</small>
                </span>
              </span>
              <span role="cell" className={`is-end kc-jr-num ${pnlClass(unfiled.netPnl)}`}>
                {formatPnl(unfiled.netPnl)}
              </span>
              <span role="cell" className="is-end kc-jr-num">
                {formatPercent(unfiled.winRate)}
              </span>
              <span role="cell" className="is-end kc-jr-num">
                {unfiled.trades}
              </span>
              <span role="cell" className="is-end kc-jr-num">
                {formatRatio(unfiled.profitFactor)}
              </span>
              <span role="cell" className="is-end kc-jr-num">
                {unfiled.avgWin ? <span className="is-up">{formatAmount(unfiled.avgWin, 2)}</span> : '—'}
                {' / '}
                {unfiled.avgLoss ? <span className="is-down">{formatAmount(unfiled.avgLoss, 2)}</span> : '—'}
              </span>
              <span role="cell" />
            </div>
          )}
        </div>
      )}
      {editing !== undefined && (
        <PlaybookDialog key={editing?.id ?? 'new'} playbook={editing} act={act} onClose={() => setEditing(undefined)} />
      )}
    </div>
  )
}
