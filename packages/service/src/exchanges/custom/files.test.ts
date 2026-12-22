// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258 第 5 步）：本地文件源。DBN（trades、mbp-1、ohlcv，含 zstd 多帧与可跳过帧）、CSV、Parquet 读出来是 0044 的记录，
// 数值精确；范围外的路径读不了；登记前过一致性准入（文件里一行不对，被拒并写明哪一行）；登记后图表取得到。临时目录，不连外网。
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, parse, sep } from 'node:path'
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
import { filePathOf, readVerified } from './files.ts'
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
    // 假的主目录：以 root 跑时真主目录 /root 在系统目录表里，「主目录底下可以」那条就判不出来
    const fakeHome = `${dir}-home`
    vi.stubEnv('HOME', fakeHome)
    vi.stubEnv('USERPROFILE', fakeHome)
    const detailOf = (target: string) => {
      const parsed = parseConfig(YAML().replace(`dir: ${dir}`, `dir: ${target}`), { venues: ['XFILES'] })
      return parsed.ok ? [] : parsed.problems.filter((problem) => problem.path.join('.') === 'dir')
    }
    // 根目录：POSIX 是 /；Windows 是带盘符的 C:\（只写 / 在 Windows 上是「当前盘的根」，算相对路径，另有测试）
    const root = parse(dir).root
    expect(detailOf(root)).toEqual([{ path: ['dir'], code: 'unsafe_dir', detail: 'root' }])
    expect(detailOf(`${root}etc${sep}..`)).toEqual([{ path: ['dir'], code: 'unsafe_dir', detail: 'root' }])
    expect(detailOf(homedir())).toEqual([{ path: ['dir'], code: 'unsafe_dir', detail: 'home' }])
    expect(detailOf(`${homedir()}/`)).toHaveLength(1)
    expect(detailOf(`${homedir()}/market-data`)).toEqual([])
    expect(detailOf(dir)).toEqual([])
    vi.unstubAllEnvs()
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

  describe('dir 能给多宽（#2262 审查）', () => {
    // dir 在 YAML 里加引号写：尾随空格、反斜杠都原样进配置
    const quoted = (target: string) => `'${target.replaceAll("'", "''")}'`
    const detailOf = (target: string, protectedDirs: readonly string[] = []) => {
      const parsed = parseConfig(YAML().replace(`dir: ${dir}`, `dir: ${quoted(target)}`), {
        venues: ['XFILES'],
        protectedDirs,
      })
      return parsed.ok ? [] : parsed.problems.filter((problem) => problem.path.join('.') === 'dir')
    }
    const unsafe = (detail: string) => [{ path: ['dir'], code: 'unsafe_dir', detail }]

    it.runIf(process.platform === 'win32')(
      'Windows：大小写、正反斜杠、..、尾随的点与空格都绕不过主目录与它的上级；UNC、设备路径、没有盘符的都不收',
      () => {
        const home = homedir()
        for (const target of [
          home.toUpperCase(),
          home.toLowerCase(),
          home.replaceAll('\\', '/'),
          `${home}.`,
          `${home} `,
          `${home}\\..\\${basename(home).toUpperCase()}`,
        ])
          expect(detailOf(target), target).toEqual(unsafe('home'))
        expect(detailOf(dirname(home).toUpperCase())).toEqual(unsafe('home_parent'))
        expect(detailOf(`${dirname(home)}.`)).toEqual(unsafe('home_parent'))
        const drive = home.slice(0, 1)
        for (const target of [
          `\\\\localhost\\${drive}$\\${home.slice(3)}`,
          `//localhost/${drive}$/${home.slice(3).replaceAll('\\', '/')}`,
          `\\\\?\\${home}`,
          `\\\\.\\${home}`,
          home.slice(2),
          '/',
          `${drive}:${basename(home)}`,
        ])
          expect(detailOf(target), target).toEqual(unsafe('relative'))
        expect(detailOf(join(home, 'AppData', 'Roaming'))).toEqual(unsafe('app_data'))
        expect(detailOf(join(home, 'appdata', 'LOCAL', 'not-created-yet'))).toEqual(unsafe('app_data'))
        expect(detailOf(process.env.SystemRoot ?? 'C:\\Windows')).toEqual(unsafe('system'))
        expect(detailOf(join(home, 'market-data'))).toEqual([])
      },
    )

    it.runIf(process.platform !== 'win32')('POSIX：系统目录不收', () => {
      expect(detailOf('/etc')).toEqual(unsafe('system'))
      expect(detailOf('/proc/self')).toEqual(unsafe('system'))
    })

    it('不是绝对路径的不收（. 与 .. 会按服务的工作目录算，~ 不展开）；点开头的目录（~/.ssh、~/.aws 这类）不收', async () => {
      for (const target of ['.', '..', '~/market-data', 'market-data', './x'])
        expect(detailOf(target), target).toEqual(unsafe('relative'))
      await mkdir(join(dir, '.ssh'))
      expect(detailOf(join(dir, '.ssh'))).toEqual(unsafe('hidden'))
      expect(detailOf(join(dir, '.aws', 'not-created-yet'))).toEqual(unsafe('hidden'))
      await symlink(join(dir, '.ssh'), join(dir, 'keys'))
      expect(detailOf(join(dir, 'keys'))).toEqual(unsafe('hidden'))
      expect(detailOf(dir)).toEqual([])
    })

    it('服务自己的数据目录（保险箱、令牌文件在里面）：它本身、里面、它的上级都不收', async () => {
      const data = join(dir, 'service-data')
      await mkdir(join(data, 'secrets'), { recursive: true })
      expect(detailOf(data, [data])).toEqual(unsafe('app_data'))
      expect(detailOf(join(data, 'secrets'), [data])).toEqual(unsafe('app_data'))
      expect(detailOf(dir, [data])).toEqual(unsafe('app_data'))
      expect(detailOf(join(dir, 'market-data'), [data])).toEqual([])
      // 存的时候用的是服务的数据目录
      await mkdir(join(data, 'files'))
      const saved = await createCustomSources({ dataDir: data, reserved: [], venues: () => ['XFILES'] }).save(
        YAML().replace(`dir: ${dir}`, `dir: ${quoted(join(data, 'files'))}`),
      )
      expect(saved.ok ? [] : saved.problems.filter((problem) => problem.path.join('.') === 'dir')).toEqual(
        unsafe('app_data'),
      )
    })
  })

  describe('读文件时再判一遍（#2262 审查）', () => {
    it('配置存上之后目录变了也读不了：读的时候按同一套规则判 dir', async () => {
      await writeFiles()
      const config = configOf(YAML())
      const source = createRecordSource({ ...config, dir: homedir() }, { clock })
      await expect(source.request!({ schema: 'ohlcv-1m', instrument: ID, ...window(0, 1) })).rejects.toMatchObject({
        code: 'unavailable',
        message: expect.stringContaining('不能用作本地文件源的目录'),
      })
    })

    it('链接解开后落在点开头的目录里、或扩展名对不上格式的，读不了', async () => {
      await writeFiles()
      const csv = join(dir, 'BTCUSDT.ohlcv-1m.csv')
      const text = await readFile(csv, 'utf8')
      await mkdir(join(dir, '.private'))
      await writeFile(join(dir, '.private', 'bars.csv'), text)
      await writeFile(join(dir, 'bars-without-extension'), text)
      const source = createRecordSource(configOf(YAML()), { clock })
      const read = () => source.request!({ schema: 'ohlcv-1m', instrument: ID, ...window(0, 1) })
      await rm(csv)
      await symlink(join(dir, '.private', 'bars.csv'), csv)
      await expect(read()).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('点开头') })
      await rm(csv)
      await symlink(join(dir, 'bars-without-extension'), csv)
      await expect(read()).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('.csv') })
    })

    it('检查之后、打开之前文件被换成指向目录外的链接：打开后核对，读不了', async () => {
      const outside = await mkdtemp(join(tmpdir(), 'katana-outside-'))
      try {
        await writeFile(join(outside, 'secret.csv'), 'ts,o,h,l,c,v\n1,1,1,1,1,1')
        await writeFile(join(dir, 'BTCUSDT.csv'), 'ts,o,h,l,c,v\n2,2,2,2,2,2')
        const paths = await filePathOf(dir, '{code}.csv', 'BTCUSDT', 'csv')
        // 检查过了，攻击者在这里把文件换成链接
        await rm(join(dir, 'BTCUSDT.csv'))
        await symlink(join(outside, 'secret.csv'), join(dir, 'BTCUSDT.csv'))
        await expect(readVerified(paths, 1024)).rejects.toMatchObject({
          code: 'unavailable',
          message: expect.stringContaining('变了'),
        })
      } finally {
        await rm(outside, { recursive: true, force: true })
      }
    })

    it('文件超过整读的上限：读之前按大小拒绝，写明大小与上限', async () => {
      await writeFiles()
      const source = createRecordSource(configOf(YAML()), { clock, maxFileBytes: 64 })
      await expect(source.request!({ schema: 'ohlcv-1m', instrument: ID, ...window(0, 1) })).rejects.toMatchObject({
        code: 'unavailable',
        message: expect.stringContaining('上限'),
      })
    })

    it('配置：文件名的扩展名要对上格式（不分大小写）；路径里不许有点开头的目录；分隔符只能是逗号、分号、制表符、竖线', () => {
      const problems = (text: string) => {
        const parsed = parseConfig(text, { venues: ['XFILES'] })
        return parsed.ok ? [] : parsed.problems.map((problem) => `${problem.path.join('.')}:${problem.code}`)
      }
      expect(problems(YAML().replace("'{code}.trades.dbn.zst'", "'{code}'"))).toEqual([
        'records.trades.file.path:bad_extension',
      ])
      expect(problems(YAML().replace("'{code}.trades.dbn.zst'", "'{code}.csv'"))).toEqual([
        'records.trades.file.path:bad_extension',
      ])
      expect(problems(YAML().replace("'{code}.ohlcv-1m.csv'", "'{code}.txt'"))).toEqual([
        'records.ohlcv-1m.file.path:bad_extension',
      ])
      expect(problems(YAML().replace("'{code}.trades.dbn.zst'", "'{code}.DBN'"))).toEqual([])
      expect(problems(YAML().replace("'{code}.ohlcv-1m.csv'", "'bars/{code}.TSV'"))).toEqual([])
      expect(problems(YAML().replace("'{code}.ohlcv-1m.csv'", "'.cache/{code}.csv'"))).toEqual([
        'records.ohlcv-1m.file.path:bad_template',
      ])
      expect(problems(YAML().replace('      format: csv\n', "      format: csv\n      delimiter: 'x'\n"))).toEqual([
        'records.ohlcv-1m.file.delimiter:schema',
      ])
      for (const delimiter of ["','", "';'", '"\\t"', "'|'"])
        expect(
          problems(YAML().replace('      format: csv\n', `      format: csv\n      delimiter: ${delimiter}\n`)),
          delimiter,
        ).toEqual([])
    })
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
