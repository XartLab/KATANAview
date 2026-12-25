// SPDX-License-Identifier: AGPL-3.0-only
// 能拖的时间刻度：交易分钟写成时刻，午休两头不写错。
import { expect, it } from 'vite-plus/test'
import { clockOfMinute, clockOfPull } from './day-tape'

it('事情的时刻：11:30 是上午的，过了一点是下午的，秒舍掉', () => {
  expect([0, 50.5, 120, 120 + 10 / 60, 121, 240].map(clockOfMinute)).toEqual([
    '09:30',
    '10:20',
    '11:30',
    '13:00',
    '13:01',
    '15:00',
  ])
})

it('拖到午休那一格：看的是 13:00 那一分钟结束时，写 13:00', () => {
  expect([119, 120, 121].map(clockOfPull)).toEqual(['11:29', '13:00', '13:01'])
})
