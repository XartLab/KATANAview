// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  MAX_ACTIVE_ALERTS,
  applyAlertAction,
  createWatch,
  crossed,
  decodeAlerts,
  dueAlerts,
  findTriggers,
  recordAlerts,
  type AlertAction,
  type AlertBook,
  type PriceAlert,
} from './index.ts'

const NOW = Date.UTC(2026, 9, 8, 3)
let n = 0
const newId = () => `a-${++n}`
/** 失败原因是个消息描述符（包不翻译，应用里才翻）：按 id 认，中文源文也得在。 */
const failed = (id: string) => expect.objectContaining({ id, message: expect.stringMatching(/\p{Script=Han}/u) })
const apply = (book: AlertBook, action: AlertAction, now = NOW) => applyAlertAction(book, action, now, newId)
const alert = (id: string, patch: Partial<PriceAlert> = {}): PriceAlert => ({
  id,
  symbol: 'X.SIM',
  condition: 'above',
  price: 100,
  upper: null,
  window: null,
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
/** 已经看过一个价 last 的判定状态。 */
const from = (last: number) => ({ ...createWatch(), last })
/** 一串价格一批一批喂进去（每个价一批），记下每批触发了谁。 */
function feed(alerts: PriceAlert[], prices: number[], step = 1000) {
  const watch = createWatch()
  return prices.map((price, i) =>
    findTriggers(alerts, 'X.SIM', watch, [{ time: NOW + i * step, price }])
      .map((hit) => hit.id)
      .join(','),
  )
}

describe('价格提醒', () => {
  it('上穿：从下面碰到或越过；下穿反过来；跳空越过也算，在线同一边不算', () => {
    expect(crossed('above', 100, 99, 100)).toBe(true)
    expect(crossed('above', 100, 95, 120)).toBe(true)
    expect(crossed('above', 100, 100, 101)).toBe(false)
    expect(crossed('above', 100, 101, 99)).toBe(false)
    expect(crossed('below', 100, 101, 100)).toBe(true)
    expect(crossed('below', 100, 130, 80)).toBe(true)
    expect(crossed('below', 100, 99, 98)).toBe(false)
  })

  it('一串新价格：被穿过的生效提醒各记一次（来回穿几次也一次），带当时的价；没有前一个价时第一个价不算', () => {
    const alerts = [
      alert('up'),
      alert('down', { condition: 'below', price: 90 }),
      alert('other', { symbol: 'Y.SIM' }),
      alert('off', { status: 'stopped' }),
    ]
    const ticks = (...prices: number[]) => prices.map((price, i) => ({ time: NOW + i, price }))
    expect(findTriggers(alerts, 'X.SIM', from(98), ticks(99, 101, 99, 102))).toEqual([
      { id: 'up', at: NOW + 1, last: 101 },
    ])
    expect(findTriggers(alerts, 'X.SIM', createWatch(), ticks(101, 89))).toEqual([
      { id: 'down', at: NOW + 1, last: 89 },
    ])
    expect(findTriggers(alerts, 'X.SIM', createWatch(), ticks(101))).toEqual([])
  })

  it('生效之前的成交只当起点：生效前穿过的不算，生效那一刻已经在线那一边的要等它再穿过来；到期以后的不看', () => {
    const at = (time: number, price: number) => ({ time, price })
    const armed = alert('a', { armedAt: NOW })
    // 生效前从 98 穿到 101（不算），生效后一直在 101 上面：不触发。
    expect(findTriggers([armed], 'X.SIM', from(98), [at(NOW - 20, 101), at(NOW + 5, 102)])).toEqual([])
    // 生效后回到下面再穿上来：触发。
    expect(findTriggers([armed], 'X.SIM', from(98), [at(NOW - 20, 101), at(NOW + 5, 99), at(NOW + 6, 100)])).toEqual([
      { id: 'a', at: NOW + 6, last: 100 },
    ])
    expect(findTriggers([alert('b', { expiresAt: NOW })], 'X.SIM', from(98), [at(NOW, 101)])).toEqual([])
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
    expect(apply(book(), { type: 'create', symbol: 'X.SIM', price: 1 } as unknown as AlertAction).result.ok).toBe(false)
    expect(apply(book(), { type: 'create', condition: 'above', price: 1 } as unknown as AlertAction).result.ok).toBe(
      false,
    )
    expect(
      apply(book(), { type: 'create', symbol: 'X.SIM', condition: 'above' } as unknown as AlertAction).result.ok,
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
    const created = apply(book(), { type: 'create', symbol: ' X.SIM ', condition: 'below', price: 95, note: ' 支撑 ' })
    expect(created.result).toEqual({ ok: true, id: created.book.alerts[0].id })
    expect(created.book.alerts[0]).toMatchObject({
      symbol: 'X.SIM',
      condition: 'below',
      price: 95,
      repeat: 'once',
      expiresAt: null,
      note: '支撑',
      status: 'active',
      createdAt: NOW,
      armedAt: NOW,
    })
    expect(apply(book(), { type: 'create', symbol: 'X.SIM', condition: 'above', price: 0 }).result).toEqual({
      ok: false,
      message: failed('alerts.rule.priceBelowZero'),
    })
    expect(
      apply(book(), { type: 'create', symbol: 'X.SIM', condition: 'above', price: 1, expiresAt: NOW - 1 }).result,
    ).toEqual({ ok: false, message: failed('alerts.draft.expiryPast') })
    const full = book(...Array.from({ length: MAX_ACTIVE_ALERTS }, (_, i) => alert(`f${i}`)))
    expect(apply(full, { type: 'create', symbol: 'X.SIM', condition: 'above', price: 1 }).result).toEqual({
      ok: false,
      message: {
        id: 'alerts.action.tooManyActive',
        message: expect.stringContaining('{max}'),
        values: { max: MAX_ACTIVE_ALERTS },
      },
    })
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
      message: failed('alerts.action.expiredResume'),
    })
    expect(apply(start, { type: 'edit', id: 'c', patch: { price: 120 } }).result.ok).toBe(false)
    const edited = apply(start, { type: 'edit', id: 'c', patch: { price: 120, expiresAt: null } }).book.alerts[2]
    expect(edited).toMatchObject({ price: 120, expiresAt: null, status: 'active' })
    expect(apply(start, { type: 'delete', id: 'b' }).book.alerts.map((item) => item.id)).toEqual(['a', 'c'])
    expect(apply(start, { type: 'delete', id: 'zz' }).result).toEqual({
      ok: false,
      message: failed('alerts.action.notFound'),
    })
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
        { id: 'l', alert: 'ok', symbol: 'X.SIM', condition: 'above', price: 100, at: NOW, last: 101 },
        { id: 'l3', alert: 'ok', symbol: 'X.SIM', condition: 'enter', price: 100, at: NOW, last: 101 },
        { id: 'l2' },
      ],
    })
    expect(decoded.alerts.map((item) => item.id)).toEqual(['ok'])
    expect(decoded.log.map((item) => item.id)).toEqual(['l'])
  })

  it('穿越：哪个方向穿过都算；高于、低于是状态：生效时已经成立就触发（一次的触发完就停）', () => {
    expect(feed([alert('x', { condition: 'cross', repeat: 'every' })], [98, 101, 99, 99, 102])).toEqual([
      '',
      'x',
      'x',
      '',
      'x',
    ])
    expect(feed([alert('g', { condition: 'greater' })], [101])).toEqual(['g'])
    expect(feed([alert('l', { condition: 'less' })], [101, 100, 99])).toEqual(['', '', 'l'])
  })

  it('状态类的「每次」：每次由不成立变成立触发；「每分钟」：成立期间离上次触发满一分钟再触发', () => {
    expect(feed([alert('g', { condition: 'greater', repeat: 'every' })], [101, 102, 99, 101])).toEqual([
      'g',
      '',
      '',
      'g',
    ])
    // 每分钟：上次触发记在告警上（recordAlerts 写的 triggeredAt），30 秒一个价。
    const minute = alert('m', { condition: 'greater', repeat: 'minute', triggeredAt: NOW })
    expect(feed([minute], [101, 101, 101], 30_000)).toEqual(['', '', 'm'])
    // 改过（生效时刻在上次触发之后）就不算冷却。
    expect(feed([{ ...minute, triggeredAt: NOW - 1000, armedAt: NOW }], [101])).toEqual(['m'])
  })

  it('通道：进入、离开是一下子的事；在通道内、外是状态；碰到边算在通道内', () => {
    const channel = { price: 100, upper: 110, repeat: 'every' as const }
    expect(feed([alert('in', { ...channel, condition: 'enter' })], [95, 100, 105, 111, 108])).toEqual([
      '',
      'in',
      '',
      '',
      'in',
    ])
    expect(feed([alert('out', { ...channel, condition: 'exit' })], [105, 110, 110.5, 99])).toEqual(['', '', 'out', ''])
    expect(feed([alert('i', { ...channel, condition: 'inside' })], [99, 110, 105, 120])).toEqual(['', 'i', '', ''])
    expect(feed([alert('o', { ...channel, condition: 'outside', repeat: 'once' })], [105, 120])).toEqual(['', 'o'])
  })

  it('上涨、下跌：窗口内比最低涨了 / 比最高跌了这么多；窗口外的价不算；百分比按最低 / 最高算', () => {
    const minute = 60_000
    const up = alert('u', { condition: 'up', price: 5, window: minute })
    // 一秒一个价：1000 → 1004 → 1005 涨够 5。
    expect(feed([up], [1000, 1004, 1005])).toEqual(['', '', 'u'])
    // 两分钟一个价：上一个价已经出了一分钟的窗口，每次都只跟自己比。
    expect(feed([up], [1000, 1005, 1010], 2 * minute)).toEqual(['', '', ''])
    const downPct = alert('d', { condition: 'downPct', price: 2, window: minute })
    expect(feed([downPct], [100, 99, 98])).toEqual(['', '', 'd'])
    const upPct = alert('p', { condition: 'upPct', price: 10, window: 5 * minute })
    expect(feed([upPct], [200, 100, 109, 110])).toEqual(['', '', '', 'p'])
  })

  it('移动类的窗口不在盯的清单里（存档被改过）：不触发也不崩', () => {
    const odd = alert('x', { condition: 'up', price: 5, window: 7_000 })
    expect(feed([odd], [1000, 1010, 1020])).toEqual(['', '', ''])
    expect(feed([{ ...odd, condition: 'downPct' }], [100, 90, 80])).toEqual(['', '', ''])
  })

  it('新建：通道要上沿高过下沿，移动类要窗口，百分比小于 100；用不上的字段不存', () => {
    const create = (draft: Partial<AlertAction & { type: 'create' }>) =>
      apply(book(), { type: 'create', symbol: 'X.SIM', price: 100, ...draft } as AlertAction)
    expect(create({ condition: 'enter', upper: 90 }).result).toEqual({
      ok: false,
      message: failed('alerts.rule.upperBelowLower'),
    })
    expect(create({ condition: 'up' }).result.ok).toBe(false)
    expect(create({ condition: 'upPct', window: 60_000 }).result).toEqual({
      ok: false,
      message: failed('alerts.rule.percentTooBig'),
    })
    expect(create({ condition: 'up', window: 60_000, upper: 120 }).book.alerts[0]).toMatchObject({
      condition: 'up',
      upper: null,
      window: 60_000,
    })
    expect(create({ condition: 'above', upper: 120, window: 60_000 }).book.alerts[0]).toMatchObject({
      upper: null,
      window: null,
    })
    // 编辑时条件换了类：跟原来的字段合起来校验。
    const channel = create({ condition: 'inside', upper: 120 }).book
    const id = channel.alerts[0].id
    expect(apply(channel, { type: 'edit', id, patch: { upper: 90 } }).result.ok).toBe(false)
    expect(apply(channel, { type: 'edit', id, patch: { condition: 'above' } }).book.alerts[0]).toMatchObject({
      condition: 'above',
      upper: null,
    })
  })
})

describe('单条提醒的提示音', () => {
  it('建、改、清掉、读存档、触发记录都带着；旧数据没有这个字段照读', () => {
    const made = apply(book(), { type: 'create', symbol: 'X.SIM', condition: 'above', price: 95, sound: 'jazz' })
    const [created] = made.book.alerts
    expect(created.sound).toBe('jazz')
    expect(decodeAlerts(made.book).alerts[0].sound).toBe('jazz')
    const fired = recordAlerts(made.book, [{ id: created.id, at: NOW, last: 96 }], [], newId)
    expect(decodeAlerts(fired).log[0].sound).toBe('jazz')
    const noted = apply(made.book, { type: 'edit', id: created.id, patch: { note: '支撑' } })
    expect(noted.book.alerts[0].sound).toBe('jazz')
    const cleared = apply(made.book, { type: 'edit', id: created.id, patch: { sound: '' } })
    expect('sound' in cleared.book.alerts[0]).toBe(false)
    expect('sound' in decodeAlerts(cleared.book).alerts[0]).toBe(false)
  })
})
