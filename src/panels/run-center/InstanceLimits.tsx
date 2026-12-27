// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { ENGINE_CAP_FIELDS, type EngineCapField, type EngineInstance } from '@katanaview/market/wire/engine'
import type { EngineStrategy } from '@katanaview/market/wire/engine'
import { useRef, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import {
  capDraftOf,
  capFieldName,
  SIZE_FIELDS,
  drawdownHelp,
  noLineText,
  engineTooOld,
  changedCaps,
  expectedCaps,
  parseCapDraft,
  quoteCurrencyOf,
  timeLeft,
  type CapDraft,
  type CapValues,
} from './run-center-model'

// 实例自己的单笔与持仓名义上限和回撤线（k-atana instance.limits）：引擎存、引擎守、引擎判放宽和冷却；
// 这里显示快照里的现值，回执只用来说为什么没成、引擎说了什么。

type Notice = { ok: boolean; text: string } | null

/** 实例卡上的那几行：待设置缺什么、生效的上限、有没有止损、在等确认的放宽。 */
export function InstanceLimits({
  instance,
  strategy,
  now,
  store,
  accountStop = null,
}: {
  instance: EngineInstance
  /** 快照 strategies 里同一个实例的那一行。 */
  strategy: EngineStrategy | undefined
  now: number
  store: EngineStore
  accountStop?: string | null
}) {
  const { t } = useLingui()
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const currency = quoteCurrencyOf(instance.symbols[0]) ?? ''
  const run = async (action: () => ReturnType<EngineStore['confirmLimits']>) => {
    setBusy(true)
    setNotice(null)
    const result = await action()
    setBusy(false)
    if (!result.ok) return setNotice({ ok: false, text: result.message })
    setNotice(result.message ? { ok: true, text: result.message } : null)
  }
  const limits = strategy?.limits
  const amount = (value: string | null | undefined) => (value == null ? t`没设` : `${value} ${currency}`.trim())
  const [perOrder, position] = [amount(limits?.maxNotional), amount(limits?.maxPositionNotional)]
  return (
    <div className="kc-run-limits" onClick={(event) => event.stopPropagation()}>
      {instance.setupMissing?.map((item) => (
        <p key={item.code} className="kc-run-note-inline is-warn">
          {item.message}
        </p>
      ))}
      {limits !== undefined && <div>{t`单笔上限 ${perOrder} · 仓位上限 ${position}`}</div>}
      {instance.drawdown === undefined ? (
        <p className="kc-run-note-inline is-warn">{t`引擎版本旧，不支持回撤线`}</p>
      ) : (
        <div>
          {instance.drawdown?.stop != null ? t`回撤线 ${amount(instance.drawdown.stop)}` : noLineText(accountStop)}
        </div>
      )}
      {instance.drawdown?.tripped && <p className="kc-run-note-inline is-warn">{t`回撤到线，只许减仓`}</p>}
      {strategy?.placesStop === false && <p className="kc-run-note-inline is-warn">{t`这个策略没有止损`}</p>}
      {instance.limitsPending?.map((item) => {
        const name = capFieldName(item.field)
        const value = item.value ?? t`不设上限`
        const cooling = item.confirmableAt === null || now < item.confirmableAt
        const until = cooling ? item.confirmableAt : item.expiresAt
        const left = until === null ? '—' : timeLeft(until, now)
        return (
          <div key={item.field} className="kc-run-pending" role="status">
            <span>
              {cooling
                ? t`${name} 放宽到 ${value}：还有 ${left} 才能确认`
                : t`${name} 放宽到 ${value}：冷却已到，${left} 内不确认就作废`}
            </span>
            <Button
              size="sm"
              disabled={cooling || busy}
              aria-label={t`确认放宽 ${instance.id} ${name}`}
              onClick={() =>
                void run(() =>
                  store.confirmLimits(instance.id, [item.field], expectedCaps([item.field], instance.ownLimits)),
                )
              }
            >
              {t`确认放宽`}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={t`取消放宽 ${instance.id} ${name}`}
              onClick={() => void run(() => store.cancelLimits(instance.id, [item.field]))}
            >
              {t`取消放宽`}
            </Button>
          </div>
        )
      })}
      {notice && (
        <p className={`kc-run-note-inline${notice.ok ? '' : ' is-warn'}`} role={notice.ok ? 'status' : 'alert'}>
          {notice.text}
        </p>
      )}
    </div>
  )
}

/** 两项金额输入框（启动表单和改上限的表单共用）。 */
export function CapInputs({
  draft,
  errors,
  suggested = [],
  fields = ENGINE_CAP_FIELDS,
  onChange,
}: {
  fields?: readonly EngineCapField[]
  draft: CapDraft
  errors: CapValues
  /** 眼下填的是引擎建议值的项。 */
  suggested?: readonly EngineCapField[]
  onChange: (field: EngineCapField, value: string) => void
}) {
  const { t } = useLingui()
  return fields.map((field) => {
    const label = capFieldName(field)
    return (
      <div key={field} className="kc-run-field">
        <label>
          <span>
            {label}
            <em className="kc-run-range">{field === 'drawdownStop' ? t`到线只许减仓` : t`下单前拦`}</em>
          </span>
          <TextInput
            aria-label={label}
            aria-invalid={errors[field] ? true : undefined}
            aria-required={field !== 'drawdownStop'}
            inputMode="decimal"
            value={draft[field]}
            autoComplete="off"
            onChange={(event) => onChange(field, event.target.value)}
          />
        </label>
        {suggested.includes(field) && <p className="kc-run-field-help">{t`建议值，可改`}</p>}
        {errors[field] && (
          <p className="kc-run-field-error" role="alert">
            {errors[field]}
          </p>
        )}
      </div>
    )
  })
}

export function InstanceLimitsForm({
  instance,
  realMoney,
  store,
}: {
  instance: EngineInstance
  /** null：引擎没说，执行模式也认不出。 */
  realMoney: boolean | null
  store: EngineStore
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const { id, ownLimits } = instance
  const [draft, setDraft] = useState<CapDraft>(() => capDraftOf(ownLimits))
  const [errors, setErrors] = useState<CapValues>({})
  const [notice, setNotice] = useState<Notice>(null)
  const [confirming, setConfirming] = useState<{
    values: CapValues
    loosens: EngineCapField[]
    expected: CapValues
  } | null>(null)
  const [busy, setBusy] = useState(false)
  // 引擎发回新的上限：草稿换成新值，提示留着。
  const ownKey = JSON.stringify(ownLimits)
  const [seen, setSeen] = useState(ownKey)
  if (seen !== ownKey) {
    setSeen(ownKey)
    setDraft(capDraftOf(ownLimits))
  }

  const send = async (values: CapValues, expected?: CapValues) => {
    setBusy(true)
    setNotice(null)
    const result = await store.setLimits(id, {
      values,
      confirmed: expected !== undefined,
      ...(expected ? { expected } : {}),
    })
    setBusy(false)
    if (result.ok) return setNotice({ ok: true, text: result.message ?? t`引擎已收下，以实例上显示的上限为准` })
    // 引擎说这次改动是放宽：让用户看着现值确认，再带 expected 发一次。
    if (result.loosens && !expected)
      return setConfirming({ values, loosens: result.loosens, expected: expectedCaps(result.loosens, ownLimits) })
    setNotice({ ok: false, text: result.message })
  }
  const submit = () => {
    // 待设置要两项都填；运行中只要求原来有值的项不能清空。
    const required =
      instance.state === 'needs_setup' ? SIZE_FIELDS : ENGINE_CAP_FIELDS.filter((field) => ownLimits?.[field] != null)
    const parsed = parseCapDraft(draft, required)
    if (!parsed.ok) return setErrors(parsed.errors)
    setErrors({})
    const values = changedCaps(parsed.values, ownLimits)
    if (Object.keys(values).length === 0) return setNotice({ ok: false, text: t`没有改动` })
    void send(values)
  }

  return (
    <form
      className="kc-run-params"
      aria-label={t`${id} 的限额`}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && ownLimits) submit()
      }}
    >
      <div className="kc-run-fields">
        <CapInputs
          draft={draft}
          errors={errors}
          // 旧引擎会悄悄丢掉回撤线，不给填
          fields={
            instance.drawdown === undefined ? ENGINE_CAP_FIELDS.filter((field) => field !== 'drawdownStop') : undefined
          }
          onChange={(field, value) => {
            setDraft((old) => ({ ...old, [field]: value }))
            setErrors((old) => ({ ...old, [field]: undefined }))
            setNotice(null)
          }}
        />
      </div>
      {instance.drawdown !== undefined && <p className="kc-run-note-inline">{drawdownHelp()}</p>}
      {instance.state === 'needs_setup' && (
        <p className="kc-run-note-inline">{t`填好后实例停在暂停，点「恢复」才开始下单。`}</p>
      )}
      {!ownLimits && (
        <p className="kc-run-note-inline is-warn" role="alert">
          {engineTooOld()}
        </p>
      )}
      <div className="kc-run-params-foot">
        <Button type="submit" variant="primary" size="sm" disabled={busy || !ownLimits}>
          {busy ? t`正在保存…` : t`保存限额`}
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
        title={t`放宽限额`}
        description={t`确认放宽实例的限额`}
        initialFocus={cancel}
        led="warn"
        width={420}
        footer={
          <>
            <Button ref={cancel} onClick={() => setConfirming(null)}>{t`取消`}</Button>
            <Button
              variant="danger"
              onClick={() => {
                const next = confirming
                setConfirming(null)
                if (next) void send(next.values, next.expected)
              }}
            >
              {t`确认放宽`}
            </Button>
          </>
        }
      >
        <div className="kc-run-confirm">
          <p>
            {realMoney === null ? (
              <Trans>
                引擎没说这是不是真钱账户，分不清：真钱账户要先冷却、期满再确认一次才生效，模拟账户确认后立刻生效。
              </Trans>
            ) : realMoney ? (
              <Trans>真钱账户放宽限额要先冷却，冷却期满后还要再确认一次才生效；期间旧限额继续管用。</Trans>
            ) : (
              <Trans>模拟账户，确认后放宽立刻生效。</Trans>
            )}
          </p>
          <ul>
            {confirming?.loosens.map((field) => {
              const label = capFieldName(field)
              const from = confirming.expected[field] ?? '—'
              const to = confirming.values[field] ?? '—'
              return <li key={field}>{t`${label}：${from} → ${to}`}</li>
            })}
          </ul>
        </div>
      </ConsoleDialog>
    </form>
  )
}
