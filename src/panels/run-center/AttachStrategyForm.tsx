// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { BUDGET_FIELDS } from '@katanaview/market/wire/engine-budget'
import type { EngineGuardMode } from '@katanaview/market/wire/engine-orders'
import type { EngineAttachCatalog, EngineCatalogResult } from '@katanaview/market/wire/engine'
import { useContext, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { PanelHostContext, type StrategyRunDraft } from '../kit/host'
import { Backtest, type BacktestState } from './Backtest'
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
  parseOptionalBudget,
  startGuardHint,
  researchPrefill,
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
  blocked,
  onOpenChange,
  store,
  symbol,
  taken,
  live,
  exec,
  research,
  guard,
  onCreated,
}: {
  open: boolean
  /** 眼下不能启动的原因（引擎没回音、交易锁着）；能启动是 null。 */
  blocked: string | null
  onOpenChange: (open: boolean) => void
  store: EngineStore
  /** 联动组里图表的品种（我们的写法）；没有是 null。 */
  symbol: string | null
  /** 引擎里已有的实例编号（实例名不重复）。 */
  taken: readonly string[]
  live: boolean
  exec: string
  research: StrategyRunDraft | null
  /** 这个账户怎么守额度（view.accountGuards）；还没有实例时服务不报。 */
  guard: EngineGuardMode | undefined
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
  const [backtest, setBacktest] = useState<BacktestState | null>(null)
  const cancelBacktest = useRef<(() => void) | null>(null)
  /** 从回测来时，引擎这一版跟回测的差别；没勾「仍要启动」不能启动。 */
  const [differences, setDifferences] = useState<readonly string[]>([])
  const [accepted, setAccepted] = useState(false)
  /** 从回测来时，引擎代码跟核对过的不是同一份，但说明和参数没变：只提一句，不用确认。 */
  const [versionNote, setVersionNote] = useState<string | null>(null)
  /** 中途断过：引擎可能重启过，策略清单要重读一遍才能启动。 */
  const [unverified, setUnverified] = useState(false)
  if (open && blocked && !unverified) setUnverified(true)
  const listId = useId()

  const host = useContext(PanelHostContext)
  const names = taken.map(instanceNameOf)
  const venue = catalog?.venues[0] ?? null
  const entry = catalog?.strategies.find((item) => item.id === catalogId) ?? null
  // 品种候选只给跟输入对得上的前 50 个（依据：2026-12-18 实测 OKX 主表 1823 个品种整份塞进 datalist，读屏树大到 agent-browser 两分钟取不完；50 个一屏下拉翻两页）
  const typed = instrument.trim().toUpperCase()
  const ready =
    !!entry?.attachable &&
    !busy &&
    !blocked &&
    !unverified &&
    (!entry.instrumentParam || !!venue?.instruments.includes(typed)) &&
    (differences.length === 0 || accepted)
  const matching = (venue?.instruments ?? []).filter((id) => id.includes(typed)).slice(0, 50)
  const byBar = barCountParams(entry?.id, draft.bar)
  const fields = entry
    ? Object.entries(entry.paramsSchema.properties).filter(([key]) => key !== entry.instrumentParam)
    : []

  const pick = (next: EngineAttachCatalog, id: string) => {
    const chosen = next.strategies.find((item) => item.id === id)
    if (!chosen?.attachable) return
    dropBacktest()
    const param = chosen.instrumentParam
    const fromChart = engineInstrumentFor(symbol, next.venues[0]?.instruments ?? [])
    const start = param ? (fromChart ?? '') : ''
    setCatalogId(id)
    setInstrument(start)
    setName(suggestInstanceName(id, start || null, names))
    setDraft(initialDraft(chosen.paramsSchema, {}))
    setErrors({})
    setNotice(null)
  }

  const prefill = (next: EngineAttachCatalog, incoming: StrategyRunDraft) => {
    const checked = researchPrefill(next, incoming, exec)
    if (!checked.ok) return setLoadError(checked.message)
    setCatalogId(incoming.strategyId)
    setInstrument(checked.instrument)
    setName(suggestInstanceName(incoming.strategyId, checked.instrument, names))
    setDraft(checked.params)
    setDifferences(checked.differences)
    setVersionNote(checked.note)
    setErrors({})
  }

  const loaded = useEffectEvent((result: EngineCatalogResult) => {
    if (!result.ok)
      return setLoadError(t`读不到引擎的策略清单：${result.message}。确认引擎还在跑，关掉这个窗口再试一次。`)
    setCatalog(result.catalog)
    if (research) prefill(result.catalog, research)
  })

  const reverified = useEffectEvent((result: EngineCatalogResult) => {
    if (!result.ok || JSON.stringify(result.catalog) !== JSON.stringify(catalog)) {
      setAccepted(false)
      setCatalogId(null)
      loaded(result)
    }
    if (result.ok) setUnverified(false)
  })

  useEffect(() => {
    if (!open || blocked || !unverified) return
    let active = true
    void store.catalog().then((result) => active && reverified(result))
    return () => {
      active = false
    }
  }, [open, blocked, unverified, store])

  useEffect(() => {
    if (!open) return
    let active = true
    void store.catalog().then((result) => active && loaded(result))
    return () => {
      active = false
      // 关上时清掉，下次打开从空白起；写在 effect 本体里会同步再渲染一次
      setCatalog(null)
      setCatalogId(null)
      setInstrument('')
      setNotice(null)
      setLoadError(null)
      cancelBacktest.current?.()
      cancelBacktest.current = null
      setBacktest(null)
      setDifferences([])
      setAccepted(false)
      setVersionNote(null)
      setUnverified(false)
      setBudget(budgetDraftOf(null))
    }
  }, [open, store, research, exec])

  /** 表单一改，上一次的回测就不算数了；关上表单也一样。 */
  const dropBacktest = () => {
    cancelBacktest.current?.()
    cancelBacktest.current = null
    setBacktest(null)
  }
  useEffect(() => () => cancelBacktest.current?.(), [])

  const runBacktest = () => {
    if (!entry || !ready) return
    const { values, errors: draftErrors } = changedParams(entry.paramsSchema, {}, draft)
    if (Object.keys(draftErrors).length > 0) return setErrors(draftErrors)
    dropBacktest()
    setBacktest({ running: true })
    cancelBacktest.current = store.backtest(
      { strategy: entry.id, ...(entry.instrumentParam ? { instrument: typed } : {}), params: values },
      (outcome) => {
        cancelBacktest.current = null
        setBacktest({ running: false, outcome })
      },
    )
  }

  const clear = (key: string) => {
    dropBacktest()
    setErrors((old) => (key in old ? Object.fromEntries(Object.entries(old).filter(([k]) => k !== key)) : old))
    setNotice(null)
  }

  const submit = async () => {
    if (!entry || !ready) return
    if (host?.execution.store.state.locked) return setNotice(t`交易已锁定`)
    const { values, errors: draftErrors } = changedParams(entry.paramsSchema, {}, draft)
    const parsedBudget = parseOptionalBudget(budget)
    const local: Errors = { ...draftErrors, ...(parsedBudget.ok ? {} : parsedBudget.errors) }
    if (Object.keys(local).length > 0) return setErrors(local)
    setBusy(true)
    const result = await store.create({
      catalogId: entry.id,
      name: name.trim(),
      ...(entry.instrumentParam ? { instrument: typed } : {}),
      ...(venue?.account ? { account: venue.account } : {}),
      params: values,
      ...(parsedBudget.ok && parsedBudget.budget ? { budget: parsedBudget.budget } : {}),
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
          {backtest?.running ? (
            <Button onClick={dropBacktest}>{t`取消回测`}</Button>
          ) : (
            <Button disabled={!ready} onClick={runBacktest}>{t`先回测`}</Button>
          )}
          <Button variant={live ? 'danger' : 'primary'} disabled={!ready} onClick={() => void submit()}>
            {busy ? t`正在启动…` : live ? t`启动（实盘）` : t`启动`}
          </Button>
        </>
      }
    >
      <form
        className="kc-run-attach"
        aria-label={t`启动策略`}
        // 回车只确认这一格的输入。启动会真的下单，只认「启动」按钮，不走表单提交。
        onSubmit={(event) => event.preventDefault()}
      >
        {blocked && (
          <p className="kc-run-note-inline is-warn" role="status">
            {blocked}
          </p>
        )}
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
              <Button key={item.id} type="button" disabled={!item.attachable} onClick={() => pick(catalog, item.id)}>
                {item.name} · {item.version}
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
                  <strong>
                    {entry.name} · {entry.version}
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
                      {description && <p className="kc-run-field-help">{description}</p>}
                      {fieldError(key)}
                    </div>
                  )
                })}
              </fieldset>
            )}
            <fieldset className="kc-run-fields">
              <legend>{t`额度（可全部留空，设置时须填满三项）`}</legend>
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
              <p className="kc-run-note-inline kc-run-budget-note">{startGuardHint(guard)}</p>
            </fieldset>
            {differences.length > 0 && (
              <div className="kc-run-note-inline is-warn kc-run-differences" role="group" aria-label={t`跟回测的差别`}>
                <p>{t`引擎里的策略跟回测有差别：`}</p>
                <ul>
                  {differences.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
                <Checkbox checked={accepted} onChange={setAccepted}>{t`我知道有差别，仍要启动`}</Checkbox>
              </div>
            )}
            {versionNote && <p className="kc-run-note-inline">{versionNote}</p>}
            {notice && (
              <p className="kc-run-note-inline is-warn" role="alert">
                {notice}
              </p>
            )}
          </>
        )}
        {backtest && <Backtest state={backtest} />}
      </form>
    </ConsoleDialog>
  )
}
