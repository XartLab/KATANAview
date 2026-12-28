// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { inputClass } from '../../ui/TextInput'
import type { PanelDialogProps } from '../kit/types'
import { RANGE_KEYS, encodeRanges, parseRanges, type RangeKey, type Ranges } from '../kit/symbol/watchlist-model'

// 数值筛选（TSP 自选的数值条件，#2168 W11）：涨幅、换手、量比各一个「从…到…」，留空的一头不限，存在面板设置 ranges 里（写法见 parseRanges）。
// 没有这一列数的行（数据源没给、没取到）在筛选开着时不显示：不知道的不能算符合。被藏的只数写在表下面（WatchlistBody）。

export function RangesDialog({ ctx, open, onClose }: PanelDialogProps) {
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  if (!open) return null
  return <RangesForm key={session} saved={parseRanges(ctx.settings.ranges)} onClose={onClose} ctx={ctx} />
}

type Draft = Record<RangeKey, { min: string; max: string }>

const toDraft = (ranges: Ranges): Draft =>
  Object.fromEntries(
    RANGE_KEYS.map((key) => [key, { min: String(ranges[key]?.min ?? ''), max: String(ranges[key]?.max ?? '') }]),
  ) as Draft

function RangesForm({ saved, onClose, ctx }: { saved: Ranges; onClose: () => void; ctx: PanelDialogProps['ctx'] }) {
  const { t } = useLingui()
  const [draft, setDraft] = useState<Draft>(() => toDraft(saved))
  const names: Record<RangeKey, { name: string; unit: string }> = {
    change: { name: t`涨幅`, unit: '%' },
    turnover: { name: t`换手`, unit: '%' },
    volRatio: { name: t`量比`, unit: '' },
  }
  const parsed: Ranges = {}
  let bad = false
  for (const key of RANGE_KEYS) {
    const { min, max } = draft[key]
    const lo = min.trim() === '' ? null : Number(min)
    const hi = max.trim() === '' ? null : Number(max)
    if (
      (lo !== null && !Number.isFinite(lo)) ||
      (hi !== null && !Number.isFinite(hi)) ||
      (lo !== null && hi !== null && lo > hi)
    )
      bad = true
    else if (lo !== null || hi !== null) parsed[key] = { min: lo, max: hi }
  }
  const apply = (ranges: Ranges) => {
    ctx.dispatch({ type: 'set', key: 'ranges', value: encodeRanges(ranges) })
    onClose()
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`数值筛选`}
      description={t`按范围留下品种，留空的一头不限。没有这一列数的品种在筛选开着时不显示。`}
      width={420}
      footer={
        <>
          <Button onClick={() => apply({})}>{t`重置`}</Button>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={bad} onClick={() => apply(parsed)}>
            {t`应用`}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body kc-wl-ranges">
        {RANGE_KEYS.map((key) => (
          <div key={key} className="kc-wl-range" role="group" aria-label={names[key].name}>
            <span>{names[key].name}</span>
            {(['min', 'max'] as const).map((end) => (
              <input
                key={end}
                inputMode="decimal"
                className={inputClass({ size: 'sm' })}
                aria-label={end === 'min' ? t`${names[key].name}下限` : t`${names[key].name}上限`}
                placeholder={end === 'min' ? t`不限` : t`不限`}
                value={draft[key][end]}
                onChange={(event) => setDraft({ ...draft, [key]: { ...draft[key], [end]: event.target.value } })}
              />
            ))}
            <span>{names[key].unit}</span>
          </div>
        ))}
        {bad && <p className="kc-wl-range-bad" role="alert">{t`数不对：要填数字，下限不能大于上限`}</p>}
      </div>
    </ConsoleDialog>
  )
}
