// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { playSound, type Sound } from './alert-sound'

// 按事件分的提示音（#744）：照 ATAS 的 Sound Settings，每个事件能单独开关、选音（ATAS 知识库 Sound Settings，
// https://help.atas.net/en/support/solutions/articles/72000602471-sound-settings ；这次没有重读原文，事件清单照
// docs/parity/atas-x.md 第 10 节第 14 行的记录：连 / 断服务器与账户、下单、成交、止损成交、撤单、改单、拒单，待核对）。
// ATAS 每个事件配一个 WAV 文件；我们只有现合成的几种音（alert-sound.ts），从里面选。顶栏静音与总音量照旧压过一切：
// 事件开着也要总开关开着才响（playSound 里判）。
// 这张表是纯数据：加事件只加一行。订单类事件先登记，等交易接入（#744 的实现决定）再在设置里出开关。

export type SoundEventId =
  | 'priceAlert'
  | 'tape'
  | 'sourceUp'
  | 'sourceDown'
  | 'serviceUp'
  | 'serviceDown'
  | 'liquidation'
  | 'orderPlaced'
  | 'orderFilled'
  | 'orderCancelled'
  | 'orderRejected'

/** 事件响什么：一种音，或者「按触发处自己的」（磁带提醒每条规则自己选了音高）。 */
export type EventSound = Sound | 'own'

export type SoundEvent = {
  id: SoundEventId
  title: MessageDescriptor
  hint: MessageDescriptor
  /** 默认响什么（照 docs/design/sound.md 的四级：断线是紧急警告，恢复是确认）。 */
  sound: EventSound
  /** 能不能选「按触发处自己的」。 */
  own?: boolean
  /** 等交易接入：先登记，设置里不出开关、不响。 */
  pending?: boolean
}

export const SOUND_EVENTS: readonly SoundEvent[] = [
  {
    id: 'priceAlert',
    title: msg`价格提醒`,
    hint: msg({ message: `价格提醒触发时`, context: 'tooltip' }),
    sound: 'alert',
  },
  {
    id: 'tape',
    title: msg`Smart Tape 提醒`,
    hint: msg({ message: `磁带、成交与强平的提醒命中时`, context: 'tooltip' }),
    sound: 'own',
    own: true,
  },
  {
    id: 'sourceUp',
    title: msg`数据源连上`,
    hint: msg({ message: `断开过的数据源恢复时（第一次连上不响）`, context: 'tooltip' }),
    sound: 'confirm',
  },
  {
    id: 'sourceDown',
    title: msg`数据源断开`,
    hint: msg({ message: `已连接的数据源断开或出错时`, context: 'tooltip' }),
    sound: 'urgent',
  },
  {
    id: 'serviceUp',
    title: msg`本机服务连上`,
    hint: msg({ message: `断开过的本机服务恢复时（第一次连上不响）`, context: 'tooltip' }),
    sound: 'confirm',
  },
  {
    id: 'serviceDown',
    title: msg`本机服务断开`,
    hint: msg({ message: `连着的本机服务断开时`, context: 'tooltip' }),
    sound: 'urgent',
  },
  {
    id: 'liquidation',
    title: msg`模拟盘强平`,
    hint: msg({ message: `模拟盘或回放的仓位被强平时`, context: 'tooltip' }),
    sound: 'urgent',
  },
  {
    id: 'orderPlaced',
    title: msg({ message: '下单', context: '提示音事件' }),
    hint: msg({ message: `委托发出时`, context: 'tooltip' }),
    sound: 'tick-mid',
    pending: true,
  },
  {
    id: 'orderFilled',
    title: msg({ message: '成交', context: '提示音事件' }),
    hint: msg({ message: `委托成交时`, context: 'tooltip' }),
    sound: 'confirm',
    pending: true,
  },
  {
    id: 'orderCancelled',
    title: msg({ message: '撤单', context: '提示音事件' }),
    hint: msg({ message: `委托撤掉时`, context: 'tooltip' }),
    sound: 'tick-low',
    pending: true,
  },
  {
    id: 'orderRejected',
    title: msg({ message: '拒单', context: '提示音事件' }),
    hint: msg({ message: `委托被拒时`, context: 'tooltip' }),
    sound: 'urgent',
    pending: true,
  },
]

/** 选音下拉里的几种音，按急迫度从轻到重。 */
export const EVENT_SOUND_NAMES: readonly (readonly [EventSound, MessageDescriptor])[] = [
  ['own', msg`按提醒自己的音高`],
  ['tick-low', msg`轻提醒 · 低音`],
  ['tick-mid', msg`轻提醒 · 中音`],
  ['tick-high', msg`轻提醒 · 高音`],
  ['confirm', msg`确认`],
  ['alert', msg`提醒`],
  ['urgent', msg`紧急警告`],
]

export type EventChoice = { on: boolean; sound: EventSound }
export type SoundEventPrefs = Record<SoundEventId, EventChoice>

const byId = new Map(SOUND_EVENTS.map((event) => [event.id, event]))
const SOUND_IDS = new Set<string>(EVENT_SOUND_NAMES.map(([id]) => id))

/** 这个事件能不能选这个音（「按自己的」只给能用的事件）。 */
export const allowsSound = (id: SoundEventId, sound: string): sound is EventSound =>
  SOUND_IDS.has(sound) && (sound !== 'own' || byId.get(id)?.own === true)

export const DEFAULT_SOUND_EVENTS: SoundEventPrefs = Object.fromEntries(
  SOUND_EVENTS.map((event) => [event.id, { on: true, sound: event.sound }]),
) as SoundEventPrefs

/** 从存储读回来的逐事件设置：认不出的事件丢掉，缺的、坏的项用默认值。 */
export function decodeSoundEvents(value: unknown): SoundEventPrefs {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, Partial<EventChoice> | undefined>
  const out = { ...DEFAULT_SOUND_EVENTS }
  for (const event of SOUND_EVENTS) {
    const item = raw[event.id]
    if (!item || typeof item !== 'object') continue
    out[event.id] = {
      on: item.on !== false,
      sound: typeof item.sound === 'string' && allowsSound(event.id, item.sound) ? item.sound : event.sound,
    }
  }
  return out
}

export const sameSoundEvents = (a: SoundEventPrefs, b: SoundEventPrefs) =>
  SOUND_EVENTS.every(({ id }) => a[id].on === b[id].on && a[id].sound === b[id].sound)

/** 事件实际响哪个音：选了「按自己的」就用触发处给的，没给用这个事件的默认音（默认是 own 时用轻提醒中音）。 */
export function eventSound(id: SoundEventId, choice: EventChoice, own?: Sound): Sound {
  if (choice.sound !== 'own') return choice.sound
  if (own) return own
  const fallback = byId.get(id)?.sound
  return fallback && fallback !== 'own' ? fallback : 'tick-mid'
}

let events = DEFAULT_SOUND_EVENTS

/** 换逐事件设置（个人偏好变了时由入口调）。 */
export function setSoundEvents(next: SoundEventPrefs): void {
  events = next
}

/** 这个事件现在开着吗（等交易接入的一律不响）。 */
export const eventOn = (id: SoundEventId, prefs: SoundEventPrefs = events) =>
  byId.get(id)?.pending !== true && prefs[id].on

/** 某个事件发生了：开着就按它选的音响一声；总开关、静音在 playSound 里判。own 是触发处自己的音（磁带提醒的音高）。 */
export function playEvent(id: SoundEventId, own?: Sound): void {
  if (!eventOn(id)) return
  playSound(eventSound(id, events[id], own))
}
