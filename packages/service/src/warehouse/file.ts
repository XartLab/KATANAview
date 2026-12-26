// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { open, mkdir, rename, rm, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { OhlcvSchemaName } from '@katanaview/market/wire/standard/records'
import {
  INDEX_FRAME_LEN,
  INDEX_PATTERN,
  WarehouseFormatError,
  decodeFrame,
  decodeIndex,
  type FrameIndex,
  type OhlcvColumns,
} from './dbn.ts'

// 一个 .dbn.zst 文件的读写原语：按帧扫描索引、读一帧、整文件写（临时文件、fsync、rename）、追加一帧（先截掉残尾）。
// 崩溃语义（#1621 第 4 节，只测了进程被杀，断电下「要么完整要么没有」靠 fsync，没测）：
// - 整文件写：tmp/ 里写好，fsync 文件，rename 到目标，fsync 目录。目标路径上要么没有、要么完整。
// - 追加：一次 write 写「索引帧 + 数据帧」，写完 fsync。被杀留下的残尾，索引帧里的长度一眼看得出；下次要追加前截回最后一个完整帧。
// - 读：只信 goodEnd 之前的完整帧；残尾不报错、不在读路径上修（读的一边不改文件）。

export type FrameRef = FrameIndex & {
  indexOffset: number
  dataOffset: number
  end: number
}

export type Scan = {
  size: number
  frames: FrameRef[]
  /** 最后一个完整帧的末尾；它之后到文件尾是残尾。 */
  goodEnd: number
  /** ok 没有残尾；torn 有残尾（被杀留下的，可以截掉）；corrupt 中间读不懂（不是残尾，不动它，整个文件隔离）。 */
  state: 'ok' | 'torn' | 'corrupt'
}

const HEAD_PROBE = 4096

export async function readAt(handle: FileHandle, length: number, position: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(length)
  let done = 0
  while (done < length) {
    const { bytesRead } = await handle.read(buf, done, length - done, position + done)
    if (bytesRead === 0) break
    done += bytesRead
  }
  return done === length ? buf : buf.subarray(0, done)
}

/** 扫索引帧：每帧只读索引帧的字节，不读不解压数据（#1621：40 字节一跳）。 */
export async function scanFile(handle: FileHandle, size: number): Promise<Scan> {
  const head = await readAt(handle, Math.min(size, HEAD_PROBE), 0)
  const first = head.indexOf(INDEX_PATTERN, 4)
  if (first < 0) return { size, frames: [], goodEnd: 0, state: 'corrupt' }
  const frames: FrameRef[] = []
  let at = first
  while (at < size) {
    const raw = await readAt(handle, INDEX_FRAME_LEN, at)
    if (raw.length < INDEX_FRAME_LEN) return { size, frames, goodEnd: at, state: 'torn' }
    let index: FrameIndex | null
    try {
      index = decodeIndex(raw)
    } catch {
      index = null
    }
    if (!index) return { size, frames, goodEnd: at, state: 'corrupt' }
    const end = at + INDEX_FRAME_LEN + index.dataLen + index.extLen
    if (end > size) return { size, frames, goodEnd: at, state: 'torn' }
    frames.push({ ...index, indexOffset: at, dataOffset: at + INDEX_FRAME_LEN, end })
    at = end
  }
  return { size, frames, goodEnd: at, state: 'ok' }
}

/** 读并解一帧；校验不对、长度不对抛错。 */
export async function readFrame(handle: FileHandle, schema: OhlcvSchemaName, frame: FrameRef): Promise<OhlcvColumns> {
  const data = await readAt(handle, frame.dataLen, frame.dataOffset)
  if (data.length !== frame.dataLen) throw new WarehouseFormatError('data frame is shorter than its index says')
  const ext = frame.extLen ? await readAt(handle, frame.extLen, frame.dataOffset + frame.dataLen) : undefined
  return decodeFrame(schema, data, frame, ext)
}

export async function withFile<T>(
  path: string,
  run: (handle: FileHandle, size: number) => Promise<T>,
): Promise<T | null> {
  let handle: FileHandle
  try {
    handle = await open(path, 'r')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  try {
    return await run(handle, (await handle.stat()).size)
  } finally {
    await handle.close()
  }
}

async function syncDirectory(dir: string): Promise<void> {
  // Windows 上目录打不开去 fsync（EISDIR / EPERM），跳过；POSIX 上这步让 rename 在断电后也在。
  try {
    const handle = await open(dir, 'r')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch {
    // 尽力而为
  }
}

/** 整文件写：临时文件写完 fsync，rename 到目标，fsync 目录。tmp 目录要和目标同一个卷。 */
export async function writeWhole(tmp: string, path: string, bytes: Buffer): Promise<void> {
  await mkdir(tmp, { recursive: true, mode: 0o700 })
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = join(tmp, `${randomBytes(8).toString('hex')}.tmp`)
  const handle = await open(temporary, 'wx', 0o600)
  try {
    await handle.writeFile(bytes)
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
  await syncDirectory(dirname(path))
}

/** 追加：先截回 goodEnd（有残尾时），再一次 write 接上，写完 fsync。 */
export async function appendFrames(path: string, goodEnd: number, bytes: Buffer): Promise<void> {
  const handle = await open(path, 'r+')
  try {
    const { size } = await handle.stat()
    if (size > goodEnd) await handle.truncate(goodEnd)
    let done = 0
    while (done < bytes.length)
      done += (await handle.write(bytes, done, bytes.length - done, goodEnd + done)).bytesWritten
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** 只截断（去掉暂定帧、残尾）。 */
export async function truncateTo(path: string, length: number): Promise<void> {
  const handle = await open(path, 'r+')
  try {
    await handle.truncate(length)
    await handle.sync()
  } finally {
    await handle.close()
  }
}
