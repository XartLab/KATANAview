// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { follow, startTrack } from './paper-track.ts'

const MINUTE = 60_000

it('起点是零，最后一个点跟着行情走', () => {
  const track = startTrack(0)
  follow(track, 1000, 5)
  follow(track, 2000, -3)
  expect(track.points).toEqual([
    { time: 0, total: 0 },
    { time: 2000, total: -3 },
  ])
})

it('隔够一格才多一个点', () => {
  const track = startTrack(0)
  expect(follow(track, 1000, 1)).toBe(true)
  expect(follow(track, MINUTE - 1, 2)).toBe(false)
  expect(follow(track, MINUTE, 3)).toBe(true)
  expect(track.points.map((point) => point.total)).toEqual([0, 2, 3])
})

it('跑一个月也只有两百来个点，起点和现在都在', () => {
  const track = startTrack(0)
  const end = 30 * 24 * 60
  for (let minute = 1; minute <= end; minute += 1) follow(track, minute * MINUTE, minute)
  expect(track.points.length).toBeLessThanOrEqual(240)
  expect(track.points.length).toBeGreaterThan(100)
  expect(track.points[0]).toEqual({ time: 0, total: 0 })
  expect(track.points.at(-1)).toEqual({ time: end * MINUTE, total: end })
  const times = track.points.map((point) => point.time)
  expect(times).toEqual([...times].sort((a, b) => a - b))
})
