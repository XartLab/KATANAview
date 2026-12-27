// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import {
  BUDGET_FIELDS,
  isLooseningBudget,
  type EngineBudgetState,
  type InstanceBudget,
} from '@katanaview/market/wire/engine-budget'
import { type EngineGuardMode } from '@katanaview/market/wire/engine-orders'
import { useRef, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import {
  budgetDraftOf,
  budgetFieldName,
  drawdownLineNote,
  guardHint,
  minutesUntil,
  parseBudgetDraft,
  type BudgetDraft,
  type InstanceRow,
} from './run-center-model'

// 实例的回撤线编辑（#1479，ADR 0042 第 2 条；单笔与持仓名义上限归引擎，见 InstanceLimits）。额度由服务存和校验：收紧立刻生效；
// 放宽（任何一项调高）先确认，然后进冷却（照 0021：24 小时，旧的回撤线继续管用），到点还要再点一次「确认放宽」才换，7 天不确认作废。

export function InstanceBudgetForm({
  row,
  state,
  now,
  store,
  guard,
}: {
  row: InstanceRow
  state: EngineBudgetState | undefined
  now: number
  store: EngineStore
  /** 这个实例的账户怎么守额度（view.accountGuards）。 */
  guard: EngineGuardMode | undefined
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const id = row.instance.id
  const current = state?.budget ?? null
  const pending = state?.pending ?? null
  const [draft, setDraft] = useState<BudgetDraft>(() => budgetDraftOf(current))
  const [errors, setErrors] = useState<Partial<Record<(typeof BUDGET_FIELDS)[number], string>>>({})
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirming, setConfirming] = useState<InstanceBudget | null>(null)
  const [busy, setBusy] = useState(false)

  const setField = (field: (typeof BUDGET_FIELDS)[number], value: string) => {
    setDraft((old) => ({ ...old, [field]: value }))
    setErrors((old) => ({ ...old, [field]: undefined }))
    setNotice(null)
  }
  const send = async (budget: InstanceBudget) => {
    setBusy(true)
    setNotice(null)
    const result = await store.setBudget(id, budget)
    setBusy(false)
    if (!result.ok) return setNotice({ ok: false, text: result.message })
    if (result.effect === 'pending' && result.confirmableAt !== undefined) {
      const minutes = minutesUntil(result.confirmableAt, now)
      return setNotice({ ok: true, text: t`放宽已提交：${minutes} 分钟后生效，旧的回撤线继续管用` })
    }
    setNotice({ ok: true, text: t`回撤线已生效` })
  }
  const submit = () => {
    const parsed = parseBudgetDraft(draft)
    if (!parsed.ok) return setErrors(parsed.errors)
    if (isLooseningBudget(current, parsed.budget)) return setConfirming(parsed.budget)
    void send(parsed.budget)
  }
  const confirmPending = async () => {
    setBusy(true)
    setNotice(null)
    const result = await store.confirmBudget(id)
    setBusy(false)
    setNotice(result.ok ? { ok: true, text: t`放宽已生效` } : { ok: false, text: result.message })
  }
  const cooling = pending !== null && now < pending.confirmableAt

  return (
    <form
      className="kc-run-params"
      aria-label={t`${id} 的回撤线`}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) submit()
      }}
    >
      <div className="kc-run-fields">
        {BUDGET_FIELDS.map((field) => {
          const label = budgetFieldName(field)
          const error = errors[field]
          return (
            <div key={field} className="kc-run-field">
              <label>
                <span>{label}</span>
                <TextInput
                  aria-label={label}
                  aria-invalid={error ? true : undefined}
                  inputMode="decimal"
                  value={draft[field]}
                  autoComplete="off"
                  onChange={(event) => setField(field, event.target.value)}
                />
              </label>
              {error && (
                <p className="kc-run-field-error" role="alert">
                  {error}
                </p>
              )}
            </div>
          )
        })}
      </div>
      <p className="kc-run-note-inline">{guardHint(guard)}</p>
      <p className="kc-run-note-inline is-warn">{drawdownLineNote()}</p>
      {pending && (
        <div className="kc-run-pending" role="status">
          <span>
            {cooling
              ? t`放宽待生效：${minutesUntil(pending.confirmableAt, now)} 分钟后生效，到时还要再确认一次；旧的回撤线继续管用`
              : t`冷却已到：可以确认放宽，7 天内不确认就作废`}
            {' — '}
            {BUDGET_FIELDS.map((field) => `${budgetFieldName(field)} ${pending.budget[field]}`).join(' · ')}
          </span>
          <Button size="sm" disabled={cooling || busy} onClick={() => void confirmPending()}>
            {t`确认放宽`}
          </Button>
        </div>
      )}
      <div className="kc-run-params-foot">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {busy ? t`正在保存…` : t`保存回撤线`}
        </Button>
        {notice && (
          <span className={`kc-run-note-inline${notice.ok ? '' : ' is-warn'}`} role={notice.ok ? 'status' : 'alert'}>
            {notice.text}
          </span>
        )}
      </div>
      <ConsoleDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t`放宽回撤线`}
        description={t`确认放宽实例的回撤线`}
        initialFocus={cancel}
        led="warn"
        width={420}
        footer={
          <>
            <Button ref={cancel} onClick={() => setConfirming(null)}>{t`取消`}</Button>
            <Button
              variant="danger"
              onClick={() => {
                const budget = confirming
                setConfirming(null)
                if (budget) void send(budget)
              }}
            >
              {t`确认放宽`}
            </Button>
          </>
        }
      >
        <div className="kc-run-confirm">
          <p>
            <Trans>放宽要冷却 24 小时：期间旧的回撤线继续管用，到点后还要再确认一次才换，7 天内不确认就作废。</Trans>
          </p>
          <ul>
            {BUDGET_FIELDS.map((field) => {
              const label = budgetFieldName(field)
              const from = current?.[field] ?? '—'
              const to = confirming?.[field] ?? ''
              return <li key={field}>{t`${label}：${from} → ${to}`}</li>
            })}
          </ul>
        </div>
      </ConsoleDialog>
    </form>
  )
}
