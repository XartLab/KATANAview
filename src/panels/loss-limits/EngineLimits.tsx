// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import {
  ENGINE_LIMIT_FIELDS,
  type EngineLimitField,
  type EngineLimitsResult,
  type EngineLimitValues,
} from '@katanaview/market/wire/engine'
import { useState, useSyncExternalStore } from 'react'
import { engine as sharedEngine, type EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import {
  changedLimits,
  engineLimitName,
  limitText,
  loosenedLimits,
  tightensDailyLoss,
  timeLeft,
} from './engine-limits-model'

type Confirming =
  | { kind: 'set'; values: EngineLimitValues; loosens: EngineLimitField[]; dailyLoss: boolean }
  | { kind: 'confirm'; field: EngineLimitField }

/** 引擎节点限额：引擎持有并执行，这里只读和改。引擎没给 limits（旧引擎、没连引擎）整组不显示。 */
export function EngineLimits({ now, store = sharedEngine }: { now: number; store?: EngineStore }) {
  const { t } = useLingui()
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  const info = state.view?.snapshot?.engine
  const [draft, setDraft] = useState<Partial<Record<EngineLimitField, string>>>({})
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  if (!info?.limits) return null
  const current = info.limits
  const pending = info.limitsPending ?? {}
  const editable = info.limitsEditable === true && state.code !== 'disconnected'
  const real = info.realMoney === true

  const report = (result: EngineLimitsResult, done: string) => {
    if (result.ok) setDraft({})
    setNotice({ ok: result.ok, text: result.message ?? done })
  }
  const send = (values: EngineLimitValues, loosens: EngineLimitField[]) => {
    const expected = Object.fromEntries(loosens.map((field) => [field, current[field] ?? null]))
    void store.setLimits(values, loosens.length > 0 ? expected : undefined).then((result) => report(result, t`已保存`))
  }
  const submit = () => {
    setNotice(null)
    const changed = changedLimits(current, draft)
    if (!changed.ok) {
      const name = engineLimitName(changed.field)
      return setNotice({ ok: false, text: t`${name}：要填大于 0 的数` })
    }
    if (Object.keys(changed.values).length === 0) return
    const loosens = loosenedLimits(current, changed.values)
    const dailyLoss = tightensDailyLoss(current, changed.values)
    if (loosens.length > 0 || dailyLoss)
      return setConfirming({ kind: 'set', values: changed.values, loosens, dailyLoss })
    send(changed.values, [])
  }
  const accept = () => {
    const asked = confirming
    setConfirming(null)
    if (!asked) return
    if (asked.kind === 'set') return send(asked.values, asked.loosens)
    const expected = { [asked.field]: current[asked.field] ?? null }
    void store.confirmLimits([asked.field], expected).then((result) => report(result, t`已生效`))
  }
  const line = (field: EngineLimitField, next: unknown) => {
    const name = engineLimitName(field)
    const from = limitText(current[field]) || t`不查`
    const to = next === null || next === undefined ? t`不查` : String(next)
    return t`${name}：${from} → ${to}`
  }

  return (
    <form
      className="kc-ll-engine"
      aria-label={t`引擎限额`}
      onSubmit={(event) => {
        event.preventDefault()
        if (editable) submit()
      }}
    >
      <strong>{t`引擎限额`}</strong>
      <p className="kc-lt-hint">
        {t`策略引擎自己执行，只管引擎这个账户。空着是不查。日亏按 UTC 0 点换日，下面的账户限额按本机 0 点。`}
      </p>
      {info.limitsEditable !== true && (
        <p className="kc-lt-hint is-warn">{t`引擎这次启动没有用配置文件，限额改不了。`}</p>
      )}
      {ENGINE_LIMIT_FIELDS.map((field) => {
        const waiting = pending[field]
        const name = engineLimitName(field)
        const cooling = waiting ? Date.parse(waiting.confirmable_at) > now : false
        const wanted = waiting ? limitText(waiting.value) || t`不查` : ''
        const left = waiting ? timeLeft(cooling ? waiting.confirmable_at : waiting.expires_at, now) : ''
        return (
          <div key={field} className="kc-ll-engine-row">
            <label>
              <span>{name}</span>
              <TextInput
                aria-label={name}
                inputMode="decimal"
                autoComplete="off"
                disabled={!editable}
                value={draft[field] ?? limitText(current[field])}
                onChange={(event) => setDraft((old) => ({ ...old, [field]: event.target.value }))}
              />
            </label>
            {waiting && (
              <p className="kc-lt-hint is-warn">
                {cooling
                  ? t`待放宽到 ${wanted}：还要等 ${left}，之后再确认一次`
                  : t`待放宽到 ${wanted}：可以确认了，${left}后作废`}
                {!cooling && (
                  <Button size="sm" disabled={!editable} onClick={() => setConfirming({ kind: 'confirm', field })}>
                    {t`确认放宽`}
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={!editable}
                  onClick={() => void store.cancelLimits([field]).then((result) => report(result, t`已取消`))}
                >
                  {t`取消`}
                </Button>
              </p>
            )}
          </div>
        )
      })}
      <Button type="submit" size="sm" variant="primary" disabled={!editable}>
        {t`保存引擎限额`}
      </Button>
      {notice && (
        <p className={`kc-lt-hint${notice.ok ? '' : ' is-warn'}`} role={notice.ok ? 'status' : 'alert'}>
          {notice.text}
        </p>
      )}
      <ConsoleDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t`确认改引擎限额`}
        description={t`确认这次对引擎限额的改动`}
        led="warn"
        width={420}
        footer={
          <>
            <Button onClick={() => setConfirming(null)}>{t`取消`}</Button>
            <Button variant="danger" onClick={accept}>
              {t`确认`}
            </Button>
          </>
        }
      >
        <div className="kc-run-confirm">
          {confirming?.kind === 'set' && (
            <>
              <ul>
                {ENGINE_LIMIT_FIELDS.filter((field) => field in confirming.values).map((field) => (
                  <li key={field}>{line(field, confirming.values[field])}</li>
                ))}
              </ul>
              {confirming.loosens.length > 0 && (
                <p>
                  {real
                    ? t`放宽不会马上生效：24 小时后要在 7 天内回到这里再确认一次。`
                    : t`这是放宽，模拟盘确认后立即生效。`}
                </p>
              )}
              {confirming.dailyLoss && <p>{t`收紧日亏线可能让现有持仓立刻平仓并锁定当日。`}</p>}
            </>
          )}
          {confirming?.kind === 'confirm' && <p>{line(confirming.field, pending[confirming.field]?.value)}</p>}
        </div>
      </ConsoleDialog>
    </form>
  )
}
