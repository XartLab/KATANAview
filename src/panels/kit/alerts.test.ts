// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  MAX_ACTIVE_ALERTS,
  applyAlertAction,
  crossed,
  decodeAlerts,
  dueAlerts,
  findTriggers,
  recordAlerts,
  type AlertAction,
  type AlertBook,
  type PriceAlert,
} from './alerts'

const NOW = Date.UTC(2026, 9, 8, 3)
let n = 0
const newId = () => `a-${++n}`
const apply = (book: AlertBook, action: AlertAction, now = NOW) => applyAlertAction(book, action, now, newId)
const alert = (id: string, patch: Partial<PriceAlert> = {}): PriceAlert => ({
  id,
  symbol: 'X@sim',
  condition: 'above',
  price: 100,
  repeat: 'once',
  expiresAt: null,
  note: '',
  status: 'active',
  createdAt: NOW - 1000,
  armedAt: NOW - 1000,
  triggeredAt: null,
  ...patch,
})
const book = (...alerts: PriceAlert[]): AlertBook => ({ alerts, log: [] })

describe('价格告警', () => {
  it('上穿：从下面碰到或越过；下穿反过来；跳空越过也算，在线同一边不算', () => {
    expect(crossed('above', 100, 99, 100)).toBe(true)
    expect(crossed('above', 100, 95, 120)).toBe(true)
    expect(crossed('above', 100, 100, 101)).toBe(false)
    expect(crossed('above', 100, 101, 99)).toBe(false)
    expect(crossed('below', 100, 101, 100)).toBe(true)
    expect(crossed('below', 100, 130, 80)).toBe(true)
    expect(crossed('below', 100, 99, 98)).toBe(false)
  })

  it('一串新价格：被穿过的生效告警各记一次（来回穿几次也一次），带当时的价；没有前一个价时第一个价不算', () => {
    const alerts = [
      alert('up'),
      alert('down', { condition: 'below', price: 90 }),
      alert('other', { symbol: 'Y@sim' }),
      alert('off', { status: 'stopped' }),
    ]
    const ticks = (...prices: number[]) => prices.map((price, i) => ({ time: NOW + i, price }))
    expect(findTriggers(alerts, 'X@sim', 98, ticks(99, 101, 99, 102))).toEqual([{ id: 'up', at: NOW + 1, last: 101 }])
    expect(findTriggers(alerts, 'X@sim', null, ticks(101, 89))).toEqual([{ id: 'down', at: NOW + 1, last: 89 }])
    expect(findTriggers(alerts, 'X@sim', null, ticks(101))).toEqual([])
  })

  it('生效之前的成交只当起点：生效前穿过的不算，生效那一刻已经在线那一边的要等它再穿过来；到期以后的不看', () => {
    const at = (time: number, price: number) => ({ time, price })
    const armed = alert('a', { armedAt: NOW })
    // 生效前从 98 穿到 101（不算），生效后一直在 101 上面：不触发。
    expect(findTriggers([armed], 'X@sim', 98, [at(NOW - 20, 101), at(NOW + 5, 102)])).toEqual([])
    // 生效后回到下面再穿上来：触发。
    expect(findTriggers([armed], 'X@sim', 98, [at(NOW - 20, 101), at(NOW + 5, 99), at(NOW + 6, 100)])).toEqual([
      { id: 'a', at: NOW + 6, last: 100 },
    ])
    expect(findTriggers([alert('b', { expiresAt: NOW })], 'X@sim', 98, [at(NOW, 101)])).toEqual([])
  })

  it('记进结果：一次的变成已触发，每次的还生效；都进记录（新的在前）；到期的变成已过期', () => {
    const start = book(alert('once'), alert('every', { repeat: 'every' }), alert('late', { expiresAt: NOW }))
    const next = recordAlerts(
      start,
      [
        { id: 'once', at: NOW, last: 101 },
        { id: 'every', at: NOW, last: 102 },
      ],
      dueAlerts(start.alerts, NOW),
      newId,
    )
    expect(next.alerts.map((item) => [item.id, item.status, item.triggeredAt])).toEqual([
      ['once', 'triggered', NOW],
      ['every', 'active', NOW],
      ['late', 'expired', null],
    ])
    expect(next.log.map((item) => [item.alert, item.last])).toEqual([
      ['every', 102],
      ['once', 101],
    ])
    expect(recordAlerts(start, [], [], newId)).toBe(start)
  })

  it('新建：品种、条件、价格都要有', () => {
    expect(apply(book(), { type: 'create', symbol: 'X@sim', price: 1 } as unknown as AlertAction).result.ok).toBe(false)
    expect(apply(book(), { type: 'create', condition: 'above', price: 1 } as unknown as AlertAction).result.ok).toBe(
      false,
    )
    expect(
      apply(book(), { type: 'create', symbol: 'X@sim', condition: 'above' } as unknown as AlertAction).result.ok,
    ).toBe(false)
  })

  it('编辑、恢复重新从这一刻起看', () => {
    const start = book(alert('a', { status: 'stopped' }))
    expect(apply(start, { type: 'resume', id: 'a' }, NOW + 50).book.alerts[0].armedAt).toBe(NOW + 50)
    expect(apply(start, { type: 'edit', id: 'a', patch: { price: 110 } }, NOW + 60).book.alerts[0].armedAt).toBe(
      NOW + 60,
    )
  })

  it('新建：默认一次、不过期；价格、到期时间不对的不收；同时生效最多 50 条', () => {
    const created = apply(book(), { type: 'create', symbol: ' X@sim ', condition: 'below', price: 95, note: ' 支撑 ' })
    expect(created.result).toEqual({ ok: true, id: created.book.alerts[0].id })
    expect(created.book.alerts[0]).toMatchObject({
      symbol: 'X@sim',
      condition: 'below',
      price: 95,
      repeat: 'once',
      expiresAt: null,
      note: '支撑',
      status: 'active',
      createdAt: NOW,
      armedAt: NOW,
    })
    expect(apply(book(), { type: 'create', symbol: 'X@sim', condition: 'above', price: 0 }).result).toEqual({
      ok: false,
      message: '要有品种、条件（上穿或下穿）和大于 0 的价格',
    })
    expect(
      apply(book(), { type: 'create', symbol: 'X@sim', condition: 'above', price: 1, expiresAt: NOW - 1 }).result,
    ).toEqual({ ok: false, message: '到期时间要在现在之后' })
    const full = book(...Array.from({ length: MAX_ACTIVE_ALERTS }, (_, i) => alert(`f${i}`)))
    expect(apply(full, { type: 'create', symbol: 'X@sim', condition: 'above', price: 1 }).result.ok).toBe(false)
  })

  it('停止、恢复、编辑（改过的重新生效）、删除；过了到期时间的恢复不了', () => {
    const start = book(
      alert('a'),
      alert('b', { status: 'triggered' }),
      alert('c', { status: 'expired', expiresAt: NOW - 5 }),
    )
    expect(apply(start, { type: 'stop', id: 'a' }).book.alerts[0].status).toBe('stopped')
    expect(apply(start, { type: 'resume', id: 'b' }).book.alerts[1].status).toBe('active')
    expect(apply(start, { type: 'resume', id: 'c' }).result).toEqual({
      ok: false,
      message: '已经过了到期时间，先改一个新的到期时间',
    })
    expect(apply(start, { type: 'edit', id: 'c', patch: { price: 120 } }).result.ok).toBe(false)
    const edited = apply(start, { type: 'edit', id: 'c', patch: { price: 120, expiresAt: null } }).book.alerts[2]
    expect(edited).toMatchObject({ price: 120, expiresAt: null, status: 'active' })
    expect(apply(start, { type: 'delete', id: 'b' }).book.alerts.map((item) => item.id)).toEqual(['a', 'c'])
    expect(apply(start, { type: 'delete', id: 'zz' }).result).toEqual({ ok: false, message: '告警不存在' })
  })

  it('读存档：字段不对的丢掉', () => {
    expect(decodeAlerts(null)).toEqual({ alerts: [], log: [] })
    const decoded = decodeAlerts({
      alerts: [
        alert('ok', { note: 'n' }),
        { ...alert('bad'), price: -1 },
        { ...alert('bad2'), condition: 'sideways' },
        alert('ok'),
      ],
      log: [
        { id: 'l', alert: 'ok', symbol: 'X@sim', condition: 'above', price: 100, at: NOW, last: 101 },
        { id: 'l2' },
      ],
    })
    expect(decoded.alerts.map((item) => item.id)).toEqual(['ok'])
    expect(decoded.log.map((item) => item.id)).toEqual(['l'])
  })
})
