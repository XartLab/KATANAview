// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  alertChoice,
  allowsSound,
  decodeSoundEvents,
  DEFAULT_SOUND_EVENTS,
  eventOn,
  eventSound,
  sameSoundEvents,
  SOUND_EVENTS,
} from './sound-events'
import { BUILTIN_CLIPS } from './sound-clips'
import { SAMPLE_SETS } from './alert-sound'

// 按事件分的提示音（#744）：事件表、存储读回来的解码、实际响哪个音。

describe('按事件分的提示音', () => {
  it('事件表：提醒、订单、连接三组；默认都开着', () => {
    const of = (group: string) => SOUND_EVENTS.filter((event) => event.group === group).map((event) => event.id)
    expect(of('alert')).toEqual(['priceAlert', 'tape'])
    expect(of('order')).toEqual([
      'orderPlaced',
      'orderFilled',
      'orderPartial',
      'orderStopFilled',
      'orderCancelled',
      'orderModified',
      'orderRejected',
      'liquidation',
    ])
    expect(of('connection')).toEqual(['sourceUp', 'sourceDown', 'serviceUp', 'serviceDown', 'accountUp', 'accountDown'])
    expect(SOUND_EVENTS.every((event) => eventOn(event.id, DEFAULT_SOUND_EVENTS))).toBe(true)
  })

  it('单条提醒选的声音盖在设置上；没选、认不出、这台电脑上没有我的音频时照设置', () => {
    const base = { on: true, sound: 'metal' } as const
    expect(alertChoice(base, 'jazz').sound).toBe('jazz')
    expect([undefined, 'harp', 'mine', 'follow'].map((sound) => alertChoice(base, sound).sound)).toEqual(
      Array(4).fill('metal'),
    )
  })

  it('默认都开着、跟随套装；坏值与认不出的项用默认', () => {
    expect(DEFAULT_SOUND_EVENTS.sourceDown).toEqual({ on: true, sound: 'follow' })
    const decoded = decodeSoundEvents({
      sourceDown: { on: false, sound: 'alert' },
      tape: { sound: 'whistle' },
      priceAlert: { sound: 'mine' },
      bogus: { on: false },
    })
    expect(decoded.sourceDown).toEqual({ on: false, sound: 'alert' })
    expect(decoded.tape).toEqual({ on: true, sound: 'follow' })
    // 选了「我的音频」却没记着文件：跟随套装。
    expect(decoded.priceAlert).toEqual({ on: true, sound: 'follow' })
    expect(Object.keys(decoded)).toEqual(SOUND_EVENTS.map((event) => event.id))
    expect(decodeSoundEvents('nope')).toEqual(DEFAULT_SOUND_EVENTS)
    expect([allowsSound('jazz'), allowsSound('own')]).toEqual([true, false])
    expect(sameSoundEvents(decodeSoundEvents(null), DEFAULT_SOUND_EVENTS)).toBe(true)
    expect(sameSoundEvents(decoded, DEFAULT_SOUND_EVENTS)).toBe(false)
  })

  it('以前存的设置升级：没改过的默认音换成跟随套装；单独选过的经典音、关掉的事件原样留着', () => {
    // 以前的版本把全部事件的默认值都写进存储。
    const old = {
      priceAlert: { on: true, sound: 'alert' },
      tape: { on: false, sound: 'own' },
      sourceUp: { on: true, sound: 'alert' },
      sourceDown: { on: true, sound: 'urgent' },
      serviceUp: { on: true, sound: 'confirm' },
      serviceDown: { on: true, sound: 'tick-low' },
      orderPlaced: { on: true, sound: 'tick-mid' },
    }
    const next = decodeSoundEvents(old)
    expect(Object.fromEntries(Object.keys(old).map((id) => [id, next[id as keyof typeof next]]))).toEqual({
      priceAlert: { on: true, sound: 'follow' },
      tape: { on: false, sound: 'follow' },
      sourceUp: { on: true, sound: 'alert' },
      sourceDown: { on: true, sound: 'follow' },
      serviceUp: { on: true, sound: 'follow' },
      serviceDown: { on: true, sound: 'tick-low' },
      orderPlaced: { on: true, sound: 'follow' },
    })
    // 再读一次结果不变。
    expect(decodeSoundEvents(next)).toEqual(next)
  })

  it('实际响什么：跟随套装用选的那套的录音，经典套是现合成的；单独换过的不跟套装走', () => {
    const follow = { on: true, sound: 'follow' } as const
    expect(eventSound('priceAlert', follow, 'wood')).toEqual({
      clip: 'wood-price',
      rate: 1,
      key: 'priceAlert',
      fallback: 'alert',
    })
    expect(eventSound('orderPlaced', follow, 'jazz')).toMatchObject({ clip: 'jazz-placed', fallback: 'tick-mid' })
    expect(eventSound('priceAlert', follow, 'classic')).toBe('alert')
    for (const set of ['wood', 'metal'] as const) {
      expect(eventSound('priceAlert', { on: true, sound: 'neon' }, set)).toMatchObject({ clip: 'neon-price' })
      expect(eventSound('priceAlert', { on: true, sound: 'classic' }, set)).toBe('alert')
      expect(eventSound('priceAlert', { on: true, sound: 'urgent' }, set)).toBe('urgent')
    }
    // 断开的两个事件换了哪段录音都算同一个声音（冷却认同一个名字）。
    expect(eventSound('serviceDown', follow, 'wood')).toMatchObject({ key: 'down' })
    expect(eventSound('sourceDown', { on: true, sound: 'metal' }, 'wood')).toMatchObject({ key: 'down' })
  })

  it('磁带提醒的三个音高是同一段录音变速；经典套与单独选的经典音照旧', () => {
    const follow = { on: true, sound: 'follow' } as const
    const rates = (['tick-low', 'tick-mid', 'tick-high'] as const).map((own) =>
      eventSound('tape', follow, 'metal', own),
    )
    expect(rates.map((sound) => typeof sound !== 'string' && sound.clip)).toEqual(Array(3).fill('metal-tape'))
    expect(rates.map((sound) => typeof sound !== 'string' && Number(sound.rate.toFixed(3)))).toEqual([0.794, 1, 1.189])
    expect(rates.map((sound) => typeof sound !== 'string' && sound.fallback)).toEqual([
      'tick-low',
      'tick-mid',
      'tick-high',
    ])
    expect(eventSound('tape', follow, 'classic', 'tick-high')).toBe('tick-high')
    expect(eventSound('tape', follow, 'classic')).toBe('tick-mid')
    expect(eventSound('tape', { on: true, sound: 'alert' }, 'wood', 'tick-high')).toBe('alert')
  })

  it('五套录音每个事件都有文件', () => {
    const expected = new Set(SAMPLE_SETS.flatMap((set) => SOUND_EVENTS.map((event) => `${set}-${event.file}`)))
    expect([...BUILTIN_CLIPS].sort()).toEqual([...expected].sort())
  })
})
