// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { BUDGET_FIELDS } from '@katanaview/market/wire/engine-budget'
import type { EngineAttachCatalog } from '@katanaview/market/wire/engine'
import { useContext, useEffect, useEffectEvent, useId, useState } from 'react'
import { PanelHostContext, type StrategyRunDraft } from '../kit/host'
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
  barCountParams,
  barHint,
  enumLabel,
  parseBudgetDraft,
  refusedParam,
  startRefusal,
  researchPrefill,
  suggestInstanceName,
  type BudgetDraft,
  type ParamDraft,
  versionLabel,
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
  balance,
  taken,
  live,
  exec,
  research,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  store: EngineStore
  /** 联动组里图表的品种（我们的写法）；没有是 null。 */
  symbol: string | null
  /** 引擎里已有的实例编号（实例名不重复）。 */
  taken: readonly string[]
  live: boolean
  exec: string
  research: StrategyRunDraft | null
  /** 引擎快照里账户的 USDT 总额，给单笔名义上限预填；没有就不填。 */
  balance?: string | number | undefined
  onCreated: (row: { id: string; account: string; catalogId: string; catalogVersion: string }) => void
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
  // 单笔名义上限预填账户总额的 10%（走查 2233admin/k-atana#3754 定的值），人可以改。
  const perOrder = Number(balance) > 0 ? String(Math.floor(Number(balance) * 10) / 100) : ''
  const startBudget = (): BudgetDraft => ({ ...budgetDraftOf(null), maxOrderNotional: perOrder })

  const host = useContext(PanelHostContext)
  const names = taken.map(instanceNameOf)
  const venue = catalog?.venues[0] ?? null
  const entry = catalog?.strategies.find((item) => item.id === catalogId) ?? null
  // 品种候选只给跟输入对得上的前 50 个（依据：2026-12-18 实测 OKX 主表 1823 个品种整份塞进 datalist，读屏树大到 agent-browser 两分钟取不完；50 个一屏下拉翻两页）
  const typed = instrument.trim().toUpperCase()
  const ready = !!entry?.attachable && !busy && (!entry.instrumentParam || !!venue?.instruments.includes(typed))
  const matching = (venue?.instruments ?? []).filter((id) => id.includes(typed)).slice(0, 50)
  const byBar = barCountParams(entry?.id, draft.bar)
  const fields = entry
    ? Object.entries(entry.paramsSchema.properties).filter(([key]) => key !== entry.instrumentParam)
    : []

  const pick = (next: EngineAttachCatalog, id: string) => {
    const chosen = next.strategies.find((item) => item.id === id)
    if (!chosen?.attachable) return
    const param = chosen.instrumentParam
    const fromChart = engineInstrumentFor(symbol, next.venues[0]?.instruments ?? [])
    const start = param ? (fromChart ?? '') : ''
    setCatalogId(id)
    setInstrument(start)
    setName(suggestInstanceName(id, start || null, names))
    setDraft(initialDraft(chosen.paramsSchema, {}))
    setBudget(startBudget())
    setErrors({})
    setNotice(null)
  }

  const prefill = useEffectEvent((next: EngineAttachCatalog, incoming: StrategyRunDraft) => {
    const checked = researchPrefill(next, incoming, exec)
    if (!checked.ok) return setLoadError(checked.message)
    setCatalogId(incoming.strategyId)
    setInstrument(checked.instrument)
    setName(suggestInstanceName(incoming.strategyId, checked.instrument, names))
    setDraft(checked.params)
    setBudget(startBudget())
    setErrors({})
  })

  useEffect(() => {
    if (!open) return
    let active = true
    void store.catalog().then((result) => {
      if (!active) return
      if (!result.ok) return setLoadError(result.message)
      setCatalog(result.catalog)
      if (research) prefill(result.catalog, research)
    })
    return () => {
      active = false
      // 关上时清掉，下次打开从空白起；写在 effect 本体里会同步再渲染一次
      setCatalog(null)
      setCatalogId(null)
      setInstrument('')
      setNotice(null)
      setLoadError(null)
      setBudget(budgetDraftOf(null))
    }
  }, [open, store, research, exec])

  const clear = (key: string) => {
    setErrors((old) => (key in old ? Object.fromEntries(Object.entries(old).filter(([k]) => k !== key)) : old))
    setNotice(null)
  }

  const submit = async () => {
    if (!entry || !ready) return
    if (host?.execution.store.state.locked) return setNotice(t`交易已锁定`)
    const { values, errors: draftErrors } = changedParams(entry.paramsSchema, {}, draft)
    const parsedBudget = parseBudgetDraft(budget)
    const local: Errors = { ...draftErrors, ...(parsedBudget.ok ? {} : parsedBudget.errors) }
    if (Object.keys(local).length > 0) return setErrors(local)
    setBusy(true)
    const result = await store.create({
      catalogId: entry.id,
      name: name.trim(),
      ...(entry.instrumentParam ? { instrument: typed } : {}),
      ...(venue?.account ? { account: venue.account } : {}),
      params: values,
      ...(parsedBudget.ok ? { budget: parsedBudget.budget } : {}),
    })
    setBusy(false)
    if (result.ok) {
      onCreated({ id: result.id, account: venue?.account ?? '', catalogId: entry.id, catalogVersion: entry.version })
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
      title={t`启动策略`}
      description={t`确认账户、品种和参数`}
      meta={venue?.account}
      led={live ? 'warn' : 'off'}
      width={560}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>{t`取消`}</Button>
          <Button variant={live ? 'danger' : 'primary'} disabled={!ready} onClick={() => void submit()}>
            {busy ? t`正在启动…` : live ? t`启动（实盘）` : t`启动`}
          </Button>
        </>
      }
    >
      <form
        className="kc-run-attach"
        aria-label={t`启动策略`}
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
        {catalog && !entry && !loadError && (
          <>
            <p className="kc-run-strategy-summary">{t`选择策略`}</p>
            {catalog.strategies.map((item) => (
              <Button
                key={item.id}
                type="button"
                title={item.version}
                disabled={!item.attachable}
                onClick={() => pick(catalog, item.id)}
              >
                {item.name} · {versionLabel(item.version, item.versionDate)}
              </Button>
            ))}
          </>
        )}
        {catalog && entry && (
          <>
            {!research && entry.instrumentParam && !engineInstrumentFor(symbol, venue?.instruments ?? []) && (
              <p className="kc-run-note-inline is-warn">
                {symbol
                  ? t`当前品种 ${symbol} 与执行端不匹配，请另选执行品种。`
                  : t`请从执行端选择品种，核对交易所与合约类型。`}
              </p>
            )}
            <div className="kc-run-attach-head">
              <div className="kc-run-field">
                <span>{t`策略`}</span>
                {research ? (
                  <strong title={entry.version}>
                    {entry.name} · {versionLabel(entry.version, entry.versionDate)}
                  </strong>
                ) : (
                  <Button type="button" disabled={busy} onClick={() => setCatalogId(null)}>
                    {entry.name} · {t`更换`}
                  </Button>
                )}
              </div>
              {entry?.instrumentParam && (
                <label className="kc-run-field">
                  <span>{t`品种`}</span>
                  <TextInput
                    aria-label={t`品种`}
                    aria-invalid={errors.instrument ? true : undefined}
                    list={listId}
                    value={instrument}
                    readOnly={!!research}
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
            {entry && (
              <p className="kc-run-strategy-summary">
                {byBar ? t`按每根 K 线的收盘价计算动量并调整仓位` : entry.summary}
              </p>
            )}
            {fields.length > 0 && (
              <fieldset className="kc-run-fields">
                <legend>{t`参数`}</legend>
                {fields.map(([key, property]) => {
                  const window = byBar && (key === 'lookback' || key === 'vol_window')
                  const label = window
                    ? key === 'lookback'
                      ? t`回看窗口（根）`
                      : t`波动率窗口（根）`
                    : paramLabel(key, property)
                  const description = window ? undefined : property.description
                  const value = draft[key]
                  return (
                    <div key={key} className="kc-run-field" title={description}>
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
                              options={property.enum.map((option) => [String(option), enumLabel(String(option))] as const)}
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
                      {description && <p className="kc-run-field-help">{description}</p>}
                      {key === 'bar' && typeof value === 'string' && barHint(value) && (
                        <p className="kc-run-field-help">{barHint(value)}</p>
                      )}
                      {fieldError(key)}
                    </div>
                  )
                })}
              </fieldset>
            )}
            <fieldset className="kc-run-fields">
              <legend>{t`额度（三项都要填）`}</legend>
              <p className="kc-run-field-help">
                {t`引擎还算不出这次会开多大的仓、最多亏多少，这里不估。单笔名义上限是每张单最多下多少钱。`}
                {perOrder !== '' && ` ${t`已按账户 USDT 总额的 10% 预填。`}`}
              </p>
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
            {notice &&
              (() => {
                const refusal = startRefusal(notice)
                if (!refusal)
                  return (
                    <p className="kc-run-note-inline is-warn" role="alert">
                      {notice}
                    </p>
                  )
                const param = refusal.reason ? refusedParam(refusal.reason, draft) : null
                const property = param ? entry.paramsSchema.properties[param] : undefined
                const label = param && property ? paramLabel(param, property) : null
                return (
                  <div className="kc-run-note-inline is-warn" role="alert">
                    <p>{refusal.reason ? t`引擎没让启动：${refusal.reason}` : t`引擎没让启动，没给出原因。`}</p>
                    {label && <p>{t`改「${label}」这一项再试。`}</p>}
                    <details>
                      <summary>{t`详情`}</summary>
                      <pre className="kc-run-refusal">{refusal.detail}</pre>
                    </details>
                  </div>
                )
              })()}
            <button type="submit" hidden />
          </>
        )}
      </form>
    </ConsoleDialog>
  )
}
