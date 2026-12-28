// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import {
  PITCHES,
  playSound,
  soundSet,
  SOUND_SETS,
  type Pitch,
  type Playable,
  type Sound,
  type SoundSetId,
} from './alert-sound'
import { clipMissing, loadClip, myClip } from './sound-clips'

// 按事件分的提示音（#744）：照 ATAS 的 Sound Settings，每个事件能单独开关、选音（ATAS 知识库 Sound Settings，
// https://help.atas.net/en/support/solutions/articles/72000602471-sound-settings ；这次没有重读原文，事件清单照
// docs/parity/atas-x.md 第 10 节第 14 行的记录：连 / 断服务器与账户、下单、成交、止损成交、撤单、改单、拒单，待核对）。
// ATAS 每个事件配一个 WAV 文件，TradingView 能给提醒选音、传自己的声音。这里每个事件默认跟着选的套装（alert-sound.ts 的 SOUND_SETS），
// 也能单独换成别的套里这个事件的声音或自己的音频（用户 2026-12-28 定）。顶栏静音与总音量照旧压过一切：
// 事件开着也要总开关开着才响（playSound 里判）。
// 这张表是纯数据：加事件只加一行。订单类事件先登记，等交易接入（#744 的实现决定）再在设置里出开关。

export type SoundEventId =
  | 'priceAlert'
  | 'tape'
  | 'sourceUp'
  | 'sourceDown'
  | 'serviceUp'
  | 'serviceDown'
  | 'orderPlaced'
  | 'orderFilled'
  | 'orderCancelled'
  | 'orderRejected'

/**
 * 事件响什么：跟随套装、某一套里这个事件的声音、我的音频；另外还认以前按事件单独选过的经典音（`alert`、`tick-high` 这些），
 * 只有原来选过的人才会有。
 */
export type EventSound = 'follow' | SoundSetId | 'mine' | Sound

export type SoundEvent = {
  id: SoundEventId
  title: MessageDescriptor
  hint: MessageDescriptor
  /** 经典套里响什么（照 docs/design/sound.md 的四级：断线是紧急警告，恢复是确认）；own 是按触发处给的音高。 */
  classic: Sound | 'own'
  /** 内置录音文件名里的事件名。 */
  file: string
  /** 等交易接入：先登记，设置里不出开关、不响。 */
  pending?: boolean
}

export const SOUND_EVENTS: readonly SoundEvent[] = [
  {
    id: 'priceAlert',
    title: msg`价格提醒`,
    hint: msg({ message: `价格提醒触发时`, context: 'tooltip' }),
    classic: 'alert',
    file: 'price',
  },
  {
    id: 'tape',
    title: msg`Smart Tape 提醒`,
    hint: msg({ message: `磁带、成交与强平的提醒命中时`, context: 'tooltip' }),
    classic: 'own',
    file: 'tape',
  },
  {
    id: 'sourceUp',
    title: msg`数据源连上`,
    hint: msg({ message: `断开过的数据源恢复时（第一次连上不响）`, context: 'tooltip' }),
    classic: 'confirm',
    file: 'sourceUp',
  },
  {
    id: 'sourceDown',
    title: msg`数据源断开`,
    hint: msg({ message: `已连接的数据源断开或出错时`, context: 'tooltip' }),
    classic: 'urgent',
    file: 'sourceDown',
  },
  {
    id: 'serviceUp',
    title: msg`本机服务连上`,
    hint: msg({ message: `断开过的本机服务恢复时（第一次连上不响）`, context: 'tooltip' }),
    classic: 'confirm',
    file: 'serviceUp',
  },
  {
    id: 'serviceDown',
    title: msg`本机服务断开`,
    hint: msg({ message: `连着的本机服务断开时`, context: 'tooltip' }),
    classic: 'urgent',
    file: 'serviceDown',
  },
  {
    id: 'orderPlaced',
    title: msg({ message: '下单', context: '提示音事件' }),
    hint: msg({ message: `委托发出时`, context: 'tooltip' }),
    classic: 'tick-mid',
    file: 'placed',
    pending: true,
  },
  {
    id: 'orderFilled',
    title: msg({ message: '成交', context: '提示音事件' }),
    hint: msg({ message: `委托成交时`, context: 'tooltip' }),
    classic: 'confirm',
    file: 'filled',
    pending: true,
  },
  {
    id: 'orderCancelled',
    title: msg({ message: '撤单', context: '提示音事件' }),
    hint: msg({ message: `委托撤掉时`, context: 'tooltip' }),
    classic: 'tick-low',
    file: 'cancelled',
    pending: true,
  },
  {
    id: 'orderRejected',
    title: msg({ message: '拒单', context: '提示音事件' }),
    hint: msg({ message: `委托被拒时`, context: 'tooltip' }),
    classic: 'urgent',
    file: 'rejected',
    pending: true,
  },
]

/** 原来单独选过的经典音在下拉里叫什么。 */
export const CLASSIC_SOUND_NAMES: readonly (readonly [Sound, MessageDescriptor])[] = [
  ['tick-low', msg`轻提醒 · 低音`],
  ['tick-mid', msg`轻提醒 · 中音`],
  ['tick-high', msg`轻提醒 · 高音`],
  ['confirm', msg`确认`],
  ['alert', msg`提醒`],
  ['urgent', msg`紧急警告`],
]

export type EventChoice = {
  on: boolean
  sound: EventSound
  /** 为这个事件导入过的自己的音频（字节在本机，见 my-sounds.ts）；rev 每换一次文件变一次。 */
  file?: { name: string; rev: number }
}
export type SoundEventPrefs = Record<SoundEventId, EventChoice>

const byId = new Map(SOUND_EVENTS.map((event) => [event.id, event]))
const SOUND_IDS = new Set<string>([
  'follow',
  'mine',
  ...SOUND_SETS.map(([id]) => id),
  ...CLASSIC_SOUND_NAMES.map(([id]) => id),
])

export const allowsSound = (sound: string): sound is EventSound => SOUND_IDS.has(sound)

export const DEFAULT_SOUND_EVENTS: SoundEventPrefs = Object.fromEntries(
  SOUND_EVENTS.map((event) => [event.id, { on: true, sound: 'follow' }]),
) as SoundEventPrefs

function decodeFile(value: unknown): EventChoice['file'] {
  const file = value as Partial<NonNullable<EventChoice['file']>> | null | undefined
  return typeof file?.name === 'string' && typeof file.rev === 'number' && Number.isFinite(file.rev)
    ? { name: file.name.slice(0, 120), rev: file.rev }
    : undefined
}

/**
 * 从存储读回来的逐事件设置：认不出的事件丢掉，缺的、坏的项用跟随套装。
 * 以前的版本把每个事件的默认经典音也写进了存储（没改过也有值）：等于默认的算没改过，跟随套装；不一样的是用户选过的，留着。
 */
export function decodeSoundEvents(value: unknown): SoundEventPrefs {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, Partial<EventChoice> | undefined>
  const out = { ...DEFAULT_SOUND_EVENTS }
  for (const event of SOUND_EVENTS) {
    const item = raw[event.id]
    if (!item || typeof item !== 'object') continue
    const file = decodeFile(item.file)
    let sound: EventSound = typeof item.sound === 'string' && allowsSound(item.sound) ? item.sound : 'follow'
    if (sound === event.classic || (sound === 'mine' && !file)) sound = 'follow'
    out[event.id] = { on: item.on !== false, sound, ...(file && { file }) }
  }
  return out
}

export const sameSoundEvents = (a: SoundEventPrefs, b: SoundEventPrefs) =>
  SOUND_EVENTS.every(
    ({ id }) => a[id].on === b[id].on && a[id].sound === b[id].sound && a[id].file?.rev === b[id].file?.rev,
  )

/** 磁带提醒的三个音高用同一段录音变速：比例照经典音那三个音（以中音为 1）。 */
const PITCH_RATE: Record<Pitch, number> = { low: 880 / 1108.73, mid: 1, high: 1318.51 / 1108.73 }

/**
 * 本机服务断了数据源也跟着断（恢复也一样）：两个事件不管各选的是哪种声音，0.4 秒内只响一声。
 * 同一次变化里先响本机服务的（connection-sounds.ts 先看它）。
 */
const connectionKey = (id: SoundEventId) => {
  if (id === 'sourceDown' || id === 'serviceDown') return 'down'
  if (id === 'sourceUp' || id === 'serviceUp') return 'up'
  return undefined
}
/** 录音的冷却认事件（换了哪段录音都算同一件事），磁带提醒再分音高。 */
const cooldownKey = (id: SoundEventId, pitch: Pitch) => connectionKey(id) ?? (id === 'tape' ? `tape-${pitch}` : id)

/** 事件实际响什么。set 是选的套装；own 是触发处自己的音（磁带提醒的音高），没给用中音。 */
export function eventSound(id: SoundEventId, choice: EventChoice, set: SoundSetId, own?: Sound): Playable {
  const event = byId.get(id)!
  const classic: Sound = event.classic === 'own' ? (own ?? 'tick-mid') : event.classic
  let source = choice.sound === 'follow' ? set : choice.sound
  const mine = choice.file && myClip(id, choice.file.rev)
  // 这台电脑上没有那份音频：照跟随套装响。
  if (source === 'mine' && (!mine || clipMissing(mine))) source = set
  if (source === 'classic') return classic
  const pitch = PITCHES.find(([name]) => own === `tick-${name}`)?.[0] ?? 'mid'
  const sample = { rate: id === 'tape' ? PITCH_RATE[pitch] : 1, key: cooldownKey(id, pitch), fallback: classic }
  if (source === 'mine') return { clip: mine!, ...sample }
  if (SOUND_SETS.some(([name]) => name === source)) return { clip: `${source}-${event.file}`, ...sample }
  return source as Sound
}

let events = DEFAULT_SOUND_EVENTS

/** 把现在各事件要用的录音先读好解好，第一次响不迟到（套装或逐事件设置变了时调）。 */
export function preloadEventSounds(): void {
  for (const { id } of SOUND_EVENTS) void preload(id)
}

async function preload(id: SoundEventId): Promise<void> {
  const sound = eventSound(id, events[id], soundSet())
  if (typeof sound === 'string') return
  if (await loadClip(sound.clip)) return
  // 自己的音频不在这台电脑上：现在就把套装那段读好，第一声就用套装的。
  if (clipMissing(sound.clip)) await preload(id)
}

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
  playSound(eventSound(id, events[id], soundSet(), own), connectionKey(id))
}

/** 盘口的大单：不归哪个事件，还是一直以来那声经典轻提醒（中音），不跟套装和磁带提醒的选择走。 */
export function playBigLot(): void {
  playSound('tick-mid')
}
