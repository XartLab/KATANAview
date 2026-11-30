// SPDX-License-Identifier: AGPL-3.0-only
// 本机历史数据层的 Node 入口：加载本平台的原生模块（Rust，见 src/lib.rs），包一层好用的类型。
// 过界的数据按列：文字列与日期列是字符串数组（日期 YYYY-MM-DD），数字列是 Float64Array；数字列里的空是 NaN。
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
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

export type LakeFrame = {
  rows: number
  /** 按日期、代码排好的各列。没有数的日子就没有行。 */
  columns: Record<string, (string | null)[] | Float64Array>
}

export type Lake = {
  /** 已有数的交易日，从早到晚。 */
  days(table: LakeTable): Promise<string[]>
  /** 写一个交易日；这一天已经有数就整天替换。日期列不用给。 */
  append(table: LakeTable, day: string, columns: LakeColumns): Promise<{ rows: number; replaced: boolean }>
  scan(table: LakeTable, options?: LakeScanOptions): Promise<LakeFrame>
}

/** 调用方给的东西不对（表、列、日期、重复的代码）。湖本身出错（读写文件、目录库）是普通的 Error。 */
export class LakeInputError extends Error {
  override name = 'LakeInputError'
}

type NativeColumn = { name: string; strings?: (string | null)[]; numbers?: Float64Array }
type NativeLake = {
  days(table: string): Promise<string[]>
  append(table: string, day: string, columns: NativeColumn[]): Promise<{ rows: number; replaced: boolean }>
  scan(
    table: string,
    options: { columns?: string[]; from?: string; to?: string; symbols?: string[] },
  ): Promise<NativeColumn[]>
}
type NativeModule = { NativeLake: { open(dir: string): NativeLake } }

/** 本平台原生模块的位置：native/data-engine.<平台>-<架构>.node。 */
export function nativeModulePath(platform: string = process.platform, arch: string = process.arch): string {
  return fileURLToPath(new URL(`../native/data-engine.${platform}-${arch}.node`, import.meta.url))
}

let loaded: NativeModule | undefined

function native(): NativeModule {
  if (loaded) return loaded
  const file = nativeModulePath()
  if (!existsSync(file))
    throw new Error(
      `No prebuilt data engine for ${process.platform}-${process.arch} (${file}). Build it with: pnpm --filter @katanaview/data-engine build:native`,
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
  const lake = wrap(native().NativeLake.open(key))
  opened.set(key, lake)
  return lake
}

function wrap(lake: NativeLake): Lake {
  return {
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
        const columns = await lake.scan(table, {
          columns: options.columns && [...options.columns],
          from: options.from,
          to: options.to,
          symbols: options.symbols && [...options.symbols],
        })
        const frame: LakeFrame = { rows: 0, columns: {} }
        for (const column of columns) {
          const values = column.numbers ?? column.strings ?? []
          frame.columns[column.name] = values
          frame.rows = values.length
        }
        return frame
      }),
  }
}
