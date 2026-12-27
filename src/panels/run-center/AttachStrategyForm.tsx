// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import {
  ENGINE_CAP_FIELDS,
  previewAllowsStart,
  type EngineAttachCatalog,
  type EngineCatalogResult,
  type EngineCapField,
  type EnginePreviewInput,
  type EnginePreviewResult,
} from '@katanaview/market/wire/engine'
import { BUDGET_FIELDS } from '@katanaview/market/wire/engine-budget'
import { useContext, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { PanelHostContext, type StrategyRunDraft } from '../kit/host'
import { money, percent } from '../kit/number-text'
import { Backtest, type BacktestState } from './Backtest'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { CapInputs } from './InstanceLimits'
import { PreviewEstimate } from './PreviewEstimate'
import {
  attachFieldError,
  capDraftOf,
  parseCapDraft,
  type CapDraft,
  type CapValues,
  budgetDraftOf,
  budgetFieldName,
  budgetNotSaved,
  budgetUnavailable,
  changedParams,
  engineInstrumentFor,
  initialDraft,
  instanceNameOf,
  paramLabel,
  barCountParams,
  barHint,
  drawdownLineNote,
  enumLabel,
  fillSuggested,
  chosenBudget,
  launchRecord,
  quoteCurrencyOf,
  refusedParam,
  startRefusal,
  createUnanswered,
  engineTooOld,
  limitsNotApplied,
  researchPrefill,
  suggestInstanceName,
  type BudgetDraft,
  type ParamDraft,
  versionLabel,
} from './run-center-model'

// 挂策略（k-atana attach.py）：从引擎的策略库挑一个，配品种、实例名、参数（默认值与可选值来自引擎给的 schema）、单笔与持仓名义上限（引擎给预估和建议值）和回撤线，挂上就跑。
// 品种先取联动组里图表的品种（引擎认得的才用），否则用策略的默认品种。参数只发改过的（没改的跟着策略库的默认走）。
// 服务先查一遍（不过按字段写在字段下），过了转给引擎；引擎再查一遍，然后重建节点，新实例几秒后出现在实例表里。

type Errors = Record<string, string>

/** 停手这么久才问引擎预估（预估要现拉 K 线）。起步值。 */
const PREVIEW_DELAY_MS = 400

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
  /** 说了不设回撤线。 */
  const [noLine, setNoLine] = useState(false)
  const [caps, setCaps] = useState<CapDraft>(capDraftOf(undefined))
  // 人改过的项不再被引擎的建议值盖掉
  const [typedCaps, setTypedCaps] = useState<readonly EngineCapField[]>([])
  const [preview, setPreview] = useState<{ context: string; request: string; result: EnginePreviewResult } | null>(null)
  // 建议值只在换了策略、品种或参数时填一次
  /** 人点了几次「重新预估」。 */
  const [attempt, setAttempt] = useState(0)
  const [filledFor, setFilledFor] = useState<string | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [backtest, setBacktest] = useState<BacktestState | null>(null)
  const cancelBacktest = useRef<(() => void) | null>(null)
  /** 从回测来时，引擎这一版跟回测的差别；没勾「仍要启动」不能启动。 */
  const [differences, setDifferences] = useState<readonly string[]>([])
  const [accepted, setAccepted] = useState(false)
  /** 中途断过：引擎可能重启过，策略清单要重读一遍才能启动。 */
  const [unverified, setUnverified] = useState(false)
  if (open && blocked && !unverified) {
    setUnverified(true)
    // 重连上来的可能是另一个引擎，之前的预估不算数
    setPreview(null)
  }
  const listId = useId()
  const tested = research
    ? `${money(research.backtest.result.drawdown)} ${quoteCurrencyOf(research.instrumentId) ?? ''} · ${percent(research.backtest.result.drawdownRate)}`
    : null

  const host = useContext(PanelHostContext)
  const names = taken.map(instanceNameOf)
  const venue = catalog?.venues[0] ?? null
  const entry = catalog?.strategies.find((item) => item.id === catalogId) ?? null
  // 品种候选只给跟输入对得上的前 50 个（依据：2026-12-18 实测 OKX 主表 1823 个品种整份塞进 datalist，读屏树大到 agent-browser 两分钟取不完；50 个一屏下拉翻两页）
  const typed = instrument.trim().toUpperCase()
  const complete =
    !!entry?.attachable &&
    !busy &&
    !blocked &&
    !unverified &&
    (!entry.instrumentParam || !!venue?.instruments.includes(typed))
  const matching = (venue?.instruments ?? []).filter((id) => id.includes(typed)).slice(0, 50)
  const byBar = barCountParams(entry?.id, draft.bar)
  const fields = entry
    ? Object.entries(entry.paramsSchema.properties).filter(([key]) => key !== entry.instrumentParam)
    : []

  // 启动预估：策略、品种、参数齐了就问引擎；上限一起带上，超单笔上限由引擎判。
  const checkedDraft = entry ? changedParams(entry.paramsSchema, {}, draft) : null
  const previewable =
    !!entry?.attachable &&
    !!checkedDraft &&
    Object.keys(checkedDraft.errors).length === 0 &&
    (!entry.instrumentParam || !!venue?.instruments.includes(typed))
  const context = previewable
    ? JSON.stringify({
        catalogId: entry.id,
        ...(entry.instrumentParam ? { instrument: typed } : {}),
        params: checkedDraft.values,
      })
    : null
  const parsedCaps = parseCapDraft(caps, [])
  const request =
    context === null
      ? null
      : JSON.stringify({ ...(JSON.parse(context) as object), ...(parsedCaps.ok ? parsedCaps.values : {}) })
  const shownPreview = preview && preview.context === context ? preview.result : null
  // 改了上限、新的一份还没回来：旧的数留着看（弹窗不跳），标题写明在重新预估，但不算数
  const currentPreview = preview?.request === request ? shownPreview : null
  // 引擎给出预估才让点启动；没回来、超时、断线、引擎太旧都不行。参数还填错着（context 为空）时留着能点，点了把错写到字段下
  const estimated = previewAllowsStart(currentPreview)
  const ready = complete && (context === null || estimated) && (differences.length === 0 || accepted)

  const askPreview = useEffectEvent(async (asked: string, sent: string, live: () => boolean) => {
    const result = await store.preview(JSON.parse(sent) as EnginePreviewInput)
    if (!live()) return
    setPreview({ context: asked, request: sent, result })
    if (filledFor === asked) return
    setFilledFor(asked)
    const suggested = result.ok ? result.preview.suggested : null
    setCaps((old) => fillSuggested(old, typedCaps, suggested))
  })

  useEffect(() => {
    if (!open || blocked || unverified || context === null || request === null) return
    let live = true
    const timer = setTimeout(() => {
      void askPreview(context, request, () => live)
    }, PREVIEW_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, blocked, unverified, context, request, attempt])

  const suggestedFields = ENGINE_CAP_FIELDS.filter(
    (field) =>
      !typedCaps.includes(field) &&
      shownPreview?.ok === true &&
      caps[field] !== '' &&
      caps[field] === shownPreview.preview.suggested?.[field],
  )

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
      setUnverified(false)
      setBudget(budgetDraftOf(null))
      setNoLine(false)
      setCaps(capDraftOf(undefined))
      setTypedCaps([])
      setPreview(null)
      setFilledFor(null)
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
    const parsedBudget = chosenBudget(budget, noLine)
    const required = parseCapDraft(caps)
    const local: Errors = {
      ...draftErrors,
      ...(parsedBudget.ok ? {} : parsedBudget.errors),
      ...(required.ok ? {} : (required.errors as Errors)),
    }
    if (Object.keys(local).length > 0) return setErrors(local)
    if (!estimated) return
    setBusy(true)
    const result = await store.create({
      catalogId: entry.id,
      name: name.trim(),
      ...(entry.instrumentParam ? { instrument: typed } : {}),
      ...(venue?.account ? { account: venue.account } : {}),
      params: values,
      ...(parsedBudget.ok && parsedBudget.budget ? { budget: parsedBudget.budget } : {}),
      ...(required.ok ? required.values : {}),
      ...(research ? { launch: launchRecord(entry.paramsSchema, research, draft) } : {}),
    })
    setBusy(false)
    if (result.ok) {
      onCreated({ id: result.id, account: venue?.account ?? '', catalogId: entry.id, catalogVersion: entry.version })
      onOpenChange(false)
      return
    }
    if (result.error === 'unanswered') return setNotice(createUnanswered())
    if (result.error === 'limits_unsupported') return setNotice(engineTooOld())
    if (result.error === 'budget_unavailable') return setNotice(budgetUnavailable(result.message))
    if (result.error === 'budget_not_saved') return setNotice(budgetNotSaved(result))
    if (result.error === 'limits_not_applied') return setNotice(limitsNotApplied(result))
    if (result.error === 'invalid' && result.fields) {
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
                              options={property.enum.map(
                                (option) => [String(option), enumLabel(String(option))] as const,
                              )}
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
              <legend>
                {shownPreview && !currentPreview
                  ? t`启动预估与限额（两项必填） · 限额改了，正在重新预估…`
                  : t`启动预估与限额（两项必填）`}
              </legend>
              <PreviewEstimate
                result={shownPreview}
                pending={context !== null && shownPreview === null}
                onRetry={() => {
                  setPreview(null)
                  setAttempt((count) => count + 1)
                }}
              />
              <CapInputs
                draft={caps}
                errors={errors as CapValues}
                suggested={suggestedFields}
                onChange={(field, value) => {
                  setCaps((old) => ({ ...old, [field]: value }))
                  setTypedCaps((old) => (old.includes(field) ? old : [...old, field]))
                  clear(field)
                }}
              />
            </fieldset>
            <fieldset className="kc-run-fields">
              <legend>{t`额度（填回撤线，或选「不设」）`}</legend>
              {BUDGET_FIELDS.map((field) => (
                <div key={field} className="kc-run-field">
                  <label>
                    <span>
                      {budgetFieldName(field)}
                      <em className="kc-run-range">{t`触线后暂停`}</em>
                    </span>
                    <TextInput
                      aria-label={budgetFieldName(field)}
                      aria-invalid={errors[field] ? true : undefined}
                      inputMode="decimal"
                      value={budget[field]}
                      disabled={noLine}
                      autoComplete="off"
                      onChange={(event) => {
                        setBudget((old) => ({ ...old, [field]: event.target.value }))
                        clear(field)
                      }}
                    />
                  </label>
                  {fieldError(field)}
                  <Checkbox
                    checked={noLine}
                    onChange={(next) => {
                      setNoLine(next)
                      clear(field)
                    }}
                  >{t`不设`}</Checkbox>
                </div>
              ))}
              <div className="kc-run-line-notes">
                {tested && <p className="kc-run-note-inline">{t`这份回测的最大回撤：${tested}`}</p>}
                {!noLine && <p className="kc-run-note-inline is-warn">{drawdownLineNote()}</p>}
              </div>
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
          </>
        )}
        {backtest && <Backtest state={backtest} />}
      </form>
    </ConsoleDialog>
  )
}
