// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdDecompressSync } from 'node:zlib'
import { parquetMetadata, parquetReadObjects } from 'hyparquet'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { tableFromIPC } from '@uwdata/flechette'
import { LakeInputError, nativeModulePath, openLake, textValues, type LakeColumns } from './index.ts'

// 本机历史数据层的 Node 绑定（#2499 第 1 步）：经原生模块写一天、读回来、筛选、整天替换；调用方的错与湖的错分得开；
// 另用不是我们自己的读法（Node 自带的 SQLite 按 DuckLake 规范查目录库 + hyparquet 读 Parquet）把同一份数读出来对一遍。

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function lakeDir() {
  const dir = await mkdtemp(join(tmpdir(), 'katana-lake-'))
  dirs.push(dir)
  return dir
}

function day(symbols: string[], base: number): LakeColumns {
  const closes = symbols.map((_, at) => base + at)
  const numbers = (offset: number) => Float64Array.from(closes, (close) => close + offset)
  return {
    symbol: symbols,
    name: symbols.map((symbol, at) => (at === 0 ? null : `票${symbol}`)),
    open: numbers(-0.5),
    high: numbers(1),
    low: numbers(-1),
    close: numbers(0),
    // 第一只票没有昨收：空，不是 0。
    prev_close: Float64Array.from(closes, (close, at) => (at === 0 ? Number.NaN : close - 0.25)),
    volume: Float64Array.from(symbols, () => 1000),
    amount: Float64Array.from(symbols, () => 10_000),
    source: symbols.map(() => 'test'),
    as_of: Float64Array.from(symbols, () => 1_764_486_000_000),
    available_at: Float64Array.from(symbols, () => 1_764_495_000_000),
  }
}

// 原生模块不进仓库（77 MB，#2501）：本机先跑 `pnpm --filter @katanaview/data-engine build:native`。
// CI 还没有编它的步骤（#2501），所以没有产物时这一组跳过；#2501 落地后 CI 设 DATA_ENGINE_REQUIRED=1，没有产物就算失败。
const built = existsSync(nativeModulePath())
if (!built && process.env.DATA_ENGINE_REQUIRED === '1')
  throw new Error(`DATA_ENGINE_REQUIRED=1 but the native module is missing: ${nativeModulePath()}`)

describe.skipIf(!built)('本地湖（原生模块）', () => {
  it('写一天读回来：值、空、日期、时间戳都原样', async () => {
    const lake = openLake(await lakeDir())
    expect(await lake.days('daily_raw')).toEqual([])
    expect(await lake.append('daily_raw', '2026-11-27', day(['600000.XSHG', '000001.XSHE'], 10))).toEqual({
      rows: 2,
      replaced: false,
    })
    expect(await lake.days('daily_raw')).toEqual(['2026-11-27'])

    const frame = await lake.scan('daily_raw')
    expect(frame.rows).toBe(2)
    // 按日期、代码排好。
    expect(textValues(frame.columns.symbol)).toEqual(['000001.XSHE', '600000.XSHG'])
    expect(textValues(frame.columns.date)).toEqual(['2026-11-27', '2026-11-27'])
    expect([...(frame.columns.close as Float64Array)]).toEqual([11, 10])
    expect(textValues(frame.columns.name)).toEqual(['票000001.XSHE', null])
    expect([...(frame.columns.prev_close as Float64Array)]).toEqual([10.75, Number.NaN])
    expect([...(frame.columns.as_of as Float64Array)]).toEqual([1_764_486_000_000, 1_764_486_000_000])
    expect(textValues(frame.columns.connector_version)).toEqual([null, null])
  })

  it('日期范围、代码、列的筛选；没有数的日子没有行', async () => {
    const lake = openLake(await lakeDir())
    await lake.append('daily_raw', '2026-11-25', day(['000001.XSHE', '600000.XSHG'], 10))
    await lake.append('daily_raw', '2026-11-26', day(['000001.XSHE'], 20))
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE', '600000.XSHG'], 30))

    const one = await lake.scan('daily_raw', { symbols: ['600000.XSHG'], columns: ['date', 'close'] })
    expect(Object.keys(one.columns)).toEqual(['date', 'close'])
    expect(textValues(one.columns.date)).toEqual(['2026-11-25', '2026-11-27'])
    expect([...(one.columns.close as Float64Array)]).toEqual([11, 31])

    // 不要日期列，行序也还是先日期后代码（跟要全部列时一样）。
    const ranged = await lake.scan('daily_raw', { from: '2026-11-25', to: '2026-11-27', columns: ['symbol', 'close'] })
    expect(Object.keys(ranged.columns)).toEqual(['symbol', 'close'])
    expect(textValues(ranged.columns.symbol)).toEqual([
      '000001.XSHE',
      '600000.XSHG',
      '000001.XSHE',
      '000001.XSHE',
      '600000.XSHG',
    ])
    expect([...(ranged.columns.close as Float64Array)]).toEqual([10, 11, 20, 30, 31])
    await expect(lake.scan('daily_raw', { columns: ['close', 'close'] })).rejects.toThrow(LakeInputError)
    expect((await lake.scan('daily_raw', { to: '2026-11-01' })).rows).toBe(0)
  })

  it('同一天再写是整天替换，版本号随之递增，失败写入不递增', async () => {
    const dir = await lakeDir()
    const lake = openLake(dir)
    const v0 = lake.version()
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE', '600000.XSHG'], 10))
    const v1 = lake.version()
    expect(v1).toBeGreaterThan(v0)
    expect(await lake.append('daily_raw', '2026-11-27', day(['600000.XSHG'], 99))).toEqual({ rows: 1, replaced: true })
    const v2 = lake.version()
    expect(v2).toBeGreaterThan(v1)
    await expect(lake.append('daily_raw', '2026-02-30', day(['600000.XSHG'], 1))).rejects.toThrow(LakeInputError)
    expect(lake.version()).toBe(v2)
    const frame = await lake.scan('daily_raw', { columns: ['symbol', 'close'] })
    expect(textValues(frame.columns.symbol)).toEqual(['600000.XSHG'])
    expect([...(frame.columns.close as Float64Array)]).toEqual([99])
    lake.close()
    const reopened = openLake(dir)
    expect(reopened.version()).toBeGreaterThan(v2)
    reopened.close()
  })

  it('调用方给错东西报 LakeInputError，湖里不变', async () => {
    const lake = openLake(await lakeDir())
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE'], 10))
    const good = day(['000001.XSHE'], 1)

    await expect(lake.append('daily_raw', '2026-02-30', good)).rejects.toThrow(LakeInputError)
    await expect(lake.append('daily_raw', '2026-11-27', day(['000001.XSHE', '000001.XSHE'], 1))).rejects.toThrow(
      /重复的代码/,
    )
    await expect(lake.append('daily_raw', '2026-11-27', { ...good, oops: Float64Array.of(1) })).rejects.toThrow(
      /没有这一列：oops/,
    )
    await expect(lake.append('daily_raw', '2026-11-27', { ...good, close: ['1'] })).rejects.toThrow(
      /close 列要 Float64Array/,
    )
    await expect(lake.append('daily_raw', '2026-11-27', { ...good, as_of: Float64Array.of(1.5) })).rejects.toThrow(
      /as_of 列要整数/,
    )
    await expect(lake.append('daily_raw', '2026-11-27', { ...good, close: Float64Array.of(1, 2) })).rejects.toThrow(
      /长度不一样/,
    )
    // @ts-expect-error 表名是写死的那几张
    await expect(lake.scan('nope')).rejects.toThrow(LakeInputError)
    await expect(lake.scan('daily_raw', { from: '11-27' })).rejects.toThrow(/YYYY-MM-DD/)

    expect([...((await lake.scan('daily_raw')).columns.close as Float64Array)]).toEqual([10])
  })

  it('文字列是字典编码的：不同的值只过界一次', async () => {
    const lake = openLake(await lakeDir())
    await lake.append('daily_raw', '2026-11-26', day(['000001.XSHE', '600000.XSHG'], 10))
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE', '600000.XSHG'], 20))
    const { columns } = await lake.scan('daily_raw', { columns: ['symbol', 'date', 'name'] })
    expect(columns.symbol).toEqual({ dictionary: ['000001.XSHE', '600000.XSHG'], codes: Int32Array.of(0, 1, 0, 1) })
    expect(columns.date).toEqual({ dictionary: ['2026-11-26', '2026-11-27'], codes: Int32Array.of(0, 0, 1, 1) })
    // 空是 -1，不占字典。
    expect(columns.name).toEqual({ dictionary: ['票600000.XSHG'], codes: Int32Array.of(-1, 0, -1, 0) })
  })

  it('scanArrow：整块 Arrow IPC，别的 Arrow 实现解出来跟 scan 是同一份数', async () => {
    const lake = openLake(await lakeDir())
    await lake.append('daily_raw', '2026-11-26', day(['000001.XSHE', '600000.XSHG'], 10))
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE'], 20))
    const options = {
      columns: ['symbol', 'date', 'close', 'prev_close', 'name', 'as_of'],
      symbols: ['000001.XSHE', '600000.XSHG'],
    }
    const table = tableFromIPC(await lake.scanArrow('daily_raw', options), { useDate: true, useBigInt: true })
    const frame = await lake.scan('daily_raw', options)
    expect(table.names).toEqual(options.columns)
    expect(table.numRows).toBe(frame.rows)
    expect(table.getChild('symbol').toArray()).toEqual(textValues(frame.columns.symbol))
    expect(table.getChild('name').toArray()).toEqual(textValues(frame.columns.name))
    const dates = Array.from(table.getChild('date').toArray(), (date) => (date as Date).toISOString().slice(0, 10))
    expect(dates).toEqual(textValues(frame.columns.date))
    expect([...table.getChild('close').toArray()]).toEqual([...(frame.columns.close as Float64Array)])
    // 空在 Arrow 里是 null，在 scan 里是 NaN。
    expect([...table.getChild('prev_close').toArray()]).toEqual([null, 10.75, null])
    expect([...table.getChild('as_of').toArray()]).toEqual([1_764_486_000_000n, 1_764_486_000_000n, 1_764_486_000_000n])
    await expect(lake.scanArrow('daily_raw', { columns: ['oops'] })).rejects.toThrow(LakeInputError)
  })

  it('同一个目录再开给回同一个湖（一个湖只许一个实例开着）', async () => {
    const dir = await lakeDir()
    const lake = openLake(dir)
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE'], 10))
    expect(openLake(join(dir, '.'))).toBe(lake)
  })

  it('关掉以后读写抛错（不是调用方的错），同一个目录可以再开，数还在', async () => {
    const dir = await lakeDir()
    const lake = openLake(dir)
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE'], 10))
    lake.close()
    await expect(lake.days('daily_raw')).rejects.toThrow(/湖已经关了/)
    await expect(lake.days('daily_raw')).rejects.not.toThrow(LakeInputError)
    const again = openLake(dir)
    expect(again).not.toBe(lake)
    expect(await again.days('daily_raw')).toEqual(['2026-11-27'])
    again.close()
  })

  it('读写同时发：读的人每次都看到完整的两天', async () => {
    const lake = openLake(await lakeDir())
    await lake.append('daily_raw', '2026-11-26', day(['000001.XSHE', '600000.XSHG'], 10))
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE', '600000.XSHG'], 20))
    for (let round = 0; round < 30; round++) {
      const [, days, frame] = await Promise.all([
        lake.append('daily_raw', '2026-11-27', day(['000001.XSHE', '600000.XSHG'], 100 + round)),
        lake.days('daily_raw'),
        lake.scan('daily_raw', { columns: ['date', 'close'] }),
      ])
      expect(days).toEqual(['2026-11-26', '2026-11-27'])
      expect(frame.rows).toBe(4)
    }
  })

  it('目录库与文件照 DuckLake 的样子：别的读法读得出同一份数', async () => {
    const dir = await lakeDir()
    const lake = openLake(dir)
    await lake.append('daily_raw', '2026-11-26', day(['000001.XSHE'], 5))
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE', '600000.XSHG'], 10))
    // 换掉 27 日：目录库里旧文件不再算数。
    await lake.append('daily_raw', '2026-11-27', day(['000001.XSHE', '600000.XSHG'], 20))

    // 不经我们的代码：按 DuckLake 1.0 规范的表直接查「现在有效的文件」（end_snapshot 为空），连它的分区值。
    const catalog = new DatabaseSync(join(dir, 'catalog.sqlite'), { readOnly: true })
    const files = catalog
      .prepare(
        `SELECT s.path || t.path || f.path AS path, f.record_count AS rows, p.partition_value AS day
           FROM ducklake_data_file f
           JOIN ducklake_table t ON t.table_id = f.table_id AND t.end_snapshot IS NULL
           JOIN ducklake_schema s ON s.schema_id = t.schema_id AND s.end_snapshot IS NULL
           JOIN ducklake_file_partition_value p ON p.data_file_id = f.data_file_id
          WHERE t.table_name = 'daily_raw' AND f.end_snapshot IS NULL
          ORDER BY day`,
      )
      .all() as { path: string; rows: number; day: string }[]
    const columns = catalog
      .prepare(
        `SELECT c.column_id AS id, c.column_name AS name, c.column_type AS type
           FROM ducklake_column c JOIN ducklake_table t ON t.table_id = c.table_id
          WHERE t.table_name = 'daily_raw' AND c.end_snapshot IS NULL ORDER BY c.column_order`,
      )
      .all() as { id: number; name: string; type: string }[]
    catalog.close()

    expect(files.map((file) => [file.day, Number(file.rows)])).toEqual([
      ['2026-11-26', 1],
      ['2026-11-27', 2],
    ])
    expect(files[1].path).toMatch(/^main\/daily_raw\/date=2026-11-27\/ducklake-[0-9a-f-]+\.parquet$/)
    expect(columns.slice(0, 3)).toEqual([
      { id: 1, name: 'symbol', type: 'varchar' },
      { id: 2, name: 'date', type: 'date' },
      { id: 3, name: 'name', type: 'varchar' },
    ])

    // 文件本身：标准 Parquet，每列带 field_id（= 目录库里的列号），hyparquet 读得出、值相等。
    const bytes = readFileSync(join(dir, 'files', files[1].path))
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const metadata = parquetMetadata(buffer)
    expect(metadata.schema.slice(1).map((element) => [element.name, element.field_id])).toEqual(
      columns.map((column) => [column.name, column.id]),
    )
    const rows = await parquetReadObjects({
      file: buffer,
      columns: ['symbol', 'date', 'close'],
      compressors: { ZSTD: (input) => new Uint8Array(zstdDecompressSync(input)) },
    })
    expect(rows).toEqual([
      { symbol: '000001.XSHE', date: new Date('2026-11-27T00:00:00Z'), close: 20 },
      { symbol: '600000.XSHG', date: new Date('2026-11-27T00:00:00Z'), close: 21 },
    ])
  })
})
