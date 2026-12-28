// SPDX-License-Identifier: AGPL-3.0-only
// 录音的读取与解码：内置的几套（sounds/<套>-<事件>.mp3，打包成随应用走的文件，离线与桌面版同一份）和用户自己导入的（my-sounds.ts）。
// 用到才读；解过的留在内存里。读失败不记，下次要用时再读；要响而还没读到时，alert-sound.ts 先响经典音。
import { decodeAudio, MAX_SOUND_SECONDS, mySounds } from './my-sounds'

/** end：只放到这一刻（秒），超长一点点的自己的音频截尾用。 */
export type Clip = { buffer: AudioBuffer; gain: number; offset: number; end?: number }

// no-inline：小文件也要单独成文件，不内联进首屏的脚本。
const FILES = import.meta.glob<string>('./sounds/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' })
/** 内置录音的名字（`<套>-<事件>`）。 */
export const BUILTIN_CLIPS: readonly string[] = Object.keys(FILES).map((path) => path.slice('./sounds/'.length, -4))

/** 用户自己的音频：版本号进名字里，换了文件（别的标签页换的也一样）就重新读。 */
export const myClip = (event: string, rev: number) => `mine:${event}:${rev}`

const ready = new Map<string, Clip>()
const loading = new Map<string, Promise<Clip | undefined>>()
const absent = new Set<string>()

export const readyClip = (id: string): Clip | undefined => ready.get(id)
/** 偏好里记着的那一版音频这台电脑上没有（备份导到别的电脑上、换回了旧备份）。读过一次才知道。 */
export const clipMissing = (id: string) => absent.has(id)

export function loadClip(id: string): Promise<Clip | undefined> {
  const done = ready.get(id)
  if (done) return Promise.resolve(done)
  let job = loading.get(id)
  if (!job) {
    job = read(id)
      .then((clip) => {
        if (clip) ready.set(id, clip)
        return clip
      })
      .catch(() => undefined)
      .finally(() => loading.delete(id))
    loading.set(id, job)
  }
  return job
}

async function read(id: string): Promise<Clip | undefined> {
  if (id.startsWith('mine:')) {
    const [, event, rev] = id.split(':')
    const record = await mySounds.get(event)
    if (!record || record.rev !== Number(rev)) {
      absent.add(id)
      return undefined
    }
    const buffer = await decodeAudio(record.data)
    const end = buffer.duration > MAX_SOUND_SECONDS ? MAX_SOUND_SECONDS : undefined
    return { buffer, gain: record.gain, offset: record.offset, end }
  }
  const url = FILES[`./sounds/${id}.mp3`]
  if (!url) return undefined
  const response = await fetch(url)
  if (!response.ok) return undefined
  return { buffer: await decodeAudio(await response.arrayBuffer()), gain: 1, offset: 0 }
}
