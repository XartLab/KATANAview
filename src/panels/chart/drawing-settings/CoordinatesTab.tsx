// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/coordinates-tab.tsx 改写，取自 28b5ede（2026-10-22）。
// 坐标页：每个锚点一行「#N（价格、K 线序号）」加两个框（水平线只有价格，垂直线与回归趋势只有 K 线序号，路标是垂直位置 % 加序号）；
// 平行通道只列前两点、另有「价格偏移」；趋势角只列第一点、另有「角度」（绕第一点转第二点，屏幕上长度不变）。
// 照抄：K 线序号 0 是已载入的第一根，数据外按中位间隔外推；图还没画过时序号框灰着。

import type { DataPoint, Drawing } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { COORD_MODES } from './kind-config'
import { DecimalInput } from './DecimalInput'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'

export function CoordinatesTab() {
  const { t } = useLingui()
  const { drawing, kind, coords, priceDigits, patchStyle, onUpdate } = useSettings()
  const updatePoint = (index: number, patch: Partial<DataPoint>) =>
    onUpdate({ ...drawing, points: drawing.points.map((p, i) => (i === index ? { ...p, ...patch } : p)) } as Drawing)
  const shown =
    kind === 'parallel-channel' || kind === 'trend-angle'
      ? drawing.points.slice(0, kind === 'trend-angle' ? 1 : 2)
      : drawing.points
  const mode = COORD_MODES[kind] ?? 'price, bar'
  const rowTitle = (n: number) =>
    mode === 'price'
      ? t`#${n}（价格）`
      : mode === 'bar'
        ? t`#${n}（K 线序号）`
        : mode === 'vertical position %, bar'
          ? t`#${n}（垂直位置 %、K 线序号）`
          : t`#${n}（价格、K 线序号）`

  const screen = () => {
    const [p0, p1] = drawing.points
    if (!coords || !p0 || !p1) return null
    const x0 = coords.timeToX(p0.time)
    const y0 = coords.priceToY(p0.price)
    const x1 = coords.timeToX(p1.time)
    const y1 = coords.priceToY(p1.price)
    return x0 == null || y0 == null || x1 == null || y1 == null ? null : { p0, x0, y0, x1, y1 }
  }
  const angle = (() => {
    if (drawing.style.angle != null) return drawing.style.angle
    const s = screen()
    return s ? (Math.atan2(-(s.y1 - s.y0), s.x1 - s.x0) * 180) / Math.PI : 0
  })()
  const setAngle = (deg: number) => {
    const s = screen()
    if (!coords || !s) return
    const length = Math.hypot(s.x1 - s.x0, s.y1 - s.y0)
    const theta = (deg * Math.PI) / 180
    const time = coords.xToTime(s.x0 + length * Math.cos(theta))
    const price = coords.yToPrice(s.y0 - length * Math.sin(theta))
    if (time == null || price == null) return
    onUpdate({ ...drawing, points: [s.p0, { time, price }], style: { ...drawing.style, angle: deg } } as Drawing)
  }
  const barIndexOf = (time: DataPoint['time']) => coords?.timeToBarIndex(time) ?? 0

  return (
    <>
      {shown.map((point, i) => (
        <SettingsRow key={i} label={rowTitle(i + 1)}>
          {mode === 'vertical position %, bar' && (
            <DecimalInput
              label={t`第 ${i + 1} 点的垂直位置`}
              digits={2}
              value={Math.abs(drawing.style.signpostPosition ?? 50)}
              onCommit={(value) => {
                const sign = (drawing.style.signpostPosition ?? 50) < 0 ? -1 : 1
                patchStyle({ signpostPosition: sign * Math.max(0, Math.min(100, value)) })
              }}
            />
          )}
          {mode !== 'bar' && mode !== 'vertical position %, bar' && (
            <DecimalInput
              label={t`第 ${i + 1} 点的价格`}
              digits={priceDigits}
              value={point.price}
              onCommit={(price) => updatePoint(i, { price })}
            />
          )}
          {mode !== 'price' && (
            <DecimalInput
              label={t`第 ${i + 1} 点的 K 线序号`}
              digits={0}
              disabled={!coords}
              value={barIndexOf(point.time)}
              onCommit={(value) => {
                const time = coords?.barIndexToTime(Math.round(value))
                if (time != null) updatePoint(i, { time })
              }}
            />
          )}
        </SettingsRow>
      ))}
      {/* 平行通道「价格偏移」：第二条线离第一条的价格距离。 */}
      {kind === 'parallel-channel' && drawing.points[2] && (
        <SettingsRow label={t`价格偏移`}>
          <DecimalInput
            label={t`价格偏移`}
            digits={2}
            value={drawing.points[2].price - drawing.points[0].price}
            onCommit={(value) => updatePoint(2, { price: drawing.points[0].price + value })}
          />
        </SettingsRow>
      )}
      {kind === 'trend-angle' && (
        <SettingsRow label={t`角度`}>
          <DecimalInput label={t`角度`} digits={2} value={angle} onCommit={setAngle} />
        </SettingsRow>
      )}
    </>
  )
}
