// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/visibility-tab.tsx 改写，取自 28b5ede（2026-10-22）。
// 可见性页：按周期显示的矩阵——「逐笔」只有勾，秒 1–59、分钟 1–59、小时 1–24、日 1–366、周 1–52、月 1–12 各一行（勾加起止框加双滑块），「Range」只有勾。
// 照抄：起止夹进 1..上限、起不超过止；拖滑块时框跟着，松手才存。没存过的绘图读全开的默认，第一次改才把这个字段写到绘图上。

import { DEFAULT_VISIBILITY, type Drawing, type IntervalVisibility, type UnitVisibility } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Checkbox } from '../../../ui/Checkbox'
import { CheckRow } from './CheckRow'
import { DecimalInput } from './DecimalInput'
import { RangeSlider } from './RangeSlider'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'

type UnitKey = 'seconds' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months'

export function VisibilityTab() {
  const { t } = useLingui()
  const { drawing, onUpdate } = useSettings()
  const vis: IntervalVisibility = drawing.visibility ?? DEFAULT_VISIBILITY
  const patch = (change: Partial<IntervalVisibility>) =>
    onUpdate({ ...drawing, visibility: { ...vis, ...change } } as Drawing)
  const units: [UnitKey, string, number][] = [
    ['seconds', t`秒`, 59],
    ['minutes', t`分钟`, 59],
    ['hours', t`小时`, 24],
    ['days', t`日`, 366],
    ['weeks', t`周`, 52],
    ['months', t`月`, 12],
  ]
  return (
    <>
      <CheckRow checked={vis.ticks} onChange={(ticks) => patch({ ticks })} label={t`逐笔`} />
      {units.map(([key, name, max]) => (
        <UnitRow key={key} name={name} max={max} unit={vis[key]} onChange={(unit) => patch({ [key]: unit })} />
      ))}
      <CheckRow checked={vis.ranges} onChange={(ranges) => patch({ ranges })} label={t`Range`} />
    </>
  )
}

function UnitRow({
  name,
  max,
  unit,
  onChange,
}: {
  name: string
  max: number
  unit: UnitVisibility
  onChange: (unit: UnitVisibility) => void
}) {
  const { t } = useLingui()
  // 拖滑块时框跟着滑块，松手才改绘图。
  const [live, setLive] = useState<{ from: number; to: number } | null>(null)
  const clamp = (n: number) => Math.max(1, Math.min(max, Math.round(n)))
  const commit = (field: 'from' | 'to', raw: number) => {
    let from = field === 'from' ? clamp(raw) : unit.from
    let to = field === 'to' ? clamp(raw) : unit.to
    if (from > to) {
      if (field === 'from') to = from
      else from = to
    }
    onChange({ ...unit, from, to })
  }
  return (
    <SettingsRow
      label={
        <Checkbox checked={unit.on} onChange={(on) => onChange({ ...unit, on })}>
          {name}
        </Checkbox>
      }
    >
      <span className="kc-ds-vis-range">
        <DecimalInput
          label={t`${name}：从`}
          digits={0}
          width={64}
          disabled={!unit.on}
          value={live?.from ?? unit.from}
          onCommit={(value) => commit('from', value)}
        />
        <RangeSlider
          min={1}
          max={max}
          from={live?.from ?? unit.from}
          to={live?.to ?? unit.to}
          disabled={!unit.on}
          fromLabel={t`${name}：起`}
          toLabel={t`${name}：止`}
          onInput={(from, to) => setLive({ from, to })}
          onCommit={(from, to) => {
            setLive(null)
            if (from !== unit.from || to !== unit.to) onChange({ ...unit, from, to })
          }}
        />
        <DecimalInput
          label={t`${name}：到`}
          digits={0}
          width={64}
          disabled={!unit.on}
          value={live?.to ?? unit.to}
          onCommit={(value) => commit('to', value)}
        />
      </span>
    </SettingsRow>
  )
}
