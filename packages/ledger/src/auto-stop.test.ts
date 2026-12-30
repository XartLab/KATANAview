// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { advanceStop } from './auto-stop.ts'
import { validAutoStop, type AutoStop, type ExitMark } from './legs.ts'
import { dec } from './num.ts'

const trailing = { unit: 'ticks', distance: '10', step: '5' } as const
const mark = (auto: AutoStop): ExitMark => ({ leg: 'stopLoss', protection: true, auto })
function move(exit: ExitMark, stop: string, seen: string, long = true, cost = '100') {
  return advanceStop(exit, long, dec(stop), dec(seen), dec('1'), dec(cost))
}

it.each([
  [true, '93', '110', '98', '120', '103'],
  [false, '107', '90', '102', '80', '97'],
] as const)('ATAS 每走十跳移动五跳，多仓 %s', (long, stop, first, a, second, b) => {
  const start = move(mark({ trailing }), stop, '100', long)!
  expect(start.exit.trailFrom).toEqual({ price: '100', stop })
  const one = move(start.exit, stop, first, long)!
  expect(one.stopPrice).toBe(a)
  expect(move(one.exit, a, second, long, '108')?.stopPrice).toBe(b)
  expect(move(one.exit, b, first, long)).toBeNull()
})

it('步长可以超过门槛，取离现价至少一跳的最大完整步数', () => {
  const exit = mark({ trailing: { ...trailing, step: '17' } })
  expect(move(exit, '93', '110')?.stopPrice).toBe('93')
  expect(move(exit, '93', '120')?.stopPrice).toBe('110')
  expect(move(exit, '107', '80', false)?.stopPrice).toBe('90')
})

it('百分比相对起点向下取整，非零距离至少一跳', () => {
  const exit = mark({ trailing: { unit: 'percent', distance: '2.9', step: '0.4' } })
  expect(move(exit, '93', '110')?.stopPrice).toBe('98')
})

it('保本只执行一次，均价向不亏的一侧取整，同时开启时取更紧的止损', () => {
  const breakeven = { unit: 'percent', after: '5', offset: '1' } as const
  const first = move(mark({ trailing, breakeven }), '93', '111', true, '100.1')!
  expect(first.stopPrice).toBe('102')
  expect(first.exit.breakevenDone).toBe(true)
  expect(move(first.exit, '102', '112', true, '105')).toBeNull()
  expect(move(mark({ breakeven }), '107', '94', false, '100.1')?.stopPrice).toBe('99')
  expect(move(mark({ breakeven }), '104', '110')).toMatchObject({ stopPrice: '104', exit: { breakevenDone: true } })
})

it('观察中或场所拒绝后不推进状态', () => {
  expect(move({ ...mark({ trailing }), watching: true }, '93', '120')).toBeNull()
  expect(move({ ...mark({ trailing }), fault: '拒绝' }, '93', '120')).toBeNull()
})

it('距离和步长均为正，保本偏移可为零但小于门槛', () => {
  expect(validAutoStop({ trailing: { ...trailing, step: '11' } })).toBe(true)
  for (const step of ['0', '0.2', '-1']) expect(validAutoStop({ trailing: { ...trailing, step } })).toBe(false)
  for (const offset of ['0', '0.4'])
    expect(validAutoStop({ breakeven: { unit: 'percent', after: '0.5', offset } })).toBe(true)
  for (const offset of ['0.5', '1'])
    expect(validAutoStop({ breakeven: { unit: 'percent', after: '0.5', offset } })).toBe(false)
  expect(validAutoStop({ trailing: { ...trailing, unit: 'percent', step: '100' } })).toBe(false)
})
