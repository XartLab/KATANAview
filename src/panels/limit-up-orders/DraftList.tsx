// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { LimitUpState } from '../../execution/client'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { usePanelHost } from '../kit/host'
import { ConfirmDialog } from './ConfirmDialog'
import { DraftFacts } from './DraftFacts'
import type { Act } from './LimitUpBody'
import type { Draft } from './limit-up-model'

/** 等人确认的草稿：勾选，再到确认框里逐张看。 */
export function DraftList({ state, live, act }: { state: LimitUpState; live: boolean; act: Act }) {
  const { t } = useLingui()
  const { limitUp } = usePanelHost().execution
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [confirming, setConfirming] = useState<readonly Draft[] | null>(null)
  const open = state.drafts.filter((draft) => draft.state === 'draft')
  const picked = open.filter((draft) => chosen.has(draft.id))
  const gone = state.drafts.filter(
    (draft) => draft.day === state.day && (draft.state === 'expired' || draft.state === 'discarded'),
  )
  const count = picked.length
  const all = count === open.length
  const pick = (id: string, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(id)
    else next.delete(id)
    setChosen(next)
  }
  return (
    <section className="kc-lu-block" aria-label={t`草稿单`}>
      <h3>
        {t`草稿单`}
        <span className="kc-lu-dim">{plural(open.length, { other: '# 张等确认' })}</span>
        <span className="kc-lu-grow" />
        {open.length > 1 && (
          <Button size="sm" onClick={() => setChosen(all ? new Set() : new Set(open.map((draft) => draft.id)))}>
            {all ? t`全不选` : t`全选`}
          </Button>
        )}
        <Button size="sm" variant="primary" disabled={count === 0 || !live} onClick={() => setConfirming(picked)}>
          {count === 0 ? t`勾选后确认` : t`去确认 ${plural(count, { other: '# 张' })}…`}
        </Button>
      </h3>
      {open.length === 0 ? (
        <p className="kc-lu-dim">{t`没有等确认的草稿。规则开着、在连续竞价时段选到票才会写。`}</p>
      ) : (
        <ul className="kc-lu-drafts">
          {open.map((draft) => {
            const { name } = draft
            return (
              <li key={draft.id} aria-label={name}>
                <Checkbox checked={chosen.has(draft.id)} label={t`选 ${name}`} onChange={(on) => pick(draft.id, on)} />
                <div className="kc-lu-grow">
                  <DraftFacts draft={draft} />
                  {draft.epoch !== state.epoch && <p className="kc-lu-warn">{t`本机服务重启过，要重新核对过才能下`}</p>}
                  {!draft.picked && <p className="kc-lu-warn">{t`这只票现在已经不符合写它的规则`}</p>}
                  {draft.message !== null && (
                    <p className="kc-lu-warn" role="alert">
                      {draft.message}
                    </p>
                  )}
                </div>
                <Button size="sm" onClick={() => void act(limitUp.discard([draft.id]))}>{t`丢掉`}</Button>
              </li>
            )
          })}
        </ul>
      )}
      {gone.length > 0 && (
        <p className="kc-lu-dim">
          {t`今天作废的：`}
          {gone
            .map((draft) => (draft.state === 'expired' ? t`${draft.name} 过了收盘` : t`${draft.name} 丢掉了`))
            .join(' · ')}
        </p>
      )}
      {confirming && (
        <ConfirmDialog
          drafts={confirming}
          current={state.drafts}
          live={live}
          onClose={() => {
            setConfirming(null)
            setChosen(new Set())
          }}
        />
      )}
    </section>
  )
}
