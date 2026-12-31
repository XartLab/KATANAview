// SPDX-License-Identifier: AGPL-3.0-only
import { commonQuote } from '../kit/engine-symbol'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { Trans, useLingui } from '@lingui/react/macro'
import {
  ENGINE_EXIT_FIELDS,
  type EngineExitField,
  type EngineLimitGap,
  type EngineLimitField,
  type EngineLimitValues,
  ENGINE_CAP_FIELDS,
  type EngineCapField,
  type EngineInstance,
} from '@katanaview/market/wire/engine'
import { Checkbox } from '../../ui/Checkbox'
import { ExitInputs } from './ExitInputs'
import {
  changedExits,
  exitDraftOf,
  exitSummary,
  exitValueText,
  parseExitDraft,
  volumeAllowed,
  type ExitDraft,
  type ExitErrors,
} from './exit-limits-model'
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
  exitStateLines,
  noLineDropText,
  noLineText,
  noStopAllByDesign,
  noStopLines,
  engineTooOld,
  changedCaps,
  expectedCaps,
  parseCapDraft,
  timeLeft,
  type CapDraft,
  type CapValues,
} from './run-center-model'

// 实例自己的单笔与持仓名义上限、回撤线和出场设置（k-atana instance.limits）：引擎存、引擎守、引擎判放宽和冷却；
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
  const currency = commonQuote(instance.symbols, useDirectoryView().byRef) ?? ''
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
      {exitSummary(limits).map((line) => (
        <div key={line}>{line}</div>
      ))}
      {exitStateLines(instance, limits, now).map((line) => (
        <div key={line}>{line}</div>
      ))}
      {instance.drawdown?.tripped && <p className="kc-run-note-inline is-warn">{t`回撤到线，只许减仓`}</p>}
      {strategy?.placesStop === false && !noStopAllByDesign(instance) && (
        <p className="kc-run-note-inline is-warn">{t`这个策略没有止损`}</p>
      )}
      {noStopLines(instance).map((line) => (
        <p key={line.instrumentId} className={`kc-run-note-inline${line.byDesign ? '' : ' is-warn'}`}>
          {line.text}
        </p>
      ))}
      {pendingRows(instance.limitsPending).map((item) => {
        const name = item.fields.map(capFieldName).join(t`和`)
        const value = item.value === null ? t`不设上限` : limitText(item.field, item.value)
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
                  store.confirmLimits(instance.id, item.fields, expectedCaps(item.fields, instance.ownLimits)),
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
              onClick={() => void run(() => store.cancelLimits(instance.id, item.fields))}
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

type Pending = NonNullable<EngineInstance['limitsPending']>[number]
const PAIR: readonly EngineLimitField[] = ['maxConsecutiveLosses', 'lossPauseMinutes']

/** 连亏暂停两项一起撤时引擎要求一起确认：并成一行。 */
function pendingRows(pending: EngineInstance['limitsPending']): (Pending & { fields: EngineLimitField[] })[] {
  const all = pending ?? []
  const removed = all.filter((item) => PAIR.includes(item.field) && item.value === null)
  return all.flatMap((item) => {
    if (removed.length < 2 || !removed.includes(item)) return [{ ...item, fields: [item.field] }]
    return item === removed[0] ? [{ ...item, fields: removed.map((row) => row.field) }] : []
  })
}

const isExit = (field: EngineLimitField): field is EngineExitField =>
  (ENGINE_EXIT_FIELDS as readonly string[]).includes(field)
const limitText = (field: EngineLimitField, value: string) => (isExit(field) ? exitValueText(field, value) : value)

/** 两项金额输入框（启动表单和改上限的表单共用）。 */
export function CapInputs({
  draft,
  errors,
  suggested = [],
  fields = ENGINE_CAP_FIELDS,
  basis,
  onChange,
}: {
  /** 建议值是按什么给的；不给就只写「建议值，可改」。 */
  basis?: (field: EngineCapField) => string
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
        {suggested.includes(field) && <p className="kc-run-field-help">{basis?.(field) ?? t`建议值，可改`}</p>}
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
  gaps = [],
}: {
  instance: EngineInstance
  /** 启动时要求、眼下没到位的项。 */
  gaps?: readonly EngineLimitGap[] | undefined
  /** null：引擎没说，执行模式也认不出。 */
  realMoney: boolean | null
  store: EngineStore
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const { id, ownLimits } = instance
  const [draft, setDraft] = useState<CapDraft>(() => capDraftOf(ownLimits))
  const [errors, setErrors] = useState<CapValues>({})
  const [exits, setExits] = useState<ExitDraft>(() => exitDraftOf(ownLimits))
  const [exitErrors, setExitErrors] = useState<ExitErrors>({})
  const [noLine, setNoLine] = useState(false)
  /** 启动时要求过、引擎眼下没有的回撤线。 */
  const staleLine = gaps.find((gap) => gap.field === 'drawdownStop' && gap.actual === null)?.required
  const canDropLine = instance.drawdown !== undefined && (ownLimits?.drawdownStop != null || staleLine !== undefined)
  const unsupported = ownLimits ? ENGINE_EXIT_FIELDS.filter((field) => ownLimits[field] === undefined) : []
  // 引擎认这一项、但这个策略做不了分批止盈
  const noSteps =
    instance.takeProfitSupported === false &&
    ownLimits?.takeProfitSteps === null &&
    !unsupported.includes('takeProfitSteps')
  const volumeDirectory = useDirectoryView().byRef
  const noVolume = !volumeAllowed(instance.symbols, [], volumeDirectory)
  const [notice, setNotice] = useState<Notice>(null)
  const [confirming, setConfirming] = useState<{
    values: EngineLimitValues
    loosens: EngineLimitField[]
    expected: Partial<Record<EngineLimitField, string>>
  } | null>(null)
  const [busy, setBusy] = useState(false)
  // 引擎发回新的上限：草稿换成新值，提示留着。
  const ownKey = JSON.stringify(ownLimits)
  const [seen, setSeen] = useState(ownKey)
  if (seen !== ownKey) {
    setSeen(ownKey)
    setDraft(capDraftOf(ownLimits))
    setExits(exitDraftOf(ownLimits))
    setNoLine(false)
  }

  const send = async (values: EngineLimitValues, expected?: Partial<Record<EngineLimitField, string>>) => {
    setBusy(true)
    setNotice(null)
    const result = await store.setLimits(id, {
      values,
      confirmed: expected !== undefined,
      ...(expected && Object.keys(expected).length > 0 ? { expected } : {}),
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
    const dropLine = noLine && canDropLine
    const parsed = parseCapDraft(
      dropLine ? { ...draft, drawdownStop: '' } : draft,
      dropLine ? required.filter((field) => field !== 'drawdownStop') : required,
    )
    const checked = parseExitDraft(exits, noVolume ? [] : instance.symbols, volumeDirectory)
    if (noVolume) delete checked.errors.volumeTop
    setExitErrors(checked.errors)
    if (!parsed.ok) return setErrors(parsed.errors)
    setErrors({})
    if (Object.keys(checked.errors).length > 0) return
    const changed = changedExits(exits, ownLimits, instance.symbols, volumeDirectory)
    if (noVolume) delete changed.volumeTop
    const values: EngineLimitValues = {
      ...changedCaps(parsed.values, ownLimits),
      ...changed,
      ...(dropLine ? { drawdownStop: null } : {}),
    }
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
        {ownLimits && (
          <ExitInputs
            draft={exits}
            errors={exitErrors}
            unsupported={unsupported}
            hidden={[...(noSteps ? (['takeProfitSteps'] as const) : []), ...(noVolume ? (['volumeTop'] as const) : [])]}
            volume={{ store, instruments: instance.symbols }}
            onChange={(field, value) => {
              setExits((old) => ({ ...old, [field]: value }))
              setExitErrors({})
              setNotice(null)
            }}
          />
        )}
      </div>
      {canDropLine && (
        <Checkbox
          checked={noLine}
          onChange={(next) => {
            setNoLine(next)
            setErrors((old) => ({ ...old, drawdownStop: undefined }))
            setNotice(null)
          }}
        >{t`回撤线不设`}</Checkbox>
      )}
      {noLine && canDropLine && <p className="kc-run-note-inline is-warn">{noLineDropText()}</p>}
      {noSteps && <p className="kc-run-note-inline">{t`这个策略不支持分批止盈`}</p>}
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
          {confirming?.values.drawdownStop === null && <p className="kc-run-warn">{noLineDropText()}</p>}
          {confirming?.values.drawdownStop === null && ownLimits?.drawdownStop == null && (
            <p>{t`引擎眼下没有这条回撤线：确认后删掉启动时的要求，立刻生效。`}</p>
          )}
          <p hidden={confirming?.values.drawdownStop === null && ownLimits?.drawdownStop == null}>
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
              const before = confirming.expected[field]
              const after = confirming.values[field]
              const stale = field === 'drawdownStop' ? staleLine : undefined
              const from = before !== undefined ? limitText(field, before) : (stale ?? '—')
              const to = after === null ? t`不设上限` : after === undefined ? '—' : limitText(field, after)
              return <li key={field}>{t`${label}：${from} → ${to}`}</li>
            })}
          </ul>
        </div>
      </ConsoleDialog>
    </form>
  )
}
