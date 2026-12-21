// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import {
  MAX_ALERT_NOTE,
  MIN_CHANGE,
  changePercent,
  conditionKind,
  isEvent,
  isPercent,
  type AlertCondition,
  type AlertRepeat,
  type PriceAlert,
} from '@katanaview/alerts'
import { parseSymbolRef } from '@katanaview/market/catalog'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { limitPrices, rulesFor } from '@katanaview/market/rules'
import { formatPrice } from '@katana-ui/react/quant'
import { useSelector } from '@tanstack/react-store'
import { useLingui } from '@lingui/react/macro'
import { useState, type KeyboardEvent } from 'react'
import { alertsOffline } from '../../connections/service/alerts-mirror'
import { useAlertMirror } from '../../connections/service/use-alert-mirror'
import { useDirectory, useLiveQuotes, useReplay } from '../../connections/sources/data-sources'
import { liveSourceFor } from '../../connections/sources/sources'
import { CONDITIONS, REPEATS, WINDOWS, alertPrecision, formatChange } from '../../panels/kit/alerts/alerts'
import { textOf, textOptions } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import { VenueLogo } from '../../ui/VenueLogo'
import type { ConsoleController } from '../../workspace/store'
import {
  chooseCondition,
  draftRule,
  changeStatus,
  changeTarget,
  effectiveDraft,
  expiryOf,
  initialDraft,
  priceStep,
  setExpiryOpen,
  type AlertDraft,
  type AlertTarget,
} from './alert-form'
import { displayZone } from '../../time/current'
import { useDisplayZone } from '../../time/use-display-zone'
import { useDayAverage } from './use-day-average'

// 建 / 改价格告警（#40）。字段与顺序照 TradingView 的创建提醒窗（决策记录见 decisions.md 的 #732）：品种、条件、触发、到期、消息；
// 触发只有「仅一次 / 每次」（「每分钟」只在 @katanaview/alerts 里保留），到期是一个日期或「不过期」，不为单条提醒选通知渠道（开着的渠道都收到）。
// 条件照 TradingView 的价格与技术告警（#535）：选了通道类多一个上沿，选了上涨下跌是幅度与窗口。
// 日涨跌幅类填相对昨收的百分数，当场写现在的涨跌幅、离阈值多远、阈值对应的价；分时均价类不用填，写现在的均价与现价在哪一边。
// 从图上右键、Alt+A、自选的行菜单、告警面板、运行中心的「新建提醒…」打开；改的时候带上告警的 id。
// 价格、条件没给定也没改过时跟着现价走（alert-form.ts）。告警在本机服务里存与判断：这里读它的镜像，改动走 controller.alertAction，
// 连不上服务时写明原因、不能存。

export function AlertDialog({
  target,
  controller,
  onClose,
}: {
  target: AlertTarget | null
  controller: ConsoleController
  onClose: () => void
}) {
  const { t } = useLingui()
  useDisplayZone()
  const connections = useSelector(controller.store, (state) => openSourceIds(state.prefs.connections))
  const mirror = useAlertMirror()
  const alerts = mirror.book.alerts
  const online = mirror.link === 'online'
  const zone = displayZone()
  // 关窗时内容留到动画播完（跟别的对话框一样）：记着最后一次打开的目标与那时的告警。
  const [shown, setShown] = useState<{ target: AlertTarget; editing: PriceAlert | null } | null>(null)
  const [draft, setDraft] = useState<AlertDraft | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // 每次打开（换了目标）从这条告警现在的样子填表：跟上一次打开的目标比，在渲染时调整。
  const [openedFor, setOpenedFor] = useState<AlertTarget | null>(null)
  if (target && target !== openedFor) {
    setOpenedFor(target)
    const editing = target.id ? (alerts.find((alert) => alert.id === target.id) ?? null) : null
    setShown({ target, editing })
    setDraft(initialDraft(target, editing, zone))
    setMessage(target.id && !editing && online ? t`这条提醒已经删了` : null)
  }

  const editingId = shown?.target.id ?? null
  const gone = editingId !== null && online && !alerts.some((alert) => alert.id === editingId)
  const symbol = shown?.editing?.symbol ?? shown?.target.symbol ?? null
  const directory = useDirectory(target ? connections : [])
  // 告警按实时行情判断：现价也只拿实时的；回放开着时品种目录里的行情是回放的，不拿它垫。
  const replay = useReplay()
  const live = useLiveQuotes(target && symbol ? [symbol] : [], connections, true)
  const connected = symbol !== null && liveSourceFor(symbol, connections) !== null
  const quote =
    symbol && connected ? (live.get(symbol) ?? (replay ? null : directory?.quotes.get(symbol)) ?? null) : null
  const last = quote?.last ?? null
  const prevClose = quote?.prevClose ?? null
  const average = useDayAverage(draft && conditionKind(draft.condition) === 'average' ? symbol : null, connections)
  const instrument = symbol ? (directory?.byRef.get(symbol) ?? null) : null
  const precision = alertPrecision(instrument)

  if (!shown || !draft || !symbol) return null
  const editing = editingId !== null
  const ref = parseSymbolRef(symbol)
  const { price, condition } = effectiveDraft(draft, last, precision)
  const kind = conditionKind(condition)
  const change = last !== null && prevClose !== null ? changePercent(last, prevClose) : null
  // 行情到了却没有昨收（加密货币多半没有）：涨跌幅没法判断，不让存。
  const noPrevClose = kind === 'change' && last !== null && prevClose === null
  const step = priceStep(instrument?.tickSize ?? null, price || (last ?? 0))
  const save = async () => {
    if (gone || !online || saving || noPrevClose) return
    const expiresAt = expiryOf(draft, editing, zone)
    if (expiresAt === 'invalid') return setMessage(t`到期的日期不对`)
    const fields = {
      ...draftRule(draft, last, precision),
      repeat: draft.repeat,
      note: draft.note,
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    }
    setSaving(true)
    const result = await (editingId !== null
      ? controller.alertAction({ type: 'edit', id: editingId, patch: fields })
      : controller.alertAction({ type: 'create', symbol, ...fields }))
    setSaving(false)
    if (result.ok) onClose()
    else setMessage(result.message)
  }
  // 输入法上屏的那一下回车不算提交。
  const onNoteKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) void save()
  }
  // 价格填 0（或更小）只有红框读屏读不到：红框之外给一句话，输入框同时带 aria-invalid（NumberInput 的 invalid）。
  const priceProblem = kind === 'level' && !(price > 0) ? t`价格要大于 0` : null
  const side = last === null ? null : price > last ? t`在现价上面` : price < last ? t`在现价下面` : t`等于现价`
  const repeatHint =
    draft.repeat === 'once'
      ? t({ message: '触发一次就停', context: 'tooltip' })
      : isEvent(condition)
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
        message: '价格穿过某价、涨跌到某个幅度、穿过分时均价或进出通道时提醒；由本机服务判断，页面关着也触发。',
        context: 'tooltip',
      })}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={gone || !online || saving || noPrevClose} onClick={() => void save()}>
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
            onValue={(value) =>
              setDraft(chooseCondition(draft, value as AlertCondition, price, precision, prevClose, last))
            }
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
        {kind === 'change' && (
          <>
            <div className="kc-alert-row">
              <span className="kc-alert-label">
                {t`涨跌幅`}
                <small>
                  {change === null ? t({ message: '相对昨收', context: 'tooltip' }) : <ChangeNow now={change} />}
                </small>
              </span>
              <NumberInput
                label={t`涨跌幅`}
                unit="%"
                value={draft.change}
                min={MIN_CHANGE + 0.01}
                step={0.1}
                width={120}
                onValue={(next) => setDraft({ ...draft, change: next, changeSet: true })}
              />
            </div>
            {change !== null && prevClose !== null && (
              <ChangeDistance
                condition={condition}
                threshold={draft.change}
                now={change}
                target={changeTarget(draft.change, prevClose, limitsOf(quote, instrument), instrument?.tickSize ?? 0)}
                price={(value) => format(value, precision)}
              />
            )}
          </>
        )}
        {kind === 'average' && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`分时均价`}
              <small>{t({ message: '每走完一分钟判一次', context: 'tooltip' })}</small>
            </span>
            <span className="kc-alert-reading">
              <b>{average === null ? '—' : format(average, precision)}</b>
              {average !== null && last !== null && (
                <small>
                  {t`现价`} <Signed value={changePercent(last, average)} />
                </small>
              )}
            </span>
          </div>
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
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`触发`}
            <small>{repeatHint}</small>
          </span>
          <Segmented
            size="sm"
            label={t`触发`}
            value={draft.repeat}
            options={textOptions(REPEATS.filter(([id]) => id !== 'minute'))}
            onValue={(value) => setDraft({ ...draft, repeat: value as AlertRepeat })}
          />
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">{t`到期`}</span>
          <span className="kc-alert-expiry">
            <label className="kc-alert-open">
              <Toggle
                label={t`不过期`}
                checked={draft.expiryOpen}
                onChange={(open) => setDraft(setExpiryOpen(draft, open, Date.now(), zone))}
              />
              <span>{t`不过期`}</span>
            </label>
            {!draft.expiryOpen && (
              <DateTimeInput
                label={t`到期`}
                date={draft.expiryDate}
                onDate={(expiryDate) => setDraft({ ...draft, expiryDate, expiryTouched: true })}
                time={draft.expiryTime}
                onTime={(expiryTime) => setDraft({ ...draft, expiryTime, expiryTouched: true })}
              />
            )}
          </span>
        </div>
        <label className="kc-alert-row">
          <span className="kc-alert-label">{t`消息`}</span>
          <TextInput
            aria-label={t`消息`}
            placeholder={t`触发时写在提示里`}
            value={draft.note}
            maxLength={MAX_ALERT_NOTE}
            onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            onKeyDown={onNoteKey}
          />
        </label>
        <p
          className={`kc-alert-message${message || gone || priceProblem || noPrevClose || mirror.link === 'offline' ? ' is-bad' : ''}`}
          role="status"
        >
          {gone
            ? t`这条提醒已经删了`
            : !online && mirror.link === 'offline'
              ? alertsOffline()
              : (message ?? priceProblem ?? (noPrevClose ? t`这个品种的行情没有昨收，算不了日涨跌幅` : ''))}
        </p>
      </div>
    </ConsoleDialog>
  )
}

/** 今天的涨跌停价：交易所给了用它的，没给按规则表算；不设涨跌幅的是 null。 */
function limitsOf(quote: Quote24h | null, instrument: Instrument | null) {
  if (quote?.limitUp !== undefined || !quote?.prevClose || !instrument) return quote ?? {}
  const rules = rulesFor(instrument, Date.now())
  const prices = rules && limitPrices(rules, quote.prevClose, instrument.tickSize)
  return { limitUp: prices?.up, limitDown: prices?.down }
}

/** 带正负号的百分数，按涨跌色。 */
function Signed({ value }: { value: number }) {
  const rounded = Number(value.toFixed(2))
  return <span className={rounded > 0 ? 'is-up' : rounded < 0 ? 'is-down' : undefined}>{formatChange(rounded, 2)}</span>
}

function ChangeNow({ now }: { now: number }) {
  const { t } = useLingui()
  return (
    <>
      {t`现在`} <Signed value={now} />
    </>
  )
}

/** 阈值离现在多远、对应哪个价。 */
function ChangeDistance({
  condition,
  threshold,
  now,
  target,
  price,
}: {
  condition: AlertCondition
  threshold: number
  now: number
  target: ReturnType<typeof changeTarget>
  price: (value: number) => string
}) {
  const { t } = useLingui()
  const status = changeStatus(condition, threshold, now)
  const at = price(target.price)
  const far =
    status.state === 'gap'
      ? t`还差 ${status.gap.toFixed(2)}%`
      : status.state === 'met'
        ? t`现在就满足，创建后马上触发`
        : condition === 'chgAbove'
          ? t`已经在上方，回落后再上穿才触发`
          : t`已经在下方，回升后再下穿才触发`
  const beyond =
    target.beyond === 'up' ? t`超过涨停价，今天到不了` : target.beyond === 'down' ? t`低于跌停价，今天到不了` : null
  return (
    <div className="kc-alert-row">
      <span className="kc-alert-label">{t`对应价格`}</span>
      <span className="kc-alert-reading">
        <b>{at}</b>
        <small className={beyond ? 'is-bad' : undefined}>{beyond ?? far}</small>
      </span>
    </div>
  )
}

const format = (value: number, precision: number | null) => formatPrice(value, { precision })
