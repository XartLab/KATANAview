// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import type { PanelHost } from '../host'
import { confirmNeeded, confirmThen, needsConfirm, notionalOf, positionNotional } from './confirm-rule'

const hostWith = (confirmAbove: string, positions: object[] = []) =>
  ({
    store: { get: () => ({ prefs: { confirmAbove } }) },
    execution: { positions: () => positions },
  }) as unknown as PanelHost

describe('确认门槛', () => {
  it('空着、0、不是数：不确认（默认直接下单）', () => {
    expect(confirmNeeded('', dec('1000000'))).toBe(false)
    expect(confirmNeeded('0', dec('1'))).toBe(false)
    expect(confirmNeeded('abc', dec('1'))).toBe(false)
    expect(confirmNeeded(undefined, dec('1'))).toBe(false)
  })
  it('设了 1000：超过才确认，等于不确认；名义价值算不出时确认', () => {
    expect(confirmNeeded('1000', dec('1000.01'))).toBe(true)
    expect(confirmNeeded('1000', dec('1000'))).toBe(false)
    expect(confirmNeeded('1000', null)).toBe(true)
  })
  it('读个人偏好里那一项：图、盘口、平仓都问同一个', () => {
    expect(needsConfirm(hostWith(''), dec('999999'), undefined)).toBe(false)
    expect(needsConfirm(hostWith('500'), dec('501'), undefined)).toBe(true)
    expect(needsConfirm(hostWith('500'), dec('500'), undefined)).toBe(false)
  })
  it('实盘没设门槛时每张都确认，设了按门槛；模拟盘照旧', () => {
    for (const blank of ['', '0', 'abc']) expect(needsConfirm(hostWith(blank), dec('1'), 'live')).toBe(true)
    expect(needsConfirm(hostWith('500'), dec('1'), 'live')).toBe(false)
    expect(needsConfirm(hostWith(''), dec('1'), 'sim')).toBe(false)
  })
})

describe('名义价值', () => {
  it('数量 × 价，空头取绝对值；缺一项是 null', () => {
    expect(notionalOf('-2', '100')?.toFixed()).toBe('200')
    expect(notionalOf('2', null)).toBeNull()
    expect(notionalOf('', '100')).toBeNull()
  })
  it('持仓：数量 × 最新价（没有最新价用均价），反手两倍，没有持仓是 0', () => {
    const row = { instrument: 'X', qty: '3', last: '10', avgPrice: '9' }
    expect(positionNotional(hostWith('', [row]), 'a', 'X')?.toFixed()).toBe('30')
    expect(positionNotional(hostWith('', [{ ...row, last: null }]), 'a', 'X', 2)?.toFixed()).toBe('54')
    expect(positionNotional(hostWith('', []), 'a', 'X')?.toFixed()).toBe('0')
  })
})

describe('confirmThen', () => {
  const request = () => {
    const calls: string[] = []
    return {
      calls,
      value: { side: 'buy' as const, title: 't', lines: ['x'], run: () => calls.push('run') },
    }
  }
  it('门槛空着直接做，不开对话框', () => {
    const { calls, value } = request()
    const opened: string[] = []
    confirmThen(hostWith(''), { openPanelDialog: (name) => opened.push(name) }, dec('99999999'), value, undefined)
    expect(calls).toEqual(['run'])
    expect(opened).toEqual([])
  })
  it('超过门槛开 orderConfirm，不直接做；没超过直接做', () => {
    const { calls, value } = request()
    const opened: string[] = []
    const ctx = { openPanelDialog: (name: string) => opened.push(name) }
    confirmThen(hostWith('100'), ctx, dec('101'), value, undefined)
    expect(opened).toEqual(['orderConfirm'])
    expect(calls).toEqual([])
    confirmThen(hostWith('100'), ctx, dec('100'), value, undefined)
    expect(calls).toEqual(['run'])
  })
})
