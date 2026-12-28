// SPDX-License-Identifier: AGPL-3.0-only
// 「我的音频」：用户为某个事件导入自己的音频。只存在本机（IndexedDB，做法同 src/i18n/user-locale-store.ts），不上传、不进备份。
// 每个事件一份。存原文件的字节，另记放的时候从哪一刻起（去掉起头的静音）、乘多大增益（响度对齐同一事件的内置声音）。
import { openDB, type IDBPDatabase } from 'idb'

/** 上限（用户 2026-12-28 定）：1 MB、5 秒。 */
export const MAX_SOUND_BYTES = 1024 * 1024
export const MAX_SOUND_SECONDS = 5
/** 多出这么一点的照收、放的时候截掉（编码器常在结尾多垫几十毫秒）。 */
const SECONDS_SLACK = 0.2
/** 峰值低于 −40 dBFS 的算几乎没声：要放大 20 dB 以上才听得见，放大的主要是底噪。 */
const MIN_PEAK = 0.01
/** 拿不到内置声音做参照时的目标响度：内置提醒音在 −18 到 −28 dB 之间（sounds/ 的加工目标），取靠响的一头。 */
const FALLBACK_RMS = 10 ** (-20 / 20)
/** 总音量拧到 100 时增益约 2.04（alert-sound.ts 的 volumeGain）；峰值压到它的倒数以内才不削波。 */
const PEAK_LIMIT = 0.49

export type MySound = { event: string; rev: number; data: ArrayBuffer; gain: number; offset: number }
export type MySoundStore = {
  get: (event: string) => Promise<MySound | undefined>
  put: (sound: MySound) => Promise<void>
  remove: (event: string) => Promise<void>
}

const DB_NAME = 'katana.console.sounds'
const STORE = 'sounds'

function openIdbSoundStore(): MySoundStore {
  // 第一次用到才打开（没有 indexedDB 的环境不该在模块加载时报错）。
  let opened: Promise<IDBPDatabase> | null = null
  const open = () =>
    (opened ??= openDB(DB_NAME, 1, {
      upgrade(upgrading) {
        upgrading.createObjectStore(STORE, { keyPath: 'event' })
      },
    }))
  return {
    get: async (event) => (await (await open()).get(STORE, event)) as MySound | undefined,
    put: async (sound) => {
      await (await open()).put(STORE, sound)
    },
    remove: async (event) => {
      await (await open()).delete(STORE, event)
    },
  }
}

export const mySounds = openIdbSoundStore()

/** 解码用离线上下文：页面还没交互过也能解，不占音频设备。传进来的字节不动（decodeAudioData 会把它的那份搬走）。 */
export const decodeAudio = (bytes: ArrayBuffer): Promise<AudioBuffer> =>
  new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes.slice(0))

/** 只读元数据里的时长，不解码：很小的文件也可能有几十分钟，整段解出来是几百 MB。 */
const mediaDuration = (data: ArrayBuffer): Promise<number> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([data]))
    const audio = new Audio()
    const settle = (finish: () => void) => {
      URL.revokeObjectURL(url)
      finish()
    }
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => settle(() => resolve(audio.duration))
    audio.onerror = () => settle(() => reject(new Error('unreadable')))
    audio.src = url
  })

export type Loudness = { peak: number; rms: number; offset: number }

/**
 * 一段声音的峰值、最响的 50 ms 的 RMS、起声时刻（秒）。起声：第一个超过峰值 4% 的采样往前 2 ms。
 * 量法与内置声音的加工脚本一致，所以两边能直接比。整段没声时 peak 为 0。
 */
export function measureSound(channels: readonly Float32Array[], sampleRate: number): Loudness {
  const length = channels[0]?.length ?? 0
  let peak = 0
  for (const channel of channels) for (const value of channel) peak = Math.max(peak, Math.abs(value))
  if (peak === 0) return { peak: 0, rms: 0, offset: 0 }
  let first = 0
  while (first < length && channels.every((channel) => Math.abs(channel[first]) <= peak * 0.04)) first += 1
  const start = Math.max(0, first - Math.round(0.002 * sampleRate))
  const window = Math.round(0.05 * sampleRate)
  const step = Math.max(1, Math.floor(window / 4))
  let loudest = 0
  for (let from = start; from === start || from + window <= length; from += step) {
    let sum = 0
    for (const channel of channels) {
      for (let i = from; i < Math.min(length, from + window); i += 1) sum += channel[i] ** 2
    }
    loudest = Math.max(loudest, sum / (window * channels.length))
  }
  return { peak, rms: Math.sqrt(loudest), offset: start / sampleRate }
}

export const measureBuffer = (buffer: AudioBuffer): Loudness =>
  measureSound(
    Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index)),
    buffer.sampleRate,
  )

export type ImportFailure =
  | { reason: 'tooBig' | 'unreadable' | 'silent' | 'store' }
  | { reason: 'tooLong'; seconds: number }
export type ImportResult = { ok: true; rev: number } | ({ ok: false } & ImportFailure)

/**
 * 导入一份自己的音频给某个事件用。任何一步不成都不动原来存着的那份。
 * reference 是同一事件内置声音的响度（拿不到给 undefined）。
 */
export async function importMySound(
  event: string,
  file: { size: number; arrayBuffer: () => Promise<ArrayBuffer> },
  reference: Loudness | undefined,
  deps: {
    store: MySoundStore
    decode: (bytes: ArrayBuffer) => Promise<AudioBuffer>
    duration: (bytes: ArrayBuffer) => Promise<number>
  } = { store: mySounds, decode: decodeAudio, duration: mediaDuration },
): Promise<ImportResult> {
  if (file.size > MAX_SOUND_BYTES) return { ok: false, reason: 'tooBig' }
  let data: ArrayBuffer
  let buffer: AudioBuffer
  try {
    data = await file.arrayBuffer()
    const seconds = await deps.duration(data)
    if (!Number.isFinite(seconds)) return { ok: false, reason: 'unreadable' }
    if (seconds > MAX_SOUND_SECONDS + SECONDS_SLACK) return { ok: false, reason: 'tooLong', seconds }
    buffer = await deps.decode(data)
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  // 元数据可能少报，解出来再看一次。
  if (buffer.duration > MAX_SOUND_SECONDS + SECONDS_SLACK)
    return { ok: false, reason: 'tooLong', seconds: buffer.duration }
  const { peak, rms, offset } = measureBuffer(buffer)
  if (peak < MIN_PEAK || rms === 0) return { ok: false, reason: 'silent' }
  const gain = Math.min((reference?.rms || FALLBACK_RMS) / rms, PEAK_LIMIT / peak)
  const rev = Date.now()
  try {
    await deps.store.put({ event, rev, data, gain, offset })
  } catch {
    return { ok: false, reason: 'store' }
  }
  return { ok: true, rev }
}
