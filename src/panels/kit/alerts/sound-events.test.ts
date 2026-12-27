// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  allowsSound,
  decodeSoundEvents,
  DEFAULT_SOUND_EVENTS,
  eventOn,
  eventSound,
  sameSoundEvents,
  SOUND_EVENTS,
} from './sound-events'

// 按事件分的提示音（#744）：事件表、存储读回来的解码、实际响哪个音。

describe('按事件分的提示音', () => {
  it('事件表：设置里出行的是价格提醒、Smart Tape 提醒、数据源连上与断开、本机服务连上与断开、模拟盘强平；订单类登记了但等交易接入', () => {
    expect(SOUND_EVENTS.filter((event) => !event.pending).map((event) => event.id)).toEqual([
      'priceAlert',
      'tape',
      'sourceUp',
      'sourceDown',
      'serviceUp',
      'serviceDown',
      'liquidation',
    ])
    expect(SOUND_EVENTS.filter((event) => event.pending).map((event) => event.id)).toEqual([
      'orderPlaced',
      'orderFilled',
      'orderCancelled',
      'orderRejected',
    ])
    // 等交易接入的不响，哪怕存的是开着。
    expect(eventOn('orderFilled', DEFAULT_SOUND_EVENTS)).toBe(false)
    expect(eventOn('sourceDown', DEFAULT_SOUND_EVENTS)).toBe(true)
  })

  it('默认都开着，断线是紧急警告、恢复是确认；坏值与认不出的项用默认，「按自己的」只给 Smart Tape 提醒', () => {
    expect(DEFAULT_SOUND_EVENTS.sourceDown).toEqual({ on: true, sound: 'urgent' })
    expect(DEFAULT_SOUND_EVENTS.sourceUp).toEqual({ on: true, sound: 'confirm' })
    expect(DEFAULT_SOUND_EVENTS.serviceUp).toEqual({ on: true, sound: 'confirm' })
    const decoded = decodeSoundEvents({
      sourceDown: { on: false, sound: 'alert' },
      priceAlert: { sound: 'own' },
      tape: { sound: 'whistle' },
      bogus: { on: false },
    })
    expect(decoded.sourceDown).toEqual({ on: false, sound: 'alert' })
    expect(decoded.priceAlert).toEqual({ on: true, sound: 'alert' })
    expect(decoded.tape).toEqual({ on: true, sound: 'own' })
    expect(Object.keys(decoded)).toEqual(SOUND_EVENTS.map((event) => event.id))
    expect(decodeSoundEvents('nope')).toEqual(DEFAULT_SOUND_EVENTS)
    expect([allowsSound('tape', 'own'), allowsSound('sourceDown', 'own')]).toEqual([true, false])
    expect(sameSoundEvents(decodeSoundEvents(null), DEFAULT_SOUND_EVENTS)).toBe(true)
    expect(sameSoundEvents(decoded, DEFAULT_SOUND_EVENTS)).toBe(false)
  })

  it('实际响的音：选了哪个响哪个；「按自己的」用触发处给的音高，没给（试听）用轻提醒中音', () => {
    expect(eventSound('tape', { on: true, sound: 'own' }, 'tick-high')).toBe('tick-high')
    expect(eventSound('tape', { on: true, sound: 'own' })).toBe('tick-mid')
    expect(eventSound('tape', { on: true, sound: 'alert' }, 'tick-high')).toBe('alert')
  })
})
