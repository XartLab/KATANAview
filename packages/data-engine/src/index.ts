// SPDX-License-Identifier: AGPL-3.0-only
// 本机历史数据层的 Node 入口：加载本平台的原生模块（Rust，见 src/lib.rs），包一层好用的类型。
// 过界的数据按列：文字列与日期列是字符串数组（日期 YYYY-MM-DD），数字列是 Float64Array；数字列里的空是 NaN。
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 湖里的表（Rust 侧 src/schema.rs 的 TABLES）。 */
export type LakeTable = 'daily_raw'

export type LakeColumn = readonly (string | null)[] | Float64Array
export type LakeColumns = Readonly<Record<string, LakeColumn>>

export type LakeScanOptions = {
  /** 要哪些列；不写 = 全部。 */
  columns?: readonly string[]
  /** 起止交易日（YYYY-MM-DD，含两端）。 */
  from?: string
  to?: string
  /** 只要这些代码（代码.交易所）；不写 = 全市场。 */
  symbols?: readonly string[]
}

/**
 * 读出来的文字列或日期列，字典编码：dictionary 是去重后的值，codes 是每行在字典里的下标，空是 -1。
 * 全市场一年的代码列有一百多万行、只有五千多个不同的值，逐行造字符串是过界最慢的一步；要逐行的字符串用 textValues。
 */
export type LakeTextColumn = { dictionary: string[]; codes: Int32Array }

export type LakeFrame = {
  rows: number
  /** 按日期、代码排好的各列（不管要了哪几列，行序都一样）。没有数的日子就没有行。 */
  columns: Record<string, LakeTextColumn | Float64Array>
}

/** 文字列摊成逐行的字符串（空是 null）。行多的时候别用：慢就慢在这一步。 */
export function textValues(column: LakeTextColumn | Float64Array | undefined): (string | null)[] {
  if (!column || column instanceof Float64Array) throw new TypeError('Not a text column')
  return Array.from(column.codes, (code) => (code < 0 ? null : column.dictionary[code]))
}

export type Lake = {
  /** 已有数的交易日，从早到晚。 */
  days(table: LakeTable): Promise<string[]>
  /** 写一个交易日；这一天已经有数就整天替换。日期列不用给。 */
  append(table: LakeTable, day: string, columns: LakeColumns): Promise<{ rows: number; replaced: boolean }>
  scan(table: LakeTable, options?: LakeScanOptions): Promise<LakeFrame>
  /** 同 scan，但整块按 Arrow IPC 流给：过界只拷一次内存。用任何 Arrow 的实现解，或原样转发。 */
  scanArrow(table: LakeTable, options?: LakeScanOptions): Promise<Uint8Array>
  /** 关掉湖、放开独占锁：之后同一个目录可以再开、可以删。正在跑的读写照样跑完，之后再调会抛错。 */
  close(): void
}

/** 调用方给的东西不对（表、列、日期、重复的代码）。湖本身出错（读写文件、目录库）是普通的 Error。 */
export class LakeInputError extends Error {
  override name = 'LakeInputError'
}

type NativeColumn = {
  name: string
  strings?: (string | null)[]
  numbers?: Float64Array
  dictionary?: string[]
  codes?: Int32Array
}
type NativeScanOptions = { columns?: string[]; from?: string; to?: string; symbols?: string[] }
type NativeLake = {
  days(table: string): Promise<string[]>
  append(table: string, day: string, columns: NativeColumn[]): Promise<{ rows: number; replaced: boolean }>
  scan(table: string, options: NativeScanOptions): Promise<NativeColumn[]>
  scanArrow(table: string, options: NativeScanOptions): Promise<Uint8Array>
  close(): void
}
type NativeModule = { NativeLake: { open(dir: string): NativeLake } }

const nativeFileName = (platform: string, arch: string) => `data-engine.${platform}-${arch}.node`

/** 源码树里本平台原生模块的位置：native/data-engine.<平台>-<架构>.node（build:native 编到这里）。 */
export function nativeModulePath(platform: string = process.platform, arch: string = process.arch): string {
  return fileURLToPath(new URL(`../native/${nativeFileName(platform, arch)}`, import.meta.url))
}

/**
 * 去哪找原生模块，按先后：源码树的 native/；可执行文件旁边。
 * 第二个是给发行包的：本机服务打成单个可执行文件（决策记录 0035）后代码不在源码树里，原生模块放在可执行文件同一个目录（打包那一步见 #2501）。
 */
function nativeCandidates(): string[] {
  return [nativeModulePath(), join(dirname(process.execPath), nativeFileName(process.platform, process.arch))]
}

let loaded: NativeModule | undefined

function native(): NativeModule {
  if (loaded) return loaded
  const candidates = nativeCandidates()
  const file = candidates.find((candidate) => existsSync(candidate))
  if (!file)
    throw new Error(
      `No prebuilt data engine for ${process.platform}-${process.arch} (looked in ${candidates.join(', ')}). Build it with: pnpm --filter @katanaview/data-engine build:native`,
    )
  loaded = createRequire(import.meta.url)(file) as NativeModule
  return loaded
}

async function translated<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof Error && (error as { code?: unknown }).code === 'InvalidArg')
      throw new LakeInputError(error.message, { cause: error })
    throw error
  }
}

/** 这个进程里已经开着的湖：一个湖同一时间只许一个实例开着（Rust 侧拿着文件锁），同一个目录再开就给回同一个。 */
const opened = new Map<string, Lake>()

/**
 * 打开（没有就建）目录 dir 下的湖；dir 是服务数据目录下的 data/lake。会清掉上次没写完的东西、删掉被换掉的旧文件。
 * 别的进程正开着这个湖时抛错（不等、不抢）。
 */
export function openLake(dir: string): Lake {
  const key = resolve(dir)
  const existing = opened.get(key)
  if (existing) return existing
  const lake = wrap(native().NativeLake.open(key), () => opened.delete(key))
  opened.set(key, lake)
  return lake
}

const nativeOptions = (options: LakeScanOptions): NativeScanOptions => ({
  columns: options.columns && [...options.columns],
  from: options.from,
  to: options.to,
  symbols: options.symbols && [...options.symbols],
})

/** 关掉这个进程里开着的、目录 dir 下的湖（没开着就什么都不做）。 */
export function closeLake(dir: string): void {
  opened.get(resolve(dir))?.close()
}

function wrap(lake: NativeLake, closed: () => void): Lake {
  return {
    close: () => {
      lake.close()
      closed()
    },
    days: (table) => translated(() => lake.days(table)),
    append: (table, day, columns) =>
      translated(() =>
        lake.append(
          table,
          day,
          Object.entries(columns).map(([name, values]) =>
            values instanceof Float64Array ? { name, numbers: values } : { name, strings: [...values] },
          ),
        ),
      ),
    scan: (table, options = {}) =>
      translated(async () => {
        const frame: LakeFrame = { rows: 0, columns: {} }
        for (const column of await lake.scan(table, nativeOptions(options))) {
          const values = column.numbers ?? {
            dictionary: column.dictionary ?? [],
            codes: column.codes ?? new Int32Array(),
          }
          frame.columns[column.name] = values
          frame.rows = values instanceof Float64Array ? values.length : values.codes.length
        }
        return frame
      }),
    scanArrow: (table, options = {}) => translated(() => lake.scanArrow(table, nativeOptions(options))),
  }
}
