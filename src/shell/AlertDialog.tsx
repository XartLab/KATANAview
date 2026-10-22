// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market'
import { useSelector } from '@tanstack/react-store'
import { useState, type KeyboardEvent } from 'react'
import { useDirectory, useLiveQuotes, useReplay } from '../connections/data-sources'
import { liveSourceFor } from '../connections/sources'
import {
  CONDITIONS,
  MAX_ALERT_NOTE,
  REPEATS,
  type AlertCondition,
  type AlertRepeat,
  type PriceAlert,
} from '../panels/kit/alerts'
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
  effectiveDraft,
  expiryAt,
  initialDraft,
  priceStep,
  type AlertDraft,
  type AlertTarget,
} from './alert-form'
import { useDisplayZone } from '../time/use-display-zone'

// 建 / 改价格告警（#40）。照 OpenMarket（图上右键任意价位：高于 / 低于、一次或重复、可设到期）与 TradingView 的建告警窗：
// 品种、条件、价格、触发、到期、备注。从图上右键、Alt+A、自选的行菜单、告警面板打开；改的时候带上告警的 id。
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
  useDisplayZone()
  const connections = useSelector(controller.store, (state) => state.prefs.connections)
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
    setMessage(target.id && !editing ? '这条告警已经删了' : null)
  }

  const editingId = shown?.target.id ?? null
  const gone = editingId !== null && !alerts.some((alert) => alert.id === editingId)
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
  const precision = instrument?.precision ?? null

  if (!shown || !draft || !symbol) return null
  const editing = editingId !== null
  const ref = parseSymbolRef(symbol)
  const { price, condition } = effectiveDraft(draft, last, precision)
  const keep = shown.editing?.expiresAt
  const expiries = keep != null ? [['keep', `不变（${formatDayMinute(keep)} 到期）`] as const, ...EXPIRIES] : EXPIRIES
  const save = () => {
    if (gone) return
    // save 是提交时的事件处理，在那一刻取时间；规则把它当成渲染里的调用了。
    // oxlint-disable-next-line react/purity
    const expiresAt = expiryAt(draft.expiry, Date.now())
    const fields = {
      condition,
      price,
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
  const priceProblem = price > 0 ? null : '价格要大于 0'
  const side = last === null ? null : price > last ? '在现价上面' : price < last ? '在现价下面' : '等于现价'

  return (
    <ConsoleDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={editing ? '编辑告警' : '新建告警'}
      width={460}
      description="价格告警：价格上穿或下穿这个价时提醒；只在页面开着时判断。"
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" disabled={gone} onClick={save}>
            {editing ? '保存' : '创建告警'}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body kc-alert-form">
        <div className="kc-alert-row">
          <span className="kc-alert-label">品种</span>
          <span className="kc-alert-symbol">
            {ref.venue && <VenueLogo venue={ref.venue} size={16} />}
            <b>{ref.code}</b>
            <small>
              {last === null
                ? connected
                  ? '现价还没到'
                  : '数据源没连，连上之后才判断'
                : `现价 ${format(last, precision)}`}
            </small>
          </span>
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">条件{!draft.conditionSet && <small>按价格在现价哪一边自动选</small>}</span>
          <Segmented
            size="sm"
            label="条件"
            value={condition}
            options={CONDITIONS}
            onValue={(value) => setDraft({ ...draft, condition: value as AlertCondition, conditionSet: true })}
          />
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">价格{side && <small>{side}</small>}</span>
          <NumberInput
            label="价格"
            value={price}
            min={0}
            step={priceStep(instrument?.tickSize ?? null, price)}
            width={120}
            invalid={!(price > 0)}
            onValue={(next) => setDraft({ ...draft, price: next, priceSet: true })}
          />
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            触发<small>{draft.repeat === 'once' ? '触发一次就停' : '每穿过一次触发一次'}</small>
          </span>
          <Segmented
            size="sm"
            label="触发"
            value={draft.repeat}
            options={REPEATS}
            onValue={(value) => setDraft({ ...draft, repeat: value as AlertRepeat })}
          />
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">到期</span>
          <Select
            label="到期"
            value={draft.expiry}
            options={expiries}
            width={200}
            onValue={(expiry) => setDraft({ ...draft, expiry })}
          />
        </div>
        <label className="kc-alert-row">
          <span className="kc-alert-label">备注</span>
          <TextInput
            aria-label="备注"
            placeholder="触发时写在提示里"
            value={draft.note}
            maxLength={MAX_ALERT_NOTE}
            onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            onKeyDown={onNoteKey}
          />
        </label>
        <p className={`kc-alert-message${message || gone || priceProblem ? ' is-bad' : ''}`} role="status">
          {gone ? '这条告警已经删了' : (message ?? priceProblem ?? '')}
        </p>
      </div>
    </ConsoleDialog>
  )
}

const format = (value: number, precision: number | null) =>
  value.toLocaleString(
    'en-US',
    precision === null
      ? { maximumFractionDigits: 10 }
      : { minimumFractionDigits: precision, maximumFractionDigits: precision },
  )
