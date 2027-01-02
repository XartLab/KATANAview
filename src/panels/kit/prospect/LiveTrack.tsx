// SPDX-License-Identifier: AGPL-3.0-only
import type { Expectation } from '@katanaview/market/wire/trading'
import { useLingui } from '@lingui/react/macro'
import { bandsAt } from './prospect-model'
import { short } from './prospect-draw'
import './prospect.css'

const DAY_MS = 86_400_000
/** 走了多久，就让右边留出两倍那么长；起步至少看一小时。 */
const AHEAD = 3
const SHORTEST = 1 / 24
const SAMPLES = 24

/** 上线以后：真实走势从启动那一刻往前长，背后是启动时按回测推的范围。 */
export function LiveTrack({
  expect,
  started,
  track,
}: {
  expect: Expectation | undefined
  started: number
  track: readonly { time: number; total: number }[]
}) {
  const { t } = useLingui()
  const real = track.map(({ time, total }) => [(time - started) / DAY_MS, total] as const)
  const [day, total] = real.at(-1) ?? [0, 0]
  const ahead = Math.max(SHORTEST, day * AHEAD)
  const behind = expect ? ahead / 3 : 0
  const past = (expect?.past ?? [])
    .filter((point, index, all) => point.day >= -behind || (all[index + 1]?.day ?? 0) >= -behind)
    .map((point) => [point.day, point.total] as const)
  const stops = Array.from(
    { length: SAMPLES + 1 },
    (_, index) => (index / SAMPLES) * Math.min(ahead, expect?.days ?? 0),
  )
  const bands = expect ? stops.map((at) => bandsAt(expect, at)) : []
  const values = [0, ...real.map(([, value]) => value), ...past.map(([, value]) => value), ...bands.flat()]
  const pad = (Math.max(...values) - Math.min(...values) || 1) * 0.08
  const high = Math.max(...values) + pad
  const low = Math.min(...values) - pad
  const x = (at: number) => ((at + behind) / (ahead + behind)) * 100
  const y = (value: number) => ((high - value) / (high - low)) * 100
  const line = (points: readonly (readonly [number, number])[], start = 'M') =>
    points.map(([at, value], index) => `${index ? 'L' : start}${x(at).toFixed(2)} ${y(value).toFixed(2)}`).join('')
  const area = (bottom: number, top: number) =>
    `${line(stops.map((at, index) => [at, bands[index]![top]!]))}${line(stops.map((at, index) => [at, bands[index]![bottom]!] as const).reverse(), 'L')}Z`
  const steps = past.flatMap(([at, value], index) =>
    index ? [[at, past[index - 1]![1]] as const, [at, value] as const] : [[at, value] as const],
  )
  const tone = total < 0 ? 'down' : 'up'
  return (
    <div className="kc-live-track" role="img" aria-label={t`上线以来 ${short(total)}`}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="is-zero" d={`M0 ${y(0)}H100`} />
        <path className="is-zero" d={`M${x(0)} 0V100`} />
        {expect && (
          <>
            <path className="is-wide" d={area(0, 4)} />
            <path className="is-half" d={area(1, 3)} />
            <path className="is-middle" d={line(stops.map((at, index) => [at, bands[index]![2]!]))} />
            <path className="is-past" d={line(steps)} />
          </>
        )}
        <path className={`is-real is-${tone}`} d={line(real)} />
      </svg>
      <i className={`is-${tone}`} style={{ left: `${x(day)}%`, top: `${y(total)}%` }} />
    </div>
  )
}
