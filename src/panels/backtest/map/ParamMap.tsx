// SPDX-License-Identifier: AGPL-3.0-only
import { Scrubber, Toggle } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import type { Knob } from '../../../analysis/pine/knobs'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { Select } from '../../../ui/Select'
import { aroundOf, peaksOf, sliceCellsOf, spotOf, standsOn, windowCellsOf } from '../terrain-model'
import type { Sweep } from '../use-sweep'
import { signed } from '../../kit/number-text'
import { Altitude } from './Altitude'
import { reliefOf, scaleOf, sharedScaleOf } from './map-model'
import { Tape } from './Tape'
import { useMapStage, type Anchor } from './use-map-stage'

type Cell = readonly [number, number]

export function ParamMap({
  name,
  sweep,
  all,
  knobs,
  at,
  onKnobs,
  onAt,
  onApply,
  failure,
}: {
  name?: string
  sweep: Sweep
  all: readonly Knob[]
  knobs: readonly Knob[]
  /** 正在试的一组；null 是图上现在那组。 */
  at: readonly number[] | null
  onKnobs: (knobs: readonly Knob[]) => void
  onAt: (values: readonly number[] | null) => void
  onApply: () => void
  failure: string
}) {
  const { t } = useLingui()
  const canvas = useRef<HTMLCanvasElement>(null)
  const anchors = useRef(new Map<string, Anchor>())
  const press = useRef<{ kind: 'point' | 'turn'; x: number; y: number } | null>(null)
  const [holding, setHolding] = useState(false)
  const [inside, setInside] = useState(false)
  const [over, setOver] = useState<Cell | null>(null)
  const [flat, setFlat] = useState(false)
  const [xray, setXray] = useState(false)
  /** 底部时间刻度尺位置：0 整段，往左 -100 前半段，往右 +100 后半段。换图自动回到整段。 */
  const [split, setSplit] = useState<{ id: string; pos: number } | null>(null)
  const [scrubbing, setScrubbing] = useState(false)
  const { axes, cols, rows, cells } = sweep
  const [across, along] = axes
  const hasSplit = useMemo(() => cells.some((entry) => !!entry?.first && !!entry?.second), [cells])
  const splitPos = split?.id === sweep.id ? split.pos : 0
  const activePos = hasSplit ? splitPos : 0
  const setSplitPos = useCallback((pos: number) => setSplit(pos === 0 ? null : { id: sweep.id, pos }), [sweep.id])
  const firstCells = useMemo(() => (hasSplit ? sliceCellsOf(cells, 'first') : cells), [cells, hasSplit])
  const secondCells = useMemo(() => (hasSplit ? sliceCellsOf(cells, 'second') : cells), [cells, hasSplit])
  const viewCells = useMemo(
    () => (hasSplit ? windowCellsOf(cells, firstCells, secondCells, activePos) : cells),
    [cells, firstCells, secondCells, activePos, hasSplit],
  )
  const home = useMemo(
    (): Cell => [spotOf(across, knobs[0]!.value), along && knobs[1] ? spotOf(along, knobs[1].value) : 0],
    [across, along, knobs],
  )
  const point = useMemo(
    (): Cell => (at ? [spotOf(across, at[0]!), along ? spotOf(along, at[1]!) : 0] : home),
    [at, across, along, home],
  )
  const [col, row] = [Math.round(point[0]), Math.round(point[1])]
  const cellAt = ([c, r]: Cell) => viewCells[Math.round(r) * cols + Math.round(c)]
  const cell = cellAt(point)
  // 整段与前后两半段共用一把竖尺，拖动时高度直接可比，不因缩放掩盖落差。
  const scale = useMemo(
    () => (hasSplit ? sharedScaleOf(cells, firstCells, secondCells) : scaleOf(cells)),
    [cells, firstCells, secondCells, hasSplit],
  )
  const peaks = useMemo(() => peaksOf(viewCells, cols, rows), [viewCells, cols, rows])
  const firstPeak = useMemo(
    () => (hasSplit ? peaksOf(firstCells, cols, rows).top : null),
    [firstCells, cols, rows, hasSplit],
  )
  const secondPeak = useMemo(
    () => (hasSplit ? peaksOf(secondCells, cols, rows).top : null),
    [secondCells, cols, rows, hasSplit],
  )
  const reach = Math.max(Math.abs(scale.low), Math.abs(scale.high))
  const done = sweep.elapsed !== null
  const { pick, turn, look } = useMapStage(
    canvas,
    sweep,
    viewCells,
    scale,
    point,
    anchors,
    inside || !done || scrubbing,
    xray,
    scrubbing,
  )
  const go = (next: Cell | null) => {
    if (!next || (next[0] === col && next[1] === row)) return
    const values = [across.values[next[0]]!, ...(along ? [along.values[next[1]]!] : [])]
    onAt(values.every((value, slot) => value === knobs[slot]!.value) ? null : values)
  }
  const mouse = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key]
    if (event.target !== event.currentTarget) return
    if (event.key === 'Escape' && at) onAt(null)
    else if (step)
      go([Math.min(cols - 1, Math.max(0, col + step[0]!)), Math.min(rows - 1, Math.max(0, row + step[1]!))])
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  // 滚轮拉近拉远；React 的滚轮监听是被动的，拦不住页面滚动，只能自己挂。
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = sheet.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      turn(0, 0, Math.exp(event.deltaY * 0.0012))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [turn])

  const knobSelect = (slot: 0 | 1) => (
    <Select
      label={slot === 0 ? t`横着铺哪个数` : t`竖着铺哪个数`}
      value={knobs[slot]!.id}
      options={all.map(({ id, name, value }) => [id, name === String(value) ? name : `${name} ${value}`] as const)}
      onValue={(id) => {
        const picked = all.find((knob) => knob.id === id)!
        const other = knobs[1 - slot]
        const next = other?.id === id ? knobs[slot]! : other
        onKnobs((slot === 0 ? [picked, next] : [next, picked]).filter((knob) => knob !== undefined))
      }}
    />
  )

  const spotOfIndex = (index: number | null): Cell | null =>
    index === null ? null : ([index % cols, Math.floor(index / cols)] as const)

  // 红色落差虚线只在看后半段（activePos > 0）时出现，游标往回拖向整段时跟着收回去。
  const firstPeakCell = firstPeak !== null ? firstCells[firstPeak] : null
  const firstPeakSpot = spotOfIndex(firstPeak)
  const firstPeakNow = firstPeak !== null ? viewCells[firstPeak] : null
  const showDropTether = done && hasSplit && activePos > 0 && standsOn(firstPeakCell) && firstPeakSpot !== null
  const dropRatio = activePos > 0 ? activePos / 100 : 0
  const firstPeakRelief = standsOn(firstPeakCell) ? reliefOf(firstPeakCell.net, scale) : 0
  const firstPeakDropped = showDropTether && (!standsOn(firstPeakNow) || firstPeakNow.net < firstPeakCell.net - 1e-6)
  const ghostReliefAt = useCallback(
    (curRelief: number) => (dropRatio > 0 ? curRelief + (firstPeakRelief - curRelief) * dropRatio : null),
    [dropRatio, firstPeakRelief],
  )

  // 整段插「最高」「最稳」；前半段插「前段最高」「最稳」；后半段由落差虚线标「前段最高」，若后段最高在别处再插「后段最高」。
  const flags = (
    activePos > 0 && hasSplit
      ? ([['second-top', secondPeak !== null && secondPeak !== firstPeak ? secondPeak : null, t`后段最高`]] as const)
      : activePos < 0 && hasSplit
        ? ([
            ['first-top', firstPeak, t`前段最高`],
            ['steady', peaks.steady === firstPeak ? null : peaks.steady, t`最稳`],
          ] as const)
        : ([
            ['top', peaks.top, t`最高`],
            ['steady', peaks.steady === peaks.top ? null : peaks.steady, t`最稳`],
          ] as const)
  ).flatMap(([id, index, label]) => {
    const spot = spotOfIndex(index)
    const found = spot && cellAt(spot)
    return found && standsOn(found) && (spot[0] !== col || spot[1] !== row)
      ? [{ id, name: label, spot, net: found.net }]
      : []
  })

  const rulerConfig = useMemo(
    () => ({
      variant: 'ruler' as const,
      count: 19,
      resetValue: 0,
      onDragChange: setScrubbing,
      marks: [
        { value: -100, label: t`前半段`, major: true },
        { value: 0, label: t`整段`, emphasis: true },
        { value: 100, label: t`后半段`, major: true },
      ],
    }),
    [t],
  )
  const formatSplit = useCallback(
    (v: number) => {
      if (v === 0) return t`整段`
      if (v === -100) return t`前半段`
      if (v === 100) return t`后半段`
      return v < 0 ? t`前半段 ${Math.abs(v)}%` : t`后半段 ${v}%`
    },
    [t],
  )

  const around = aroundOf(viewCells, cols, rows, row * cols + col)
  const now = cellAt(home)
  const shown = over && !holding ? cellAt(over) : null
  const text = (spot: Cell) =>
    [across.values[spot[0]], along?.values[spot[1]]].filter((value) => value !== undefined).join(' × ')
  const release = () => {
    press.current = null
    setHolding(false)
  }
  return (
    <div
      className="kc-map-sheet"
      data-holding={holding || undefined}
      data-busy={!done || undefined}
      data-split={hasSplit || undefined}
    >
      <div
        ref={sheet}
        className="kc-map-land"
        role="application"
        tabIndex={0}
        aria-label={t`参数地图，方向键换一格，Esc 放回现在那组`}
        data-elapsed={sweep.elapsed ?? ''}
        onKeyDown={onKeyDown}
        onPointerEnter={() => setInside(true)}
        onPointerLeave={() => {
          setInside(false)
          setOver(null)
        }}
        onPointerDown={(event) => {
          // 旗子和按钮自己管自己的点按。
          if ((event.target as Element).closest('button')) return
          const spot = mouse(event)
          const hit = event.button === 0 && !event.shiftKey ? pick(spot, false) : null
          event.currentTarget.setPointerCapture(event.pointerId)
          press.current = { kind: hit ? 'point' : 'turn', ...spot }
          setHolding(hit !== null)
          go(hit)
        }}
        onPointerMove={(event) => {
          const spot = mouse(event)
          const from = press.current
          if (!from) {
            const next = pick(spot, false)
            if (next?.[0] !== over?.[0] || next?.[1] !== over?.[1]) setOver(next)
          } else if (from.kind === 'point') go(pick(spot, true))
          else {
            if (flat) setFlat(false)
            turn((from.x - spot.x) * 0.007, (spot.y - from.y) * 0.005)
            press.current = { ...from, ...spot }
          }
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas ref={canvas} aria-hidden="true" />
        {done &&
          flags.map(({ id, name, spot, net }) => (
            <Pin key={id} anchors={anchors} id={id} spot={spot}>
              <Button variant="link" className="kc-map-flag" data-flag={id} onClick={() => go(spot)}>
                <span>{name}</span>
                <strong>{signed(net)}</strong>
              </Button>
            </Pin>
          ))}
        {showDropTether && firstPeakCell && firstPeakSpot && (
          <Pin anchors={anchors} id="first-drop" spot={firstPeakSpot} ghost={ghostReliefAt}>
            <div className="kc-map-drop" data-dropped={firstPeakDropped || undefined}>
              <i className="kc-map-tether" aria-hidden="true" />
              <i className="kc-map-drop-now" aria-hidden="true" />
              <i className="kc-map-ghost-cap" aria-hidden="true" />
              <Button
                variant="link"
                className="kc-map-flag kc-map-drop-flag"
                data-flag="first-drop"
                onClick={() => go(firstPeakSpot)}
              >
                <span>{t`前段最高`}</span>
                <strong>{signed(firstPeakCell.net)}</strong>
                <span className="kc-map-arrow" aria-hidden="true">
                  →
                </span>
                <em
                  data-pnl={
                    !standsOn(firstPeakNow)
                      ? undefined
                      : firstPeakNow.net > 0
                        ? 'up'
                        : firstPeakNow.net < 0
                          ? 'down'
                          : undefined
                  }
                >
                  {standsOn(firstPeakNow) ? signed(firstPeakNow.net) : t`无成交`}
                </em>
              </Button>
            </div>
          </Pin>
        )}
        {at && (
          <Pin anchors={anchors} id="home" spot={home}>
            <Button variant="link" className="kc-map-home" title={t`放回图上那组`} onClick={() => onAt(null)}>
              {t`现在`}
            </Button>
          </Pin>
        )}
        {shown && over && (over[0] !== col || over[1] !== row) && (
          <Pin anchors={anchors} id="over" spot={over}>
            <div className="kc-map-aim">
              <span>{text(over)}</span>
              <strong
                data-empty={shown.trades === 0 || undefined}
                data-pnl={shown.trades === 0 ? undefined : shown.net > 0 ? 'up' : shown.net < 0 ? 'down' : undefined}
              >
                {shown.trades === 0 ? t`无成交` : signed(shown.net)}
              </strong>
            </div>
          </Pin>
        )}
      </div>
      <Altitude cells={viewCells} scale={scale} net={standsOn(cell) ? cell.net : null} />
      <div className="kc-map-axis" data-side="top">
        {knobSelect(0)}
        <Tape
          side="top"
          axis={across}
          at={col}
          cells={viewCells.slice(row * cols, row * cols + cols)}
          reach={reach}
          onAt={(index) => go([index, row])}
          onHold={setHolding}
        />
      </div>
      {along && (
        <div className="kc-map-axis" data-side="right">
          {knobSelect(1)}
          <Tape
            side="right"
            axis={along}
            at={row}
            cells={Array.from({ length: rows }, (_, index) => viewCells[index * cols + col])}
            reach={reach}
            onAt={(index) => go([col, index])}
            onHold={setHolding}
          />
        </div>
      )}
      <div className="kc-map-read" aria-live="polite">
        <p>{failure || (done ? '' : t`${sweep.done} / ${cols * rows} 组`)}</p>
        {name && <b data-field="map-name">{name}</b>}
        <strong
          data-field="map-net"
          data-empty={(cell && cell.trades === 0) || undefined}
          data-pnl={!standsOn(cell) || cell.net === 0 ? undefined : cell.net > 0 ? 'up' : 'down'}
        >
          {standsOn(cell) ? signed(cell.net) : cell ? t`无成交` : cell === null ? t`跑不出` : '…'}
        </strong>
        <dl>
          <div className="kc-map-stat">
            <dt>{t`参数`}</dt>
            <dd>{text([col, row])}</dd>
          </div>
          <div className="kc-map-stat">
            <dt>{t`笔数`}</dt>
            <dd>{cell?.trades ?? '—'}</dd>
          </div>
          <div className="kc-map-stat">
            <dt>{t`最大回撤`}</dt>
            <dd>{standsOn(cell) ? signed(-Math.abs(cell.drawdown)) : '—'}</dd>
          </div>
          <div className="kc-map-stat">
            <dt>{t`四周平均`}</dt>
            <dd>{standsOn(cell) && around !== null ? signed(around) : '—'}</dd>
          </div>
          {at && standsOn(now) && standsOn(cell) && (
            <div className="kc-map-stat">
              <dt>{t`比现在`}</dt>
              <dd data-pnl={cell.net > now.net ? 'up' : cell.net < now.net ? 'down' : undefined}>
                {signed(cell.net - now.net)}
              </dd>
            </div>
          )}
        </dl>
        {at && !holding && (
          <Button size="sm" variant="primary" className="kc-map-apply" onClick={onApply}>
            {t`用这组`}
          </Button>
        )}
      </div>
      <div className="kc-map-tools">
        <Segmented
          size="sm"
          label={t`视角`}
          value={flat ? 'top' : '3d'}
          options={[
            ['3d', t`立体`],
            ['top', t`俯视`],
          ]}
          onValue={(next) => {
            const top = next === 'top'
            setFlat(top)
            look(top ? 'top' : '3d')
          }}
        />
        <Toggle size="sm" pressed={xray} onPressedChange={setXray}>
          {t`透视`}
        </Toggle>
      </div>
      {hasSplit && (
        <div className="kc-map-timeline">
          <Scrubber
            label={t`行情时段`}
            min={-100}
            max={100}
            step={1}
            value={splitPos}
            onValueChange={setSplitPos}
            ticks={rulerConfig}
            format={formatSplit}
          />
        </div>
      )}
    </div>
  )
}

/** 钉在地形上的一件东西，每帧由画布那边摆位置。 */
function Pin({
  anchors,
  id,
  spot,
  ghost,
  children,
}: {
  anchors: RefObject<Map<string, Anchor>>
  id: string
  spot: Cell
  ghost?: (curRelief: number) => number | null
  children: ReactNode
}) {
  const latest = useRef({ spot, ghost })
  useEffect(() => {
    latest.current = { spot, ghost }
  }, [spot, ghost])
  const hold = useCallback(
    (element: HTMLDivElement | null) => {
      const pins = anchors.current
      if (!element) return
      pins.set(id, {
        element,
        spot: () => latest.current.spot,
        follow: false,
        ghost: (curRelief) => latest.current.ghost?.(curRelief) ?? null,
      })
      return () => void pins.delete(id)
    },
    [anchors, id],
  )
  return (
    <div className="kc-map-pin" ref={hold}>
      {children}
    </div>
  )
}
