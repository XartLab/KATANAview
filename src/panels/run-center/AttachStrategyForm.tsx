// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { BUDGET_FIELDS } from '@katanaview/market/wire/engine-budget'
import type { EngineAttachCatalog } from '@katanaview/market/wire/engine'
import { useEffect, useId, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import {
  attachFieldError,
  budgetDraftOf,
  budgetFieldName,
  changedParams,
  engineInstrumentFor,
  initialDraft,
  instanceNameOf,
  paramLabel,
  parseOptionalBudget,
  suggestInstanceName,
  type BudgetDraft,
  type ParamDraft,
} from './run-center-model'

// 挂策略（k-atana attach.py）：从引擎的策略库挑一个，配品种、实例名、参数（默认值与可选值来自引擎给的 schema）、可选的额度，挂上就跑。
// 品种先取联动组里图表的品种（引擎认得的才用），否则用策略的默认品种。参数只发改过的（没改的跟着策略库的默认走）。
// 服务先查一遍（不过按字段写在字段下），过了转给引擎；引擎再查一遍，然后重建节点，新实例几秒后出现在实例表里。

type Errors = Record<string, string>

export function AttachStrategyForm({
  open,
  onOpenChange,
  store,
  symbol,
  taken,
  live,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  store: EngineStore
  /** 联动组里图表的品种（我们的写法）；没有是 null。 */
  symbol: string | null
  /** 引擎里已有的实例编号（实例名不重复）。 */
  taken: readonly string[]
  live: boolean
}) {
  const { t } = useLingui()
  const [catalog, setCatalog] = useState<EngineAttachCatalog | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [catalogId, setCatalogId] = useState<string | null>(null)
  const [instrument, setInstrument] = useState('')
  const [name, setName] = useState('')
  const [draft, setDraft] = useState<Record<string, ParamDraft>>({})
  const [budget, setBudget] = useState<BudgetDraft>(budgetDraftOf(null))
  const [errors, setErrors] = useState<Errors>({})
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const listId = useId()

  const names = taken.map(instanceNameOf)
  const venue = catalog?.venues[0] ?? null
  const entry = catalog?.strategies.find((item) => item.id === catalogId) ?? null
  // 品种候选只给跟输入对得上的前 50 个（依据：2026-12-18 实测 OKX 主表 1823 个品种整份塞进 datalist，读屏树大到 agent-browser 两分钟取不完；50 个一屏下拉翻两页）
  const typed = instrument.trim().toUpperCase()
  const matching = (venue?.instruments ?? []).filter((id) => id.includes(typed)).slice(0, 50)
  const fields = entry
    ? Object.entries(entry.paramsSchema.properties).filter(([key]) => key !== entry.instrumentParam)
    : []

  const pick = (next: EngineAttachCatalog, id: string) => {
    const chosen = next.strategies.find((item) => item.id === id)
    if (!chosen) return
    const param = chosen.instrumentParam
    const fallback = param ? chosen.paramsSchema.properties[param]?.default : undefined
    const fromChart = engineInstrumentFor(symbol, next.venues[0]?.instruments ?? [])
    const start = param ? (fromChart ?? (typeof fallback === 'string' ? fallback : '')) : ''
    setCatalogId(id)
    setInstrument(start)
    setName(suggestInstanceName(id, start || null, names))
    setDraft(initialDraft(chosen.paramsSchema, {}))
    setErrors({})
    setNotice(null)
  }

  useEffect(() => {
    if (!open) return
    let active = true
    void store.catalog().then((result) => {
      if (!active) return
      if (!result.ok) return setLoadError(result.message)
      setCatalog(result.catalog)
      const first = result.catalog.strategies.find((item) => item.attachable)
      if (first) pick(result.catalog, first.id)
    })
    return () => {
      active = false
      // 关上时清掉，下次打开从空白起；写在 effect 本体里会同步再渲染一次
      setCatalog(null)
      setLoadError(null)
      setBudget(budgetDraftOf(null))
    }
    // 只在打开时取一次 catalog（pick 读的 symbol、names 用打开那一刻的）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, store])

  const clear = (key: string) => {
    setErrors((old) => (key in old ? Object.fromEntries(Object.entries(old).filter(([k]) => k !== key)) : old))
    setNotice(null)
  }

  const submit = async () => {
    if (!entry || busy) return
    const { values, errors: draftErrors } = changedParams(entry.paramsSchema, {}, draft)
    const parsedBudget = parseOptionalBudget(budget)
    const local: Errors = { ...draftErrors, ...(parsedBudget.ok ? {} : parsedBudget.errors) }
    if (Object.keys(local).length > 0) return setErrors(local)
    setBusy(true)
    const result = await store.create({
      catalogId: entry.id,
      name: name.trim(),
      ...(entry.instrumentParam ? { instrument: instrument.trim() } : {}),
      ...(venue?.account ? { account: venue.account } : {}),
      params: values,
      ...(parsedBudget.ok && parsedBudget.budget ? { budget: parsedBudget.budget } : {}),
    })
    setBusy(false)
    if (result.ok) {
      onOpenChange(false)
      return
    }
    if ('error' in result && result.error === 'invalid' && result.fields) {
      setErrors(
        Object.fromEntries(Object.entries(result.fields).map(([key, text]) => [key, attachFieldError(key, text)])),
      )
      const placed = Object.keys(result.fields).every(
        (key) => key === 'name' || key === 'instrument' || fields.some(([field]) => field === key),
      )
      if (!placed) setNotice(result.message)
      return
    }
    setNotice(result.message)
  }

  const fieldError = (key: string) =>
    errors[key] ? (
      <p className="kc-run-field-error" role="alert">
        {errors[key]}
      </p>
    ) : null

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`挂策略`}
      description={t`从引擎的策略库挂一个实例`}
      meta={venue ? `${venue.account} · ${venue.exec}` : undefined}
      led={live ? 'warn' : 'off'}
      width={560}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>{t`取消`}</Button>
          <Button variant={live ? 'danger' : 'primary'} disabled={!entry || busy} onClick={() => void submit()}>
            {busy ? t`正在挂…` : live ? t`挂上（实盘）` : t`挂上`}
          </Button>
        </>
      }
    >
      <form
        className="kc-run-attach"
        aria-label={t`挂策略`}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {loadError && (
          <p className="kc-run-note-inline is-warn" role="alert">
            {loadError}
          </p>
        )}
        {!catalog && !loadError && <p className="kc-run-empty">{t`正在读引擎的策略库…`}</p>}
        {catalog && (
          <>
            <div className="kc-run-attach-head">
              <label className="kc-run-field">
                <span>{t`策略`}</span>
                <Select
                  label={t`策略`}
                  value={catalogId}
                  options={catalog.strategies.map((item) => [item.id, `${item.name} · ${item.version}`] as const)}
                  disabledOptions={
                    new Set(catalog.strategies.filter((item) => !item.attachable).map((item) => item.id))
                  }
                  onValue={(id) => pick(catalog, id)}
                />
              </label>
              {entry?.instrumentParam && (
                <label className="kc-run-field">
                  <span>{t`品种`}</span>
                  <TextInput
                    aria-label={t`品种`}
                    aria-invalid={errors.instrument ? true : undefined}
                    list={listId}
                    value={instrument}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => {
                      setInstrument(event.target.value)
                      clear('instrument')
                    }}
                  />
                  <datalist id={listId}>
                    {matching.map((id) => (
                      <option key={id} value={id} />
                    ))}
                  </datalist>
                  {fieldError('instrument')}
                </label>
              )}
              <label className="kc-run-field">
                <span>{t`实例名`}</span>
                <TextInput
                  aria-label={t`实例名`}
                  aria-invalid={errors.name ? true : undefined}
                  value={name}
                  maxLength={20}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    setName(event.target.value)
                    clear('name')
                  }}
                />
                {fieldError('name')}
              </label>
            </div>
            {entry && <p className="kc-run-strategy-summary">{entry.summary}</p>}
            {fields.length > 0 && (
              <fieldset className="kc-run-fields">
                <legend>{t`参数`}</legend>
                {fields.map(([key, property]) => {
                  const label = paramLabel(key, property)
                  const value = draft[key]
                  return (
                    <div key={key} className="kc-run-field" title={property.description}>
                      {property.type === 'boolean' ? (
                        <Checkbox
                          checked={value === true}
                          onChange={(next) => {
                            setDraft((old) => ({ ...old, [key]: next }))
                            clear(key)
                          }}
                        >
                          {label}
                        </Checkbox>
                      ) : (
                        <label>
                          <span>{label}</span>
                          {property.enum ? (
                            <Select
                              label={label}
                              value={typeof value === 'string' ? value : null}
                              options={property.enum.map((option) => [String(option), String(option)] as const)}
                              onValue={(next) => {
                                setDraft((old) => ({ ...old, [key]: next }))
                                clear(key)
                              }}
                            />
                          ) : (
                            <TextInput
                              aria-label={label}
                              aria-invalid={errors[key] ? true : undefined}
                              inputMode={property.type === 'string' ? undefined : 'decimal'}
                              value={typeof value === 'string' ? value : ''}
                              autoComplete="off"
                              onChange={(event) => {
                                setDraft((old) => ({ ...old, [key]: event.target.value }))
                                clear(key)
                              }}
                            />
                          )}
                        </label>
                      )}
                      {property.description && <p className="kc-run-field-help">{property.description}</p>}
                      {fieldError(key)}
                    </div>
                  )
                })}
              </fieldset>
            )}
            <fieldset className="kc-run-fields">
              <legend>{t`额度（可不填）`}</legend>
              {BUDGET_FIELDS.map((field) => (
                <div key={field} className="kc-run-field">
                  <label>
                    <span>{budgetFieldName(field)}</span>
                    <TextInput
                      aria-label={budgetFieldName(field)}
                      aria-invalid={errors[field] ? true : undefined}
                      inputMode="decimal"
                      value={budget[field]}
                      autoComplete="off"
                      onChange={(event) => {
                        setBudget((old) => ({ ...old, [field]: event.target.value }))
                        clear(field)
                      }}
                    />
                  </label>
                  {fieldError(field)}
                </div>
              ))}
            </fieldset>
            {notice && (
              <p className="kc-run-note-inline is-warn" role="alert">
                {notice}
              </p>
            )}
            <button type="submit" hidden />
          </>
        )}
      </form>
    </ConsoleDialog>
  )
}
