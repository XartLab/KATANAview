// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../connections/connection'
import {
  MAX_ALERT_NOTE,
  MIN_CHANGE_PCT,
  conditionKind,
  isPercent,
  type AlertCondition,
  type AlertRepeat,
  type PriceAlert,
} from '@katanaview/alerts'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { formatPrice } from '@katana-ui/react/quant'
import { useSelector } from '@tanstack/react-store'
import { useLingui } from '@lingui/react/macro'
import { useState, type KeyboardEvent } from 'react'
import { useDirectory, useLiveQuotes, useReplay } from '../connections/data-sources'
import { liveSourceFor } from '../connections/sources'
import { CONDITIONS, REPEATS, WINDOWS, averageReadinessText, formatChangePct } from '../panels/kit/alerts'
import { useAverageReadiness } from '../connections/average-readiness'
import { textOf, textOptions } from '../i18n/text'
import { formatDayMinute } from '../time/format'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { NumberInput } from '../ui/NumberInput'
import { Segmented } from '../ui/Segmented'
import { Select } from '../ui/Select'
import { TextInput } from '../ui/TextInput'
import { VenueLogo } from '../ui/VenueLogo'
import type { ConsoleController } from '../workspace/store'
import {
  EXPIRIES,
  changeFrom,
  chooseCondition,
  draftRule,
  effectiveDraft,
  expiryAt,
  initialDraft,
  priceStep,
  type AlertDraft,
  type AlertTarget,
} from './alert-form'
import { useDisplayZone } from '../time/use-display-zone'

// 建 / 改价格告警（#40）。照 OpenMarket（图上右键任意价位：高于 / 低于、一次或重复、可设到期）与 TradingView 的建告警窗：
// 品种、条件、价格、触发、到期、备注。条件照 TradingView 的价格与技术告警（#535）：选了通道类多一个上沿，
// 选了上涨下跌是幅度与窗口；日涨跌幅类（#2719）是相对交易所昨收的涨跌幅阈值，分时均价类不用填数。从图上右键、Alt+A、自选的行菜单、告警面板打开；改的时候带上告警的 id。
// 价格、条件没给定也没改过时跟着现价走（alert-form.ts）。改动走 controller.alertAction。

export function AlertDialog({
  target,
  controller,
  onClose,
}: {
  target: AlertTarget | null
  controller: ConsoleController
  onClose: () => void
}) {
  const { t, i18n } = useLingui()
  useDisplayZone()
  const connections = useSelector(controller.store, (state) => openSourceIds(state.prefs.connections))
  const alerts = useSelector(controller.store, (state) => state.prefs.alerts.alerts)
  // 关窗时内容留到动画播完（跟别的对话框一样）：记着最后一次打开的目标与那时的告警。
  const [shown, setShown] = useState<{ target: AlertTarget; editing: PriceAlert | null } | null>(null)
  const [draft, setDraft] = useState<AlertDraft | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  // 每次打开（换了目标）从这条告警现在的样子填表：跟上一次打开的目标比，在渲染时调整。
  const [openedFor, setOpenedFor] = useState<AlertTarget | null>(null)
  if (target && target !== openedFor) {
    setOpenedFor(target)
    const editing = target.id ? (alerts.find((alert) => alert.id === target.id) ?? null) : null
    setShown({ target, editing })
    setDraft(initialDraft(target, editing))
    setMessage(target.id && !editing ? t`这条提醒已经删了` : null)
  }

  const editingId = shown?.target.id ?? null
  const gone = editingId !== null && !alerts.some((alert) => alert.id === editingId)
  const symbol = shown?.editing?.symbol ?? shown?.target.symbol ?? null
  const directory = useDirectory(target ? connections : [])
  // 告警按实时行情判断：现价也只拿实时的；回放开着时品种目录里的行情是回放的，不拿它垫。
  const replay = useReplay()
  const live = useLiveQuotes(target && symbol ? [symbol] : [], connections, true)
  // 分时均价类：这个品种已经在判定时，当天的均价补没补齐（#2725 评审）。
  const readiness = averageReadinessText(useAverageReadiness(symbol))
  const connected = symbol !== null && liveSourceFor(symbol, connections) !== null
  const last =
    symbol && connected
      ? (live.get(symbol)?.last ?? (replay ? null : directory?.quotes.get(symbol)?.last) ?? null)
      : null
  // 交易所口径的昨收（Quote24h.prevClose，数据源给才有）：日涨跌幅类拿它算现在的涨跌幅。
  const prevClose =
    symbol && connected
      ? (live.get(symbol)?.prevClose ?? (replay ? null : directory?.quotes.get(symbol)?.prevClose) ?? null)
      : null
  const changeNow = changeFrom(last, prevClose)
  const instrument = symbol ? (directory?.byRef.get(symbol) ?? null) : null
  const precision = instrument?.precision ?? null

  if (!shown || !draft || !symbol) return null
  const editing = editingId !== null
  const ref = parseSymbolRef(symbol)
  const { price, condition } = effectiveDraft(draft, last, precision)
  const kind = conditionKind(condition)
  const step = priceStep(instrument?.tickSize ?? null, price || (last ?? 0))
  const keep = shown.editing?.expiresAt
  const expiryOptions = EXPIRIES.map(([value, label]) => [value, i18n._(label)] as const)
  const expiries =
    keep != null ? [['keep', t`不变（${formatDayMinute(keep)} 到期）`] as const, ...expiryOptions] : expiryOptions
  const save = () => {
    if (gone) return
    // save 是提交时的事件处理，在那一刻取时间。
    const expiresAt = expiryAt(draft.expiry, Date.now())
    const fields = {
      ...draftRule(draft, last, precision),
      repeat: draft.repeat,
      note: draft.note,
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    }
    const result =
      editingId !== null
        ? controller.alertAction({ type: 'edit', id: editingId, patch: fields })
        : controller.alertAction({ type: 'create', symbol, ...fields })
    if (result.ok) onClose()
    else setMessage(result.message)
  }
  // 输入法上屏的那一下回车不算提交。
  const onNoteKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) save()
  }
  // 价格填 0（或更小）只有红框读屏读不到：红框之外给一句话，输入框同时带 aria-invalid（NumberInput 的 invalid）。
  const priceProblem = kind !== 'level' || price > 0 ? null : t`价格要大于 0`
  const side = last === null ? null : price > last ? t`在现价上面` : price < last ? t`在现价下面` : t`等于现价`
  const event =
    condition === 'cross' ||
    condition === 'above' ||
    condition === 'below' ||
    condition === 'enter' ||
    condition === 'exit' ||
    condition === 'chgAbove' ||
    condition === 'chgBelow' ||
    kind === 'average'
  const repeatHint =
    draft.repeat === 'once'
      ? t({ message: '触发一次就停', context: 'tooltip' })
      : draft.repeat === 'minute'
        ? event
          ? t({ message: '每次都触发，最多每分钟一次', context: 'tooltip' })
          : t({ message: '成立期间每分钟一次', context: 'tooltip' })
        : event
          ? t({ message: '每次都触发', context: 'tooltip' })
          : t({ message: '每次由不成立变成立时触发', context: 'tooltip' })

  return (
    <ConsoleDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={editing ? t`编辑提醒` : t`新建提醒`}
      width={460}
      description={t({
        message: '价格提醒：价格穿过某价、进出通道或在一段时间里涨跌够了时提醒；只在页面开着时判断。',
        context: 'tooltip',
      })}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={gone} onClick={save}>
            {editing ? t`保存` : t`创建提醒`}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body kc-alert-form">
        <div className="kc-alert-row">
          <span className="kc-alert-label">{t`品种`}</span>
          <span className="kc-alert-symbol">
            {ref.venue && <VenueLogo venue={ref.venue} size={16} />}
            <b>{ref.code}</b>
            <small>
              {last === null
                ? connected
                  ? t({ message: '现价还没到' })
                  : t({ message: '数据源没连，连上之后才判断' })
                : t({ message: `现价 ${format(last, precision)}` })}
            </small>
          </span>
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`条件`}
            {!draft.conditionSet && <small>{t({ message: '按价格在现价哪一边自动选', context: 'tooltip' })}</small>}
          </span>
          <Select
            label={t`条件`}
            value={condition}
            options={textOptions(CONDITIONS)}
            width={200}
            onValue={(value) => setDraft(chooseCondition(draft, value as AlertCondition, price, precision, changeNow))}
          />
        </div>
        {kind === 'level' && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`价格`}
              {side && <small>{side}</small>}
            </span>
            <NumberInput
              label={t`价格`}
              value={price}
              min={0}
              step={step}
              width={120}
              invalid={!(price > 0)}
              onValue={(next) => setDraft({ ...draft, price: next, priceSet: true })}
            />
          </div>
        )}
        {kind === 'channel' && (
          <>
            <div className="kc-alert-row">
              <span className="kc-alert-label">{t`上沿`}</span>
              <NumberInput
                label={t`上沿`}
                value={draft.upper ?? 0}
                min={0}
                step={step}
                width={120}
                invalid={!(draft.upper !== null && draft.upper > draft.price)}
                onValue={(next) => setDraft({ ...draft, upper: next })}
              />
            </div>
            <div className="kc-alert-row">
              <span className="kc-alert-label">
                {t`下沿`}
                <small>
                  {draft.upper !== null && draft.upper <= draft.price ? t({ message: '上沿要高过下沿' }) : ''}
                </small>
              </span>
              <NumberInput
                label={t`下沿`}
                value={draft.price}
                min={0}
                step={step}
                width={120}
                invalid={!(draft.price > 0)}
                onValue={(next) => setDraft({ ...draft, price: next, priceSet: true })}
              />
            </div>
          </>
        )}
        {kind === 'move' && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`幅度`}
              <small>
                {condition === 'up' || condition === 'upPct'
                  ? t({ message: '窗口内比最低涨了这么多', context: 'tooltip' })
                  : t({ message: '窗口内比最高跌了这么多', context: 'tooltip' })}
              </small>
            </span>
            <span className="kc-alert-move">
              <NumberInput
                label={isPercent(condition) ? t`幅度（%）` : t`幅度`}
                value={draft.amount ?? 0}
                min={0}
                step={isPercent(condition) ? 0.1 : step}
                width={96}
                invalid={!((draft.amount ?? 0) > 0) || (isPercent(condition) && (draft.amount ?? 0) >= 100)}
                onValue={(next) => setDraft({ ...draft, amount: next })}
              />
              <span className="k-help">{isPercent(condition) ? '%' : ''}</span>
              <Select
                label={t`窗口`}
                value={String(draft.window)}
                options={WINDOWS.map(([ms, name]) => [String(ms), textOf(name)] as const)}
                width={104}
                onValue={(value) => setDraft({ ...draft, window: Number(value) })}
              />
            </span>
          </div>
        )}
        {kind === 'change' && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`涨跌幅`}
              <small>
                {changeNow === null
                  ? t({ message: '相对交易所昨收；数据源没给昨收时判断不了', context: 'tooltip' })
                  : t({ message: `相对交易所昨收，现在 ${formatChangePct(Number(changeNow.toFixed(2)))}` })}
              </small>
            </span>
            <span className="kc-alert-move">
              <NumberInput
                label={t`涨跌幅（%）`}
                value={draft.change ?? 0}
                min={MIN_CHANGE_PCT + 0.01}
                step={0.1}
                width={96}
                invalid={!((draft.change ?? 0) > MIN_CHANGE_PCT)}
                onValue={(next) => setDraft({ ...draft, change: next })}
              />
              <span className="k-help">%</span>
            </span>
          </div>
        )}
        {kind === 'average' && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`均价`}
              <small>
                {t({
                  message: '当日逐笔成交额 ÷ 成交量，按走完的每分钟判；补不齐当天的逐笔时不判断',
                  context: 'tooltip',
                })}
              </small>
              {readiness && <small className="is-bad">{readiness}</small>}
            </span>
          </div>
        )}
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`触发`}
            <small>{repeatHint}</small>
          </span>
          <Segmented
            size="sm"
            label={t`触发`}
            value={draft.repeat}
            options={textOptions(REPEATS)}
            onValue={(value) => setDraft({ ...draft, repeat: value as AlertRepeat })}
          />
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">{t`到期`}</span>
          <Select
            label={t`到期`}
            value={draft.expiry}
            options={expiries}
            width={200}
            onValue={(expiry) => setDraft({ ...draft, expiry })}
          />
        </div>
        <label className="kc-alert-row">
          <span className="kc-alert-label">{t`备注`}</span>
          <TextInput
            aria-label={t`备注`}
            placeholder={t`触发时写在提示里`}
            value={draft.note}
            maxLength={MAX_ALERT_NOTE}
            onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            onKeyDown={onNoteKey}
          />
        </label>
        <p className={`kc-alert-message${message || gone || priceProblem ? ' is-bad' : ''}`} role="status">
          {gone ? t`这条提醒已经删了` : (message ?? priceProblem ?? '')}
        </p>
      </div>
    </ConsoleDialog>
  )
}

const format = (value: number, precision: number | null) => formatPrice(value, { precision })
