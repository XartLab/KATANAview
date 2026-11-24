// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258 第 5 步）：本地文件源。DBN（trades、mbp-1、ohlcv，含 zstd 多帧与可跳过帧）、CSV、Parquet 读出来是 0044 的记录，
// 数值精确；范围外的路径读不了；登记前过一致性准入（文件里一行不对，被拒并写明哪一行）；登记后图表取得到。临时目录，不连外网。
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parquetWriteBuffer } from 'hyparquet-writer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DataSourceError } from '@katanaview/market/wire/standard/source'
import { type RecordOf } from '@katanaview/market/wire/standard/records'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { adapterSet, createScope } from '../../sources.ts'
import { parseCsv } from './csv-read.ts'
import { decodeDbn, unzstd } from './dbn-read.ts'
import { SCHEMA_ID, metadata, mbp1, ohlcv, skippable, trade, zstdFrame } from './dbn-fixture.ts'
import { parseConfig } from './config.ts'
import { MINUTE } from './exchange-fixture.ts'
import { createRecordSource } from './source.ts'
import { createCustomSources } from './sources.ts'

const T0 = Date.UTC(2026, 9, 6, 9, 0)
const ns = (ms: number) => BigInt(ms) * 1_000_000n
const ID = 'BTCUSDT.XFILES'
const clock: ServiceClock = { now: () => T0 + 60 * MINUTE, every: () => () => {} }

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'katana-files-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const price = (i: number) => BigInt(100 + (i % 7)) * 1_000_000_000n

describe('DBN 读取', () => {
  const trades = Array.from({ length: 20 }, (_, i) =>
    trade({ ts: ns(T0 + i * 10_000), price: price(i), size: (i % 3) + 1, side: i % 2 ? 'A' : 'B', sequence: i }),
  )
  const file = Buffer.concat([metadata(SCHEMA_ID.trades), ...trades])

  it('成交：价格原样（1e-9 定点）、数量按整数个单位乘 1e9、方向与序号照记录', () => {
    const records = decodeDbn(file, 'trades', ID) as RecordOf<'trades'>[]
    expect(records).toHaveLength(20)
    expect(records[1]).toMatchObject({
      hd: { rtype: 0, ts_event: ns(T0 + 10_000), instrument: ID },
      price: price(1),
      size: 2_000_000_000n,
      action: 'T',
      side: 'A',
      sequence: 1,
      ts_recv: ns(T0 + 10_000),
    })
  })

  it('zstd 一帧、多帧（中间夹可跳过帧）都读得出来，结果和原样的一致', () => {
    const plain = decodeDbn(file, 'trades', ID)
    expect(decodeDbn(zstdFrame(file), 'trades', ID)).toEqual(plain)
    // 元数据一帧，记录分两帧，中间一个可跳过帧
    const half = metadata(SCHEMA_ID.trades).length + 48 * 7
    const multi = Buffer.concat([
      zstdFrame(file.subarray(0, half)),
      skippable(Buffer.from('index')),
      zstdFrame(file.subarray(half)),
    ])
    expect(unzstd(multi)).toEqual(file)
    expect(decodeDbn(multi, 'trades', ID)).toEqual(plain)
  })

  it('K 线与 mbp-1：K 线的量乘 1e9；mbp-1 的价格未定义保留，档位的量乘 1e9、笔数原样', () => {
    const bar = decodeDbn(
      Buffer.concat([
        metadata(SCHEMA_ID['ohlcv-1m']),
        ohlcv('ohlcv-1m', {
          ts: ns(T0),
          open: 100_000_000_000n,
          high: 101_500_000_000n,
          low: 99_000_000_000n,
          close: 101_000_000_000n,
          volume: 12n,
        }),
      ]),
      'ohlcv-1m',
      ID,
    ) as RecordOf<'ohlcv-1m'>[]
    expect(bar[0]).toMatchObject({ high: 101_500_000_000n, volume: 12_000_000_000n })
    const [book] = decodeDbn(
      Buffer.concat([
        metadata(SCHEMA_ID['mbp-1'], 2),
        mbp1({ ts: ns(T0), bid: 99_990_000_000n, ask: 100_010_000_000n, bidSize: 5, askSize: 7, sequence: 9 }),
      ]),
      'mbp-1',
      ID,
    ) as RecordOf<'mbp-1'>[]
    expect(book).toMatchObject({
      price: 0x7fff_ffff_ffff_ffffn,
      action: 'N',
      flags: 128,
      levels: [{ bid_px: 99_990_000_000n, ask_sz: 7_000_000_000n, bid_ct: 3, ask_ct: 4 }],
    })
  })

  it('不对的文件报 unavailable 并写原因：不是 DBN、schema 对不上、半条记录、不认的版本、成交的 action 不是 T', () => {
    const reason = (bytes: Buffer, schema: 'trades' | 'ohlcv-1m' = 'trades') => {
      try {
        decodeDbn(bytes, schema, ID)
        return 'ok'
      } catch (error) {
        return error instanceof DataSourceError ? `${error.code}:${error.message}` : String(error)
      }
    }
    expect(reason(Buffer.from('not a dbn file at all'))).toContain('unavailable')
    expect(reason(file, 'ohlcv-1m')).toContain('schema')
    expect(reason(file.subarray(0, file.length - 10))).toContain('不完整')
    expect(reason(Buffer.concat([metadata(SCHEMA_ID.trades, 9), trades[0]!]))).toContain('版本')
    const wrong = Buffer.from(trades[0]!)
    wrong.write('X', 28, 'ascii')
    expect(reason(Buffer.concat([metadata(SCHEMA_ID.trades), wrong]))).toContain('action')
  })

  it('一个文件里有两个 instrument_id：拒绝并写明，不把两个品种的记录混成一个品种', () => {
    const other = Buffer.from(trades[1]!)
    other.writeUInt32LE(43, 4)
    const mixed = Buffer.concat([metadata(SCHEMA_ID.trades), trades[0]!, other])
    expect(() => decodeDbn(mixed, 'trades', ID)).toThrow(/instrument_id/)
  })
})

describe('CSV 读取', () => {
  it('引号里的逗号、换行、双引号；CRLF；BOM；分隔符可换', () => {
    expect(parseCsv('﻿a,b\r\n1,"x,y"\r\n2,"line1\nline2 ""q"""\r\n')).toEqual([
      { a: '1', b: 'x,y' },
      { a: '2', b: 'line1\nline2 "q"' },
    ])
    expect(parseCsv('a;b\n1;2', ';')).toEqual([{ a: '1', b: '2' }])
    expect(parseCsv('')).toEqual([])
  })
  it('列数对不上、引号没闭合：整个文件报错，不补空不丢行', () => {
    expect(() => parseCsv('a,b\n1')).toThrow(/第 2 行/)
    expect(() => parseCsv('a,b\n1,"2')).toThrow(/引号/)
  })
  it('报错的行号是文件里的行：空行、引号里的换行、CRLF 都数', () => {
    // 第 1 行表头，第 2 行空，第 3 行好的，第 4～5 行一个带换行的好的格子，第 6 行空，第 7 行列数不对
    expect(() => parseCsv('a,b\n\n1,2\n3,"x\ny"\n\n4\n')).toThrow(/第 7 行/)
    expect(() => parseCsv('a,b\r\n1,2\r\n\r\n3\r\n')).toThrow(/第 4 行/)
    expect(() => parseCsv('a,b\r1,2\r3\r')).toThrow(/第 3 行/)
    expect(() => parseCsv('a,b\n1,"x\r\ny"\n3\n')).toThrow(/第 4 行/)
  })
})

const YAML = (extra = '') => `
id: files-demo
name: Local files
venue: XFILES
dir: ${dir}
instruments:
  - { code: BTCUSDT, base: BTC, quote: USDT, tick: 0.01, precision: 2 }
records:
  ohlcv-1m:
    file:
      format: csv
      path: '{code}.ohlcv-1m.csv'
      field_map: { ts: ts_event, o: open, h: high, l: low, c: close, v: volume }
      formats: { ts_event: epoch_ms }
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:00:00Z', end: '2026-10-06T09:10:00Z', min_records: 10 }
  trades:
    file: { format: dbn, path: '{code}.trades.dbn.zst' }
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:00:00Z', end: '2026-10-06T09:03:20Z', min_records: 20 }
  mbp-1:
    file:
      format: parquet
      path: '{code}.mbp-1.parquet'
      field_map: { t: ts_event, bid: bid_px, ask: ask_px, bsz: bid_sz, asz: ask_sz }
      formats: { ts_event: epoch_ms }
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:00:00Z', end: '2026-10-06T09:10:00Z', min_records: 10 }
${extra}`

async function writeFiles(mutate: { csv?: (rows: string[]) => string[] } = {}) {
  const rows = ['ts,o,h,l,c,v']
  for (let i = 0; i < 10; i += 1) rows.push(`${T0 + i * MINUTE},${100 + i},${102 + i},${99 + i},${101 + i},${1.5 + i}`)
  await writeFile(join(dir, 'BTCUSDT.ohlcv-1m.csv'), (mutate.csv?.(rows) ?? rows).join('\n'))
  const trades = Array.from({ length: 20 }, (_, i) =>
    trade({ ts: ns(T0 + i * 10_000), price: price(i), size: (i % 3) + 1, side: i % 2 ? 'A' : 'B', sequence: i }),
  )
  await writeFile(
    join(dir, 'BTCUSDT.trades.dbn.zst'),
    zstdFrame(Buffer.concat([metadata(SCHEMA_ID.trades), ...trades])),
  )
  const parquet = parquetWriteBuffer({
    columnData: [
      { name: 't', data: BigInt64Array.from({ length: 10 }, (_, i) => BigInt(T0 + i * MINUTE)), type: 'INT64' },
      { name: 'bid', data: Array.from({ length: 10 }, (_, i) => 99.5 + i), type: 'DOUBLE' },
      { name: 'ask', data: Array.from({ length: 10 }, (_, i) => 100.5 + i), type: 'DOUBLE' },
      { name: 'bsz', data: Array.from({ length: 10 }, (_, i) => i + 1), type: 'DOUBLE' },
      { name: 'asz', data: Array.from({ length: 10 }, (_, i) => i + 2), type: 'DOUBLE' },
    ],
  })
  await writeFile(join(dir, 'BTCUSDT.mbp-1.parquet'), new Uint8Array(parquet))
}

const configOf = (text: string) => {
  const parsed = parseConfig(text, { venues: ['XFILES'] })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
  return parsed.config
}
const window = (from: number, to: number) => ({ start: ns(T0 + from * MINUTE), end: ns(T0 + to * MINUTE) })

describe('本地文件作为源', () => {
  it('三种格式都读成 0044 的记录：CSV 的小数精确、Parquet 的列照映射、DBN 的成交；[start, end) 与 limit 照常', async () => {
    await writeFiles()
    const source = createRecordSource(configOf(YAML()), { clock })
    const bars = (await source.request!({
      schema: 'ohlcv-1m',
      instrument: ID,
      ...window(2, 5),
    })) as RecordOf<'ohlcv-1m'>[]
    expect(bars.map((bar) => bar.hd.ts_event)).toEqual([2, 3, 4].map((i) => ns(T0 + i * MINUTE)))
    expect(bars[0]).toMatchObject({ open: 102_000_000_000n, close: 103_000_000_000n, volume: 3_500_000_000n })
    const books = (await source.request!({
      schema: 'mbp-1',
      instrument: ID,
      ...window(0, 10),
      limit: 3,
    })) as RecordOf<'mbp-1'>[]
    expect(books).toHaveLength(3)
    expect(books[1]!.levels[0]).toMatchObject({
      bid_px: 100_500_000_000n,
      ask_px: 101_500_000_000n,
      bid_sz: 2_000_000_000n,
    })
    const trades = await source.request!({ schema: 'trades', instrument: ID, ...window(0, 1) })
    expect(trades).toHaveLength(6)
    expect(source.capabilities().map((c) => `${c.schema}:${c.mode}`)).toEqual([
      'ohlcv-1m:history',
      'trades:history',
      'mbp-1:history',
    ])
  })

  it('没有的文件、不认识的品种：unavailable 带原因、unknown_instrument；订阅（没有实时）是 unsupported', async () => {
    const source = createRecordSource(configOf(YAML()), { clock })
    await expect(source.request!({ schema: 'trades', instrument: ID, ...window(0, 1) })).rejects.toMatchObject({
      code: 'unavailable',
      message: expect.stringContaining('BTCUSDT.trades.dbn.zst'),
    })
    await expect(
      source.request!({ schema: 'trades', instrument: 'NOPE.XFILES', ...window(0, 1) }),
    ).rejects.toMatchObject({ code: 'unknown_instrument' })
    expect(() => source.subscribe!({ schema: 'trades', instrument: ID }, () => {})).toThrowError(
      expect.objectContaining({ code: 'unsupported' }),
    )
  })

  it('只读目录里的文件：符号链接指到目录外的读不了', async () => {
    await writeFiles()
    const outside = await mkdtemp(join(tmpdir(), 'katana-outside-'))
    try {
      await writeFile(join(outside, 'secret.csv'), 'ts,o,h,l,c,v\n1,1,1,1,1,1')
      await mkdir(join(dir, 'sub'), { recursive: true })
      await rm(join(dir, 'BTCUSDT.ohlcv-1m.csv'))
      await symlink(join(outside, 'secret.csv'), join(dir, 'BTCUSDT.ohlcv-1m.csv'))
      const source = createRecordSource(configOf(YAML()), { clock })
      await expect(source.request!({ schema: 'ohlcv-1m', instrument: ID, ...window(0, 1) })).rejects.toMatchObject({
        code: 'unavailable',
        message: expect.stringContaining('跑出'),
      })
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('配置：路径不许绝对、带 ..、没有 {code}；dbn 不许再写字段映射；history 与 file 不能同时写；poll 要配 history；没有 dir', () => {
    const problems = (text: string) => {
      const parsed = parseConfig(text, { venues: ['XFILES'] })
      return parsed.ok ? [] : parsed.problems.map((problem) => `${problem.path.join('.')}:${problem.code}`)
    }
    expect(problems(YAML().replace("path: '{code}.trades.dbn.zst'", "path: '/etc/{code}'"))).toContain(
      'records.trades.file.path:bad_template',
    )
    expect(problems(YAML().replace("'{code}.trades.dbn.zst'", "'../{code}.dbn'"))).toContain(
      'records.trades.file.path:bad_template',
    )
    expect(problems(YAML().replace("'{code}.trades.dbn.zst'", "'fixed.dbn'"))).toContain(
      'records.trades.file.path:bad_template',
    )
    expect(
      problems(YAML().replace('file: { format: dbn, path', 'file: { format: dbn, field_map: { a: price }, path')),
    ).toContain('records.trades.file:bad_source')
    expect(problems(YAML().replace(`dir: ${dir}\n`, ''))).toContain('dir:bad_source')
    expect(
      problems(
        YAML().replace('    file: { format: dbn,', '    poll: { interval: 5, lookback: 60 }\n    file: { format: dbn,'),
      ),
    ).toContain('records.trades.poll:bad_source')
  })

  it('dir 不许是根目录或用户主目录本身（授权太宽），主目录底下具体的数据目录可以', () => {
    const detailOf = (target: string) => {
      const parsed = parseConfig(YAML().replace(`dir: ${dir}`, `dir: ${target}`), { venues: ['XFILES'] })
      return parsed.ok ? [] : parsed.problems.filter((problem) => problem.path.join('.') === 'dir')
    }
    expect(detailOf('/')).toEqual([{ path: ['dir'], code: 'unsafe_dir', detail: 'root' }])
    expect(detailOf('/etc/..')).toEqual([{ path: ['dir'], code: 'unsafe_dir', detail: 'root' }])
    expect(detailOf(homedir())).toEqual([{ path: ['dir'], code: 'unsafe_dir', detail: 'home' }])
    expect(detailOf(`${homedir()}/`)).toHaveLength(1)
    expect(detailOf(`${homedir()}/market-data`)).toEqual([])
    expect(detailOf(dir)).toEqual([])
  })

  it('dir 先解开符号链接再判，主目录的上级（如 /home）也不许：指向主目录或它上级的链接绕不过去（#2258）', async () => {
    // 假的主目录：<tmp>/users/alice，免得依赖这台机器的真主目录在哪。os.homedir 在 POSIX 上读 HOME、在 Windows 上读 USERPROFILE（libuv 的 uv_os_homedir），两个都指过去。
    const users = join(dir, 'users')
    const home = join(users, 'alice')
    await mkdir(home, { recursive: true })
    await mkdir(join(home, 'market-data'))
    await symlink(home, join(dir, 'to-home'))
    await symlink(users, join(dir, 'to-users'))
    await symlink(join(home, 'market-data'), join(dir, 'to-data'))
    vi.stubEnv('HOME', home)
    vi.stubEnv('USERPROFILE', home)
    try {
      const detailOf = (target: string) => {
        const parsed = parseConfig(YAML().replace(`dir: ${dir}`, `dir: ${target}`), { venues: ['XFILES'] })
        return parsed.ok ? [] : parsed.problems.filter((problem) => problem.path.join('.') === 'dir')
      }
      const unsafe = (detail: string) => [{ path: ['dir'], code: 'unsafe_dir', detail }]
      expect(detailOf(home)).toEqual(unsafe('home'))
      expect(detailOf(join(dir, 'to-home'))).toEqual(unsafe('home'))
      expect(detailOf(users)).toEqual(unsafe('home_parent'))
      expect(detailOf(join(dir, 'to-users'))).toEqual(unsafe('home_parent'))
      expect(detailOf(join(dir, 'to-data'))).toEqual([])
      expect(detailOf(join(home, 'market-data'))).toEqual([])
      // tmp 目录本身是主目录的上级，也不许；没有的路径按字面算，不报错
      expect(detailOf(dir)).toEqual(unsafe('home_parent'))
      expect(detailOf(join(dir, 'not-created-yet'))).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('登记前过准入：好的文件存上，图表取得到；CSV 里一行最高价低于收盘被拒并写明哪一行；缺 close 列被拒', async () => {
    await writeFiles()
    const custom = createCustomSources({ reserved: [], venues: () => ['XFILES'] })
    const saved = await custom.save(YAML())
    expect(saved.ok).toBe(true)
    expect(custom.admission('files-demo')).toMatchObject({
      ok: true,
      schemas: [
        { schema: 'ohlcv-1m', mode: 'history', ok: true },
        { schema: 'trades', mode: 'history', ok: true },
        { schema: 'mbp-1', mode: 'history', ok: true },
      ],
    })
    const scope = createScope(adapterSet([], custom), clock)
    const served = scope.resolve('files-demo', clock)!
    const bars = await served.feed!.getBars({
      symbol: ID,
      interval: 'M1',
      limit: 5,
      end: T0 + 9 * MINUTE,
      signal: new AbortController().signal,
    })
    expect(bars.map((bar) => bar.time)).toEqual([5, 6, 7, 8, 9].map((i) => T0 + i * MINUTE))
    expect(bars[0]).toMatchObject({ open: 105, high: 107, low: 104, close: 106, volume: 6.5 })

    await writeFiles({ csv: (rows) => rows.map((row, i) => (i === 4 ? row.replace(/,10[0-9],/, ',50,') : row)) })
    const refused = await createCustomSources({ reserved: [], venues: () => ['XFILES'] }).save(YAML())
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.problems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['records', 'ohlcv-1m'],
            code: 'admission',
            detail: expect.stringContaining('ohlc-order[3]'),
          }),
        ]),
      )
    }
    const noClose = await createCustomSources({ reserved: [], venues: () => ['XFILES'] }).save(
      YAML().replace(', c: close', ''),
    )
    expect(noClose.ok).toBe(false)
  })
})
