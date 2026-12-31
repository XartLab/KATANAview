// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useDirectoryView } from '../../connections/sources/data-sources'
import {
  ENGINE_EXIT_FIELDS,
  type EngineExitField,
  type EngineOwnLimits,
  ENGINE_CAP_FIELDS,
  previewAllowsStart,
  type EngineAttachCatalog,
  type EngineCatalogResult,
  type EngineCapField,
  type EnginePreviewInput,
  type EnginePreviewResult,
  type EngineInstance,
  type EngineSnapshot,
} from '@katanaview/market/wire/engine'
import { useContext, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { PanelHostContext, type StrategyRunDraft } from '../kit/host'
import { money, percent } from '../kit/number-text'
import { AshareLotWatch, type LotQuote } from './AshareLotWatch'
import { LotNote, shortfallText } from './LotNote'
import {
  amountShortfall,
  ashareDefaults,
  ashareProperty,
  buyCount,
  CRYPTO_MONEY_PARAMS,
  lotCost,
} from './ashare-launch'
import { Backtest, type BacktestState } from './Backtest'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { CapInputs } from './InstanceLimits'
import { AccountLineNotes } from './AccountLineNotes'
import { AI_PARAMS, aiKeyNameError, aiKeyNameHelp, refusedAiInput } from './ai-params'
import { PreviewEstimate, RiskNote } from './PreviewEstimate'
import { TrialBar } from './TrialBar'
import { SignalFileNote } from './SignalFileNote'
import { capSuggestion, fillRisk, riskSuggestion, type RiskSuggestion } from './launch-suggestions'
import {
  attachFieldError,
  capDraftOf,
  parseCapDraft,
  SIZE_FIELDS,
  capFieldName,
  type CapDraft,
  type CapValues,
  changedParams,
  engineInstrumentFor,
  stoppedHolder,
  initialDraft,
  instanceNameOf,
  paramLabel,
  barCountParams,
  barHint,
  drawdownHelp,
  limitsUnsaved,
  enumLabel,
  fillSuggested,
  launchRecord,
  quoteCurrencyOf,
  refusedParam,
  startRefusal,
  createUnanswered,
  engineTooOld,
  exitsTooOld,
  limitsNotApplied,
  noLineText,
  researchPrefill,
  suggestInstanceName,
  type ParamDraft,
  versionLabel,
} from './run-center-model'
import { ExitInputs } from './ExitInputs'
import { exitDraftOf, parseExitDraft, volumeAllowed, type ExitDraft, type ExitErrors } from './exit-limits-model'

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
  linesSupported,
  accountStop = null,
  gate,
  instances = [],
  instanceLimits,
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
  /** 引擎认不认回撤线；false 是旧引擎。 */
  linesSupported: boolean
  /** 账户总回撤闸的线（百分数）；没有是 null。 */
  accountStop?: string | null
  /** 快照里的账户回撤闸和已有实例：回撤线下面的提示照它们写。 */
  gate?: EngineSnapshot['engine']['drawdownGate']
  instances?: readonly EngineInstance[]
  /** 场上实例自己的设置：带不带出场的键就是引擎认不认。 */
  instanceLimits: readonly (EngineOwnLimits | undefined)[]
  research: StrategyRunDraft | null
  onCreated: (row: { id: string; account: string; catalogId: string; catalogVersion: string }) => void
}) {
  const { t } = useLingui()
  const [catalog, setCatalog] = useState<EngineAttachCatalog | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [catalogId, setCatalogId] = useState<string | null>(null)
  const [instrument, setInstrument] = useState('')
  const [name, setName] = useState('')
  // 人没改过实例名时，建议名跟着品种走
  const [typedName, setTypedName] = useState(false)
  const [draft, setDraft] = useState<Record<string, ParamDraft>>({})
  /** 说了不设回撤线。 */
  const [noLine, setNoLine] = useState(false)
  const [caps, setCaps] = useState<CapDraft>(capDraftOf(undefined))
  // 人改过的项不再被引擎的建议值盖掉
  const [typedCaps, setTypedCaps] = useState<readonly EngineCapField[]>([])
  const [exits, setExits] = useState<ExitDraft>(exitDraftOf(undefined))
  const exitsUnsupported = ENGINE_EXIT_FIELDS.filter((field) =>
    instanceLimits.length > 0 ? instanceLimits.every((own) => own?.[field] === undefined) : !linesSupported,
  )
  const exitsUnknown = instanceLimits.length === 0
  const [preview, setPreview] = useState<{ context: string; request: string; result: EnginePreviewResult } | null>(null)
  // 建议值只在换了策略、品种或参数时填一次
  /** 人点了几次「重新预估」。 */
  const [attempt, setAttempt] = useState(0)
  const [filledFor, setFilledFor] = useState<string | null>(null)
  // 单笔风险不用策略默认值起步，按账户额度给建议（见 riskSuggestion）；人一改就不再代填。
  const [autoRisk, setAutoRisk] = useState(false)
  const [risk, setRisk] = useState<{ key: string | null; advice: RiskSuggestion } | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [backtest, setBacktest] = useState<BacktestState | null>(null)
  const cancelBacktest = useRef<(() => void) | null>(null)
  /** 表单一改，上一次的回测就不算数了；关上表单也一样。 */
  const dropBacktest = () => {
    cancelBacktest.current?.()
    cancelBacktest.current = null
    setBacktest(null)
  }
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
  /** 人在这张表单里填过金额就不再代填。 */
  const [typedMoney, setTypedMoney] = useState(false)
  /** A 股默认金额按哪只填过；换品种重填。 */
  const [moneyFor, setMoneyFor] = useState<string | null>(null)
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
  // 停掉的实例在删掉之前还占着它的品种，引擎只在点「启动」后才说；这里先指出是哪一个。
  // A 股节点：单位是人民币，数量按一手；现价只认实时推来的。
  const ashare = venue?.market === 'ashare'
  const lotRef = ashare && venue.instruments.includes(typed) ? typed : null
  const [watched, setWatched] = useState<LotQuote | null>(null)
  const quoted = lotRef !== null && watched?.ref === lotRef ? watched : null
  const lot = quoted?.lot ?? null
  const price = quoted?.price ?? null
  const cost = lot ? lotCost(lot, price) : null
  const buysByAmount = ashare && !!entry && 'amount' in entry.paramsSchema.properties
  const shortfall = buysByAmount && amountShortfall(draft.amount, cost)
  const periods = ashare && entry?.id === 'dca' ? buyCount(draft.amount, draft.capital) : null
  if (buysByAmount && !research && !typedMoney && lotRef !== moneyFor) {
    const money = lot ? ashareDefaults(lot, price, entry.paramsSchema.properties) : null
    // 换了品种、新的价还没到：先清掉上一只的金额
    if (money || (draft.amount ?? '') !== '') {
      setDraft((old) => ({
        ...old,
        amount: money?.amount ?? '',
        ...('capital' in old ? { capital: money?.capital ?? '' } : {}),
      }))
      setMoneyFor(money ? lotRef : null)
    }
  }
  const holder = entry ? (stoppedHolder(instances, [typed, ...Object.values(draft)])?.id ?? null) : null
  const byBar = barCountParams(entry?.id, draft.bar)
  const fields = entry
    ? Object.entries(entry.paramsSchema.properties).filter(([key]) => key !== entry.instrumentParam)
    : []
  const asksAi = !!entry && 'model_url' in entry.paramsSchema.properties
  const aiFields = asksAi ? fields.filter(([key]) => AI_PARAMS.has(key)) : []
  const plainFields = asksAi ? fields.filter(([key]) => !AI_PARAMS.has(key)) : fields

  // 这个实例自己的品种：单独的品种参数，或参数里写的那几个。成交额挑品种时它们一定在候选里。
  const ownInstruments = !entry
    ? []
    : (entry.instrumentParam ? [typed] : Object.values(draft).flatMap((value) => String(value).split(',')))
        .map((id) => id.trim())
        .filter((id) => venue?.instruments.includes(id))
  const volumeDirectory = useDirectoryView().byRef
  const volumeOk = volumeAllowed(ownInstruments, venue?.instruments, volumeDirectory)

  // 启动预估：策略、品种、参数齐了就问引擎；上限一起带上，超单笔上限由引擎判。
  // 建议值要先有一份预估：还空着时拿策略默认值去问，问回来的数不摆给人看。
  const riskEmpty = autoRisk && draft.risk === ''
  const checkedDraft = entry
    ? changedParams(
        entry.paramsSchema,
        {},
        riskEmpty ? { ...draft, risk: initialDraft(entry.paramsSchema, {}).risk } : draft,
      )
    : null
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
  // 预估只认两项名义上限，回撤线不带
  const parsedCaps = parseCapDraft({ ...caps, drawdownStop: '' }, [])
  const request =
    context === null
      ? null
      : JSON.stringify({ ...(JSON.parse(context) as object), ...(parsedCaps.ok ? parsedCaps.values : {}) })
  // 除单笔风险外的输入变了，才重算它的建议值
  const riskKey =
    autoRisk && context !== null
      ? JSON.stringify([
          catalogId,
          typed,
          { ...checkedDraft?.values, risk: undefined },
          typedCaps.includes('maxNotional') ? caps.maxNotional : null,
          typedCaps.includes('maxPositionNotional') ? caps.maxPositionNotional : null,
        ])
      : null
  const shownPreview = preview && preview.context === context ? preview.result : null
  // 改了上限、新的一份还没回来：旧的数留着看（弹窗不跳），标题写明在重新预估，但不算数
  const currentPreview = preview?.request === request ? shownPreview : null
  // 引擎给出预估才让点启动；没回来、超时、断线、引擎太旧都不行。参数还填错着（context 为空）时留着能点，点了把错写到字段下
  const estimated = previewAllowsStart(currentPreview)
  const ready = complete && !shortfall && (context === null || estimated) && (differences.length === 0 || accepted)

  const askPreview = useEffectEvent(async (asked: string, sent: string, live: () => boolean) => {
    const result = await store.preview(JSON.parse(sent) as EnginePreviewInput)
    if (!live()) return
    setPreview({ context: asked, request: sent, result })
    const over = result.ok && !!result.preview.estimate?.exceedsMaxNotional && draft.risk !== ''
    // 同样的输入已经算过、这次只是刷新没成：留着算好的值。没成的不记账，重新预估成功后再算。
    const stale = risk?.key !== riskKey || over
    if (entry && riskKey !== null && stale) {
      const suggested = capSuggestion(result, catalogId, draft)?.values
      const cap = (field: 'maxNotional' | 'maxPositionNotional') =>
        typedCaps.includes(field) ? caps[field] : suggested?.[field]
      const sentRisk = riskEmpty ? initialDraft(entry.paramsSchema, {}).risk : draft.risk
      const advice = riskSuggestion(
        result,
        [cap('maxNotional'), cap('maxPositionNotional')],
        String(sentRisk),
        String(initialDraft(entry.paramsSchema, {}).risk),
      )
      setRisk({ key: result.ok ? riskKey : null, advice })
      setDraft((old) => fillRisk(old, draft.risk, advice.value ?? ''))
      setErrors(({ risk: _, ...rest }) => rest)
    }
    if (filledFor === asked) return
    const filled = capSuggestion(result, catalogId, draft)?.values ?? null
    // 预估没成、也没别的建议值时不记账：重新预估成功后照样预填。
    if (result.ok || filled) setFilledFor(asked)
    // 只在这张新实例的启动窗口里预填；在跑的、存着的实例从不代填。
    setCaps((old) => fillSuggested(old, typedCaps, filled))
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

  const ownLine = caps.drawdownStop.trim()
  const ownUnit = (shownPreview?.ok && shownPreview.preview.currency) || ''
  const suggestion = capSuggestion(shownPreview, catalogId, draft)
  const suggestedFields = ENGINE_CAP_FIELDS.filter(
    (field) => !typedCaps.includes(field) && caps[field] !== '' && caps[field] === suggestion?.values[field],
  )
  const equity = shownPreview?.ok ? shownPreview.preview.equity : null
  const basis = (field: EngineCapField) => {
    const value = suggestion?.values[field] ?? ''
    if (suggestion?.source === 'dca')
      return field === 'maxNotional'
        ? t`建议值 ${value} = 每期金额。引擎按下单时的价格核对，价格跳动可能略超被拒，可调高。`
        : t`建议值 ${value} = 总投入上限。持仓按市价算，涨价后接近上限会提前停买，可调高。`
    return equity == null ? t`建议值，可改` : t`建议值：引擎按账户权益 ${equity} ${ownUnit} 换算，可改`
  }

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
    setTypedName(false)
    const hasRisk = 'risk' in chosen.paramsSchema.properties
    const blank =
      next.venues[0]?.market === 'ashare'
        ? Object.fromEntries(
            CRYPTO_MONEY_PARAMS.filter((key) => key in chosen.paramsSchema.properties).map((k) => [k, '']),
          )
        : {}
    setDraft({ ...initialDraft(chosen.paramsSchema, {}), ...blank, ...(hasRisk ? { risk: '' } : {}) })
    setTypedMoney(false)
    setMoneyFor(null)
    setAutoRisk(hasRisk)
    setRisk(null)
    setErrors({})
    setNotice(null)
  }

  const prefill = (next: EngineAttachCatalog, incoming: StrategyRunDraft) => {
    const checked = researchPrefill(next, incoming, exec)
    if (!checked.ok) return setLoadError(checked.message)
    setCatalogId(incoming.strategyId)
    setInstrument(checked.instrument)
    setName(suggestInstanceName(incoming.strategyId, checked.instrument, names))
    setTypedName(false)
    setDraft(checked.params)
    setAutoRisk(false)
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
      // 策略可能换了版本，手上那份回测（和还在跑的）不是它的
      dropBacktest()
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
      setNoLine(false)
      setCaps(capDraftOf(undefined))
      setExits(exitDraftOf(undefined))
      setTypedCaps([])
      setPreview(null)
      setFilledFor(null)
      setAutoRisk(false)
      setRisk(null)
      setTypedMoney(false)
      setMoneyFor(null)
    }
  }, [open, store, research, exec])

  useEffect(() => () => cancelBacktest.current?.(), [])

  const repick = () => {
    dropBacktest()
    setCatalogId(null)
  }

  /** 填了、但引擎回测不算的项：结果旁要写明，不然会以为算进去了。 */
  const exitValues = parseExitDraft(exits, ownInstruments, volumeDirectory).values
  const notBacktested = [
    ...ENGINE_CAP_FIELDS.filter((field) => caps[field].trim() !== '' && !(field === 'drawdownStop' && noLine)),
    ...ENGINE_EXIT_FIELDS.filter((field) => exitValues[field] != null),
  ].map(capFieldName)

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
    const withoutLine = noLine || !linesSupported
    // 回撤线必须明确选：填一个金额，或选「不设」；旧引擎没有线可填。
    const required = parseCapDraft(
      withoutLine ? { ...caps, drawdownStop: '' } : caps,
      withoutLine ? SIZE_FIELDS : ENGINE_CAP_FIELDS,
    )
    const checked = parseExitDraft(
      volumeOk ? exits : { ...exits, volumeTop: exitDraftOf(undefined).volumeTop },
      ownInstruments,
      volumeDirectory,
    )
    const local: Errors = {
      ...draftErrors,
      ...checked.errors,
      ...(required.ok ? {} : (required.errors as Errors)),
      ...(!withoutLine && caps.drawdownStop.trim() === '' ? { drawdownStop: t`填一个金额，或选「不设」` } : {}),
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
      ...(required.ok ? required.values : {}),
      // 空着的和引擎不认识的不带
      ...Object.fromEntries(
        Object.entries(checked.values).filter(
          ([field, value]) => value !== null && !exitsUnsupported.includes(field as EngineExitField),
        ),
      ),
      ...(research ? { launch: launchRecord(entry.paramsSchema, research, draft) } : {}),
    })
    setBusy(false)
    if (result.ok) {
      onCreated({ id: result.id, account: venue?.account ?? '', catalogId: entry.id, catalogVersion: entry.version })
      onOpenChange(false)
      return
    }
    if (result.error === 'unanswered') return setNotice(createUnanswered())
    if (result.error === 'limits_unsupported')
      return setNotice(result.missing ? exitsTooOld(result.missing) : engineTooOld())
    if (result.error === 'limits_unsaved') return setNotice(limitsUnsaved(result.message))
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

  // 像密钥的输入不进草稿：草稿会随启动预估发出去
  const type = (key: string, next: string) => {
    const refused = refusedAiInput(key, next)
    if (!refused || refused.clear) setDraft((old) => ({ ...old, [key]: refused ? '' : next }))
    if (key === 'risk') setAutoRisk(false)
    if (key === 'amount' || key === 'capital') setTypedMoney(true)
    clear(key)
    const message = refused?.message ?? (key === 'model_key_env' ? aiKeyNameError(next) : null)
    if (message) setErrors((old) => ({ ...old, [key]: message }))
  }

  const renderField = ([key, property]: (typeof fields)[number]) => {
    const window = byBar && (key === 'lookback' || key === 'vol_window')
    const label = window
      ? key === 'lookback'
        ? t`回看窗口（根）`
        : t`波动率窗口（根）`
      : paramLabel(key, ashare ? ashareProperty(property) : property)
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
                spellCheck={false}
                placeholder={key === 'model_key_env' ? 'AI_MODEL_KEY' : undefined}
                onChange={(event) => type(key, event.target.value)}
              />
            )}
          </label>
        )}
        {description && <p className="kc-run-field-help">{description}</p>}
        {key === 'model_key_env' && <p className="kc-run-field-help">{aiKeyNameHelp()}</p>}
        {key === 'risk' && autoRisk && <RiskNote advice={risk?.advice ?? null} unit={ownUnit} />}
        {key === 'bar' && typeof value === 'string' && barHint(value) && (
          <p className="kc-run-field-help">{barHint(value)}</p>
        )}
        {key === 'bar' && exec === 'sandbox' && !research && !property.enum && typeof value === 'string' && (
          <TrialBar
            value={value}
            fallback={String(property.default ?? '')}
            interval={entry?.id === 'dca' ? String(draft.interval_days ?? '') : null}
            onChange={(next) => {
              setDraft((old) => ({ ...old, [key]: next }))
              clear(key)
            }}
          />
        )}
        {key === 'amount' && shortfall && lot && (
          <p className="kc-run-field-error" role="alert">
            {shortfallText(lot, price!, cost!)}
          </p>
        )}
        {key === 'capital' && periods !== null && <p className="kc-run-field-help">{t`约买 ${periods} 期后停`}</p>}
        {fieldError(key)}
      </div>
    )
  }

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
          {linesSupported && !noLine && ownLine !== '' && (
            <p className="kc-run-attach-summary">
              {t`这次启动带回撤线 ${ownLine} ${ownUnit}。到线时引擎只许这个实例减仓、撤掉没成交的加仓单，本机服务暂停这个实例。`}
            </p>
          )}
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
            {holder && (
              <p className="kc-run-note-inline is-warn">
                {t`停掉的实例 ${holder} 还占着这个品种：先在实例列表删掉它，或换一个品种。`}
              </p>
            )}
            {!research &&
              entry.instrumentParam &&
              !venue?.instruments.includes(typed) &&
              !engineInstrumentFor(symbol, venue?.instruments ?? []) && (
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
                  <Button type="button" disabled={busy} onClick={repick}>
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
                      const next = event.target.value.trim().toUpperCase()
                      if (!typedName && venue?.instruments.includes(next)) {
                        setName(suggestInstanceName(entry.id, next, names))
                        clear('name')
                      }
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
                    setTypedName(true)
                    clear('name')
                  }}
                />
                {fieldError('name')}
              </label>
            </div>
            {lotRef !== null && <AshareLotWatch symbol={lotRef} onChange={setWatched} />}
            {lot && <LotNote lot={lot} price={price} cost={cost} filled={buysByAmount && moneyFor === lotRef} />}
            {entry && (
              <>
                <p className="kc-run-strategy-summary">
                  {byBar ? t`按每根 K 线的收盘价计算动量并调整仓位` : entry.summary}
                </p>
                {entry.id === 'tv_signal' && <SignalFileNote exec={exec} />}
              </>
            )}
            {plainFields.length > 0 && (
              <fieldset className="kc-run-fields">
                <legend>{t`参数`}</legend>
                {plainFields.map(renderField)}
              </fieldset>
            )}
            {aiFields.length > 0 && (
              <fieldset className="kc-run-fields">
                <legend>{t`AI 信号（可不填）`}</legend>
                <p className="kc-run-note-inline kc-run-ai-note">
                  {t`接口地址和模型名都填了，引擎才定时问 AI 买还是卖。密钥放在引擎进程的环境变量里，这里只填变量名，不要粘贴密钥。`}
                </p>
                {aiFields.map(renderField)}
              </fieldset>
            )}
            <fieldset className="kc-run-fields">
              <legend>
                {shownPreview && !currentPreview
                  ? t`启动预估与限额（两项必填） · 限额改了，正在重新预估…`
                  : t`启动预估与限额（两项必填）`}
              </legend>
              <PreviewEstimate
                catalogId={catalogId}
                suggested={suggestion !== null}
                result={riskEmpty && shownPreview?.ok ? null : shownPreview}
                pending={context !== null && shownPreview === null}
                onRetry={() => {
                  setPreview(null)
                  setAttempt((count) => count + 1)
                }}
              />
              <CapInputs
                draft={caps}
                fields={SIZE_FIELDS}
                errors={errors as CapValues}
                suggested={suggestedFields}
                basis={basis}
                onChange={(field, value) => {
                  setCaps((old) => ({ ...old, [field]: value }))
                  setTypedCaps((old) => (old.includes(field) ? old : [...old, field]))
                  clear(field)
                }}
              />
            </fieldset>
            <fieldset className="kc-run-fields">
              <legend>{t`回撤线（填金额，或选「不设」）`}</legend>
              <div className="kc-run-field">
                <label>
                  <span>
                    {capFieldName('drawdownStop')}
                    <em className="kc-run-range">{t`到线只许减仓`}</em>
                  </span>
                  <TextInput
                    aria-label={capFieldName('drawdownStop')}
                    aria-invalid={errors.drawdownStop ? true : undefined}
                    inputMode="decimal"
                    value={linesSupported ? caps.drawdownStop : ''}
                    disabled={noLine || !linesSupported}
                    autoComplete="off"
                    onChange={(event) => {
                      setCaps((old) => ({ ...old, drawdownStop: event.target.value }))
                      setTypedCaps((old) => (old.includes('drawdownStop') ? old : [...old, 'drawdownStop']))
                      clear('drawdownStop')
                    }}
                  />
                </label>
                {fieldError('drawdownStop')}
                {linesSupported && (
                  <Checkbox
                    checked={noLine}
                    onChange={(next) => {
                      setNoLine(next)
                      clear('drawdownStop')
                    }}
                  >{t`不设`}</Checkbox>
                )}
              </div>
              <div className="kc-run-line-notes">
                {tested && <p className="kc-run-note-inline">{t`这份回测的最大回撤：${tested}`}</p>}
                {linesSupported && (
                  <AccountLineNotes
                    gate={gate}
                    instances={instances}
                    line={noLine ? '' : caps.drawdownStop}
                    suggested={suggestedFields.includes('drawdownStop')}
                    currency={(shownPreview?.ok && shownPreview.preview.currency) || null}
                    equity={(shownPreview?.ok && shownPreview.preview.equity) || null}
                  />
                )}
                {!linesSupported ? (
                  <p className="kc-run-note-inline is-warn">
                    {t`当前引擎版本不支持回撤线：这次启动没有回撤线，亏到多少都不会因此停。要用回撤线先升级引擎。`}
                  </p>
                ) : noLine ? (
                  <p className="kc-run-note-inline is-warn">{noLineText(accountStop)}</p>
                ) : (
                  <p className="kc-run-note-inline">{drawdownHelp()}</p>
                )}
              </div>
            </fieldset>
            <fieldset className="kc-run-fields">
              <legend>{t`出场设置（可不填）`}</legend>
              <ExitInputs
                draft={exits}
                errors={errors as ExitErrors}
                unsupported={exitsUnsupported}
                hidden={volumeOk ? [] : ['volumeTop']}
                volume={{ store, instruments: ownInstruments }}
                onChange={(field, value) => {
                  setExits((old) => ({ ...old, [field]: value }))
                  for (const key of ['maxConsecutiveLosses', 'lossPauseMinutes', field]) clear(key)
                }}
              />
              {exitsUnknown && exitsUnsupported.length === 0 && (
                <p className="kc-run-note-inline">{t`场上没有实例，没法事先确认引擎认不认这几项；挂上后会核对，没认就暂停它。`}</p>
              )}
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
        {backtest && <Backtest state={backtest} notIncluded={notBacktested} />}
      </form>
    </ConsoleDialog>
  )
}
