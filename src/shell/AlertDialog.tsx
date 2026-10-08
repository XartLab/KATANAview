import { parseSymbolRef } from '@katanaview/market'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { useDirectory, useLiveQuotes } from '../connections/data-sources'
import { sourceFor } from '../connections/sources'
import { CONDITIONS, MAX_ALERT_NOTE, REPEATS, type AlertCondition, type AlertRepeat } from '../panels/kit/alerts'
import { formatDayMinute } from '../panels/kit/time-format'
import type { ShellDialog } from '../panels/kit/types'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { NumberInput } from '../ui/NumberInput'
import { Segmented } from '../ui/Segmented'
import { Select } from '../ui/Select'
import { TextInput } from '../ui/TextInput'
import { VenueLogo } from '../ui/VenueLogo'
import type { ConsoleController } from '../workspace/store'

// 建 / 改价格告警（#40）。照 OpenMarket（图上右键任意价位：高于 / 低于、一次或重复、可设到期）与 TradingView 的建告警窗：
// 品种、条件、价格、触发、到期、备注。从图上右键、Alt+A、自选的行菜单、告警面板打开；改的时候带上告警的 id。
// 没指定条件时按价格在现价哪一边自动选（价格在现价上面是上穿，下面是下穿）。改动走 controller.alertAction。

type AlertTarget = Extract<ShellDialog, { type: 'alert' }>

const HOUR = 3_600_000
const EXPIRIES = [['never', '不过期'], ['1h', '1 小时'], ['1d', '1 天'], ['1w', '1 周'], ['30d', '30 天']] as const
const EXPIRY_MS: Record<string, number> = { '1h': HOUR, '1d': 24 * HOUR, '1w': 7 * 24 * HOUR, '30d': 30 * 24 * HOUR }

type Draft = { condition: AlertCondition; price: number; repeat: AlertRepeat; expiry: string; note: string }

export function AlertDialog({ target, controller, onClose }: { target: AlertTarget | null; controller: ConsoleController; onClose: () => void }) {
  const connections = useSelector(controller.store, (state) => state.prefs.connections)
  const alerts = useSelector(controller.store, (state) => state.prefs.alerts.alerts)
  const editing = target?.id ? alerts.find((alert) => alert.id === target.id) ?? null : null
  const symbol = editing?.symbol ?? target?.symbol ?? null
  const directory = useDirectory(target ? connections : [])
  const live = useLiveQuotes(target && symbol ? [symbol] : [], connections)
  const connected = symbol !== null && sourceFor(symbol, connections) !== null
  const last = symbol && connected ? live.get(symbol)?.last ?? directory?.quotes.get(symbol)?.last ?? null : null
  const precision = symbol ? directory?.byRef.get(symbol)?.precision ?? null : null
  const [draft, setDraft] = useState<Draft | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  // 打开时按来源填好：改的时候是告警原来的值；新建时是给的价格（没给就是现价），条件按价格在现价哪一边。
  useEffect(() => {
    setMessage(null)
    if (!target) { setDraft(null); return }
    if (editing) {
      setDraft({ condition: editing.condition, price: editing.price, repeat: editing.repeat, expiry: editing.expiresAt === null ? 'never' : 'keep', note: editing.note })
      return
    }
    const price = target.price ?? last ?? 0
    setDraft({ condition: target.condition ?? (last !== null && price < last ? 'below' : 'above'), price: round(price, precision), repeat: 'once', expiry: 'never', note: '' })
  }, [target])
  // 现价晚到（目录还没拉回来）而又没给价格时，补上现价。
  useEffect(() => {
    if (target && !editing && target.price === undefined && last !== null && draft?.price === 0) setDraft({ ...draft, price: round(last, precision) })
  }, [last])

  if (!target || !draft || !symbol) return null
  const ref = parseSymbolRef(symbol)
  const expiries = editing?.expiresAt != null ? [['keep', `不变（${formatDayMinute(editing.expiresAt)} 到期）`] as const, ...EXPIRIES] : EXPIRIES
  const save = () => {
    const expiresAt = draft.expiry === 'never' ? null : draft.expiry === 'keep' ? undefined : Date.now() + EXPIRY_MS[draft.expiry]
    const fields = { condition: draft.condition, price: draft.price, repeat: draft.repeat, note: draft.note, ...(expiresAt !== undefined ? { expiresAt } : {}) }
    const result = editing
      ? controller.alertAction({ type: 'edit', id: editing.id, patch: fields })
      : controller.alertAction({ type: 'create', symbol, ...fields })
    if (result.ok) onClose()
    else setMessage(result.message)
  }
  const side = last === null ? null : draft.price > last ? '在现价上面' : draft.price < last ? '在现价下面' : '等于现价'

  return <ConsoleDialog open onOpenChange={(open) => { if (!open) onClose() }} title={editing ? '编辑告警' : '新建告警'} width={460}
    description="价格告警：价格上穿或下穿这个价时提醒；只在页面开着时判断。"
    footer={<>
      <Button onClick={onClose}>取消</Button>
      <Button variant="primary" onClick={save}>{editing ? '保存' : '创建告警'}</Button>
    </>}>
    <div className="k-dlg-body kc-alert-form">
      <div className="kc-alert-row">
        <span className="kc-alert-label">品种</span>
        <span className="kc-alert-symbol">
          {ref.venue && <VenueLogo venue={ref.venue} size={16} />}
          <b>{ref.code}</b>
          <small>{last === null ? (connected ? '现价还没到' : '数据源没连，连上之后才判断') : `现价 ${format(last, precision)}`}</small>
        </span>
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">条件</span>
        <Segmented size="sm" label="条件" value={draft.condition} options={CONDITIONS} onValue={(value) => setDraft({ ...draft, condition: value as AlertCondition })} />
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">价格{side && <small>{side}</small>}</span>
        <NumberInput label="价格" value={draft.price} min={0} step={precision === null ? 1 : 10 ** -precision} width={120}
          invalid={!(draft.price > 0)} onValue={(price) => setDraft({ ...draft, price })} />
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">触发<small>{draft.repeat === 'once' ? '触发一次就停' : '每穿过一次触发一次'}</small></span>
        <Segmented size="sm" label="触发" value={draft.repeat} options={REPEATS} onValue={(value) => setDraft({ ...draft, repeat: value as AlertRepeat })} />
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">到期</span>
        <Select label="到期" value={draft.expiry} options={expiries} width={200} onValue={(expiry) => setDraft({ ...draft, expiry })} />
      </div>
      <label className="kc-alert-row">
        <span className="kc-alert-label">备注</span>
        <TextInput aria-label="备注" placeholder="触发时写在提示里" value={draft.note} maxLength={MAX_ALERT_NOTE} onChange={(event) => setDraft({ ...draft, note: event.target.value })}
          onKeyDown={(event) => { if (event.key === 'Enter') save() }} />
      </label>
      <p className={`kc-alert-message${message ? ' is-bad' : ''}`} role="status">{message ?? ''}</p>
    </div>
  </ConsoleDialog>
}

/** 按品种的价格精度取整（不知道精度时不动）。 */
const round = (value: number, precision: number | null) => (precision === null ? value : Number(value.toFixed(precision)))
const format = (value: number, precision: number | null) => value.toLocaleString('en-US', precision === null ? { maximumFractionDigits: 10 } : { minimumFractionDigits: precision, maximumFractionDigits: precision })
