// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { Knob } from '../../analysis/pine/knobs'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { signed } from '../kit/number-text'
import { aroundOf, peaksOf, spotOf } from './terrain-model'
import type { View } from './terrain-view'
import { useTerrainStage, type Anchor } from './use-terrain-stage'
import type { Sweep } from './use-sweep'
import '../../styles/contour-ground.css'
import '../../styles/terrain.css'

type Cell = readonly [number, number]

/** 参数地形：高的地方赚，低的地方亏，亮线是保本。拖点换参数，拖空处转着看。 */
export function Terrain({
  sweep,
  all,
  knobs,
  at,
  onKnobs,
  onAt,
  onApply,
  failure,
}: {
  sweep: Sweep
  all: readonly Knob[]
  knobs: readonly Knob[]
  /** 正在试的一组；null 是图上现在那组。 */
  at: readonly number[] | null
  onKnobs: (knobs: readonly Knob[]) => void
  onAt: (values: readonly number[] | null) => void
  onApply?: (() => void) | undefined
  failure: string
}) {
  const { t } = useLingui()
  const canvas = useRef<HTMLCanvasElement>(null)
  const anchors = useRef(new Map<string, Anchor>())
  const press = useRef<{ kind: 'point' | 'turn'; x: number; y: number } | null>(null)
  const [holding, setHolding] = useState(false)
  const { axes, cols, rows, cells } = sweep
  const [across, along] = axes
  const home = useMemo(
    (): Cell => [spotOf(across, knobs[0]!.value), along && knobs[1] ? spotOf(along, knobs[1].value) : 0],
    [across, along, knobs],
  )
  const point = useMemo(
    (): Cell => (at ? [spotOf(across, at[0]!), along ? spotOf(along, at[1]!) : 0] : home),
    [at, across, along, home],
  )
  const index = Math.round(point[1]) * cols + Math.round(point[0])
  const cell = cells[index]
  const peaks = useMemo(() => peaksOf(cells, cols, rows), [cells, cols, rows])
  const cellOf = (index: number | null): Cell | null =>
    index === null ? null : [index % cols, Math.floor(index / cols)]
  const { pick, turn } = useTerrainStage(canvas, sweep, point, anchors)
  const go = (next: Cell | null) => {
    if (!next || (next[0] === Math.round(point[0]) && next[1] === Math.round(point[1]))) return
    onAt([across.values[next[0]]!, ...(along ? [along.values[next[1]]!] : [])])
  }
  const mouse = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (event.target !== event.currentTarget) return
    if (event.key === 'Escape' && at) onAt(null)
    else if (step)
      go([
        Math.min(cols - 1, Math.max(0, Math.round(point[0]) + step[0]!)),
        Math.min(rows - 1, Math.max(0, Math.round(point[1]) + step[1]!)),
      ])
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const done = sweep.elapsed !== null
  const verdict = () => {
    if (!cell) return cell === null ? t`这组跑不出结果` : ''
    if (cell.trades === 0) return t`这组一笔都没做`
    if (!done) return ''
    if (cell.net <= 0)
      return peaks.top !== null && cells[peaks.top]!.net > 0
        ? t`在水下，这组是亏的`
        : t`整片都在水下，这段行情里怎么调都亏`
    const around = aroundOf(cells, cols, rows, index)
    if (around === null) return t`在地图边上，再往外没试过`
    if (around >= cell.net * 0.5) return t`在高原上，旁边几组也赚`
    return around <= 0 ? t`在针尖上，旁边几组都亏，多半是碰巧` : t`在坡上，挪一点就少赚不少`
  }
  const knobSelect = (slot: 0 | 1) => (
    <Select
      label={slot === 0 ? t`横着铺哪个数` : t`竖着铺哪个数`}
      value={knobs[slot]!.id}
      options={all.map(({ id, name, value }) => [id, name === String(value) ? name : `${name} ${value}`] as const)}
      onValue={(id) => {
        const picked = all.find((knob) => knob.id === id)!
        const other = knobs[1 - slot]
        const next = other?.id === id ? knobs[slot]! : other
        const pair = slot === 0 ? [picked, next] : [next, picked]
        onKnobs(pair.filter((knob) => knob !== undefined))
      }}
    />
  )
  const pin = { anchors, above: 0 }
  // 轴的名字和头尾总在离人近的那两条边外面，转过去也跟着换边。
  const front = (view: View): number => (Math.cos(view.yaw) >= 0 ? rows + 0.9 : -1.9)
  const side = (view: View): number => (Math.sin(view.yaw) >= 0 ? cols + 0.6 : -1.6)
  return (
    <div
      className="kc-terrain"
      role="application"
      tabIndex={0}
      aria-label={t`参数地形，方向键换参数，Esc 放回图上那组`}
      data-holding={holding || undefined}
      data-elapsed={sweep.elapsed ?? undefined}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if ((event.target as Element).closest('button')) return
        const spot = mouse(event)
        const hit = event.button === 0 ? pick(spot, false) : null
        event.currentTarget.setPointerCapture(event.pointerId)
        press.current = { kind: hit ? 'point' : 'turn', ...spot }
        setHolding(true)
        go(hit)
      }}
      onPointerMove={(event) => {
        const from = press.current
        if (!from) return
        const spot = mouse(event)
        if (from.kind === 'point') go(pick(spot, true))
        else {
          turn((from.x - spot.x) * 0.008, (spot.y - from.y) * 0.006)
          press.current = { ...from, ...spot }
        }
      }}
      onPointerUp={() => {
        press.current = null
        setHolding(false)
      }}
      onPointerCancel={() => {
        press.current = null
        setHolding(false)
      }}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <p className="kc-terrain-verdict" data-field="terrain-verdict" aria-live="polite">
        {failure || verdict()}
        {!done && <span>{t`${sweep.done} / ${cols * rows} 组`}</span>}
      </p>
      {done &&
        (['top', 'steady'] as const).map((kind) => {
          const spot = cellOf(peaks[kind])
          if (!spot || peaks[kind] === index || cells[peaks[kind]!]!.net <= 0) return null
          // 两面旗挨着就只插最稳的那面。
          const steady = cellOf(peaks.steady)
          if (kind === 'top' && steady && Math.hypot(spot[0] - steady[0], spot[1] - steady[1]) < 4) return null
          return (
            <Pin key={kind} {...pin} id={kind} above={44} spot={() => spot}>
              <Button variant="link" className="kc-terrain-flag" data-flag={kind} onClick={() => go(spot)}>
                <span className="kc-terrain-tag">{kind === 'top' ? t`最高` : t`最稳`}</span>
              </Button>
            </Pin>
          )
        })}
      {at && (
        <Pin {...pin} id="home" above={12} spot={() => home}>
          <Button variant="link" className="kc-terrain-home" title={t`放回图上那组`} onClick={() => onAt(null)}>
            <span className="kc-terrain-tag">{t`现在`}</span>
          </Button>
        </Pin>
      )}
      <Pin {...pin} id="across" spot={(view) => [(cols - 1) / 2, front(view)]}>
        {knobSelect(0)}
      </Pin>
      <Pin {...pin} id="across-from" spot={(view) => [0, front(view) - 0.4]}>
        <small>{across.values[0]}</small>
      </Pin>
      <Pin {...pin} id="across-to" spot={(view) => [cols - 1, front(view) - 0.4]}>
        <small>{across.values.at(-1)}</small>
      </Pin>
      {along && (
        <>
          <Pin {...pin} id="along" spot={(view) => [side(view), (rows - 1) / 2]}>
            {knobSelect(1)}
          </Pin>
          <Pin {...pin} id="along-from" spot={(view) => [side(view), 0]}>
            <small>{along.values[0]}</small>
          </Pin>
          <Pin {...pin} id="along-to" spot={(view) => [side(view), rows - 1]}>
            <small>{along.values.at(-1)}</small>
          </Pin>
        </>
      )}
      <Pin {...pin} id="point" above={7} follow spot={() => point}>
        <i className="kc-terrain-ball" />
      </Pin>
      <Pin {...pin} id="label" above={94} follow spot={() => point}>
        <div className="kc-terrain-label">
          <strong
            data-pnl={!cell || cell.net === 0 ? undefined : cell.net > 0 ? 'up' : 'down'}
            data-field="terrain-net"
          >
            {cell ? signed(cell.net) : '…'}
          </strong>
          <span>
            {[across, along]
              .flatMap((axis, slot) => (axis ? `${axis.knob.name} ${at ? at[slot] : knobs[slot]!.value}` : []))
              .join(' · ')}
          </span>
          {at && onApply && !holding && <Button size="sm" variant="primary" onClick={onApply}>{t`用这组`}</Button>}
        </div>
      </Pin>
    </div>
  )
}

/** 钉在地形上的一件东西，每帧由画布那边摆位置。 */
function Pin({
  anchors,
  id,
  above = 0,
  follow = false,
  spot,
  children,
}: {
  anchors: { current: Map<string, Anchor> }
  id: string
  above?: number
  /** 跟着正在滑的点走，不直接跳到目标格。 */
  follow?: boolean
  spot: Anchor['spot']
  children: ReactNode
}) {
  const place = useRef<HTMLDivElement | null>(null)
  const seat = useCallback(
    (element: HTMLDivElement | null) => {
      place.current = element
      if (!element) anchors.current.delete(id)
    },
    [anchors, id],
  )
  return (
    <div
      className="kc-terrain-pin"
      data-pin={id}
      data-follow={follow ? 'point' : undefined}
      ref={(element) => {
        seat(element)
        if (element) anchors.current.set(id, { element, spot, above })
      }}
    >
      {children}
    </div>
  )
}
