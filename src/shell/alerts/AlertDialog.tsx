// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import {
  MAX_ALERT_NOTE,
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
import { alertsOffline } from '../../connections/service/alerts-mirror'
import { useAlertMirror } from '../../connections/service/use-alert-mirror'
import { useDirectory, useLiveQuotes, useReplay } from '../../connections/sources/data-sources'
import { liveSourceFor } from '../../connections/sources/sources'
import { PRICE_CONDITIONS, REPEATS, WINDOWS, alertPrecision } from '../../panels/kit/alerts/alerts'
import { textOf, textOptions } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { alertMirror } from '../../connections/service/alerts-mirror'
import { announceConnected } from '../connections/connected-notice'
import { previewSounds } from '../../panels/kit/alerts/alert-sound'
import { alertChoice, eventSound } from '../../panels/kit/alerts/sound-events'
import { soundOptions } from '../settings/sound-options'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import { VenueLogo } from '../../ui/VenueLogo'
import type { WatchOffer } from '../../panels/kit/alerts/watch-offer'
import type { ConsoleController } from '../../workspace/store'
import {
  chooseCondition,
  draftRule,
  effectiveDraft,
  expiryOf,
  initialDraft,
  priceStep,
  setExpiryOpen,
  type AlertDraft,
  type AlertTarget,
} from './alert-form'
import { initialWatch, offerOf, watchFields, type WatchForm } from './watch-form'
import { WatchFields } from './WatchFields'
import { displayZone } from '../../time/current'
import { useDisplayZone } from '../../time/use-display-zone'

// 建 / 改价格告警（#40）。字段与顺序照 TradingView 的创建提醒窗（决策记录见 decisions.md 的 #732）：品种、条件、触发、到期、消息；
// 触发只有「仅一次 / 每次」（「每分钟」只在 @katanaview/alerts 里保留），到期是一个日期或「不过期」，不为单条提醒选通知渠道（开着的渠道都收到）。
// 条件照 TradingView 的价格与技术告警（#535）：选了通道类多一个上沿，选了上涨下跌是幅度与窗口。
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
  const priceSound = useSelector(controller.store, (state) => state.prefs.soundEvents.priceAlert)
  const connections = useSelector(controller.store, (state) => openSourceIds(state.prefs.connections))
  const mirror = useAlertMirror()
  const alerts = mirror.book.alerts
  const online = mirror.link === 'online'
  const zone = displayZone()
  // 关窗时内容留到动画播完（跟别的对话框一样）：记着最后一次打开的目标与那时的告警。
  const [shown, setShown] = useState<{ target: AlertTarget; editing: PriceAlert | null } | null>(null)
  const [draft, setDraft] = useState<AlertDraft | null>(null)
  /** 看图上指标、画线的那几格；只看价格的提醒是 null。 */
  const [watch, setWatch] = useState<{ offer: WatchOffer; form: WatchForm } | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // 每次打开（换了目标）从这条告警现在的样子填表：跟上一次打开的目标比，在渲染时调整。
  const [openedFor, setOpenedFor] = useState<AlertTarget | null>(null)
  if (target && target !== openedFor) {
    setOpenedFor(target)
    const editing = target.id ? (alerts.find((alert) => alert.id === target.id) ?? null) : null
    setShown({ target, editing })
    setDraft(initialDraft(target, editing, zone))
    const offer = target.watch ?? (editing ? offerOf(editing) : null)
    setWatch(offer && { offer, form: initialWatch(offer, editing) })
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
  const last =
    symbol && connected
      ? (live.get(symbol)?.last ?? (replay ? null : directory?.quotes.get(symbol)?.last) ?? null)
      : null
  const instrument = symbol ? (directory?.byRef.get(symbol) ?? null) : null
  const precision = alertPrecision(instrument)

  if (!shown || !draft || !symbol) return null
  const editing = editingId !== null
  const ref = parseSymbolRef(symbol)
  const { price, condition } = effectiveDraft(draft, last, precision, instrument?.tickSize ?? null)
  const kind = conditionKind(condition)
  const step = priceStep(instrument?.tickSize ?? null, price || (last ?? 0))
  const save = async () => {
    if (gone || !online || saving) return
    const expiresAt = expiryOf(draft, editing, zone)
    if (expiresAt === 'invalid') return setMessage(t`到期的日期不对`)
    const fields = {
      ...(watch
        ? watchFields(watch.offer, watch.form)
        : draftRule(draft, last, precision, instrument?.tickSize ?? null)),
      repeat: draft.repeat,
      note: draft.note,
      // 跟随设置不写进新建的提醒；编辑时给空串，清掉原来选的。
      ...(draft.sound !== 'follow' ? { sound: draft.sound } : editing ? { sound: '' } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    }
    setSaving(true)
    const result = await (editingId !== null
      ? controller.alertAction({ type: 'edit', id: editingId, patch: fields })
      : controller.alertAction({ type: 'create', symbol, ...fields }))
    setSaving(false)
    if (!result.ok) return setMessage(result.message)
    // 旧版本机服务不认提醒上的声音字段，存下来的没有它：照实说一句。
    const id = editingId ?? result.id
    const saved = alertMirror.get().book.alerts.find((alert) => alert.id === id)
    if (draft.sound !== 'follow' && saved && saved.sound !== draft.sound)
      announceConnected(t`本机服务版本旧，这条提醒选的声音没存下来，触发时按设置里的响`, 'warning')
    onClose()
  }
  // 输入法上屏的那一下回车不算提交。
  const onNoteKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) void save()
  }
  // 价格填 0（或更小）只有红框读屏读不到：红框之外给一句话，输入框同时带 aria-invalid（NumberInput 的 invalid）。
  const priceProblem = watch || price > 0 ? null : t`价格要大于 0`
  const side = last === null ? null : price > last ? t`在现价上面` : price < last ? t`在现价下面` : t`等于现价`
  const event =
    watch !== null ||
    condition === 'cross' ||
    condition === 'above' ||
    condition === 'below' ||
    condition === 'enter' ||
    condition === 'exit'
  const repeatHint =
    draft.repeat === 'once'
      ? t({ message: '触发一次就停', context: 'tooltip' })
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
        message:
          '价格提醒：价格穿过某价、进出通道、涨跌够了，或图上的指标、画线、策略信号到了条件时提醒；由本机服务判断，页面关着也触发。',
        context: 'tooltip',
      })}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={gone || !online || saving} onClick={() => void save()}>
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
        {watch ? (
          <WatchFields offer={watch.offer} form={watch.form} onForm={(form) => setWatch({ ...watch, form })} />
        ) : (
          <>
            <div className="kc-alert-row">
              <span className="kc-alert-label">
                {t`条件`}
                {!draft.conditionSet && <small>{t({ message: '按价格在现价哪一边自动选', context: 'tooltip' })}</small>}
              </span>
              <Select
                label={t`条件`}
                value={condition}
                options={textOptions(PRICE_CONDITIONS)}
                width={200}
                onValue={(value) => setDraft(chooseCondition(draft, value as AlertCondition, price, precision))}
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
          </>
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
        <div className="kc-alert-row">
          <span className="kc-alert-label">{t`声音`}</span>
          <Select
            label={t`声音`}
            value={draft.sound}
            width={160}
            options={[['follow', t`跟随设置`], ...soundOptions(priceSound.file)]}
            onValue={(value) => {
              setDraft({ ...draft, sound: value })
              // 选了就放一遍（开关关着也放：这是在挑声音）。
              const set = controller.store.state.prefs.sound.set
              void previewSounds([eventSound('priceAlert', alertChoice(priceSound, value), set)])
            }}
          />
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
          className={`kc-alert-message${message || gone || priceProblem || mirror.link === 'offline' ? ' is-bad' : ''}`}
          role="status"
        >
          {gone
            ? t`这条提醒已经删了`
            : !online && mirror.link === 'offline'
              ? alertsOffline()
              : (message ?? priceProblem ?? '')}
        </p>
      </div>
    </ConsoleDialog>
  )
}

const format = (value: number, precision: number | null) => formatPrice(value, { precision })
