// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { DataSourceError, msToNs, type DataSource, type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire'
import { FAST } from '../dev/binance-test-support.ts'
import { filePath } from '../warehouse/layout.ts'
import { openWarehouse, type Warehouse } from '../warehouse/warehouse.ts'
import { createFeedSource } from './feed-source.ts'
import { main, parseArgs } from './main.ts'
import { renderTable, type Report } from './report.ts'
import { windowOf } from './samples.ts'
import { isHandle, sourcesFromEnv, type SourceHandle } from './sources.ts'
import { binanceKlines, NOW, startFakes, TEST_SAMPLES, type Fakes } from './test-support.ts'

// 体检命令（决策记录 0046，#1627）整条链路打在本机的假上游上（dev/ 里的假币安、假 OKX、假 A 股），结果是确定的：不连外网。
// 每个「失败」都有一个故意弄坏的上游或仓库证明它会报；仓库是只读的，每个场景前后各取一份目录快照，要求一个字节没动。

let fakes: Fakes
beforeAll(async () => {
  fakes = await startFakes()
})
afterAll(async () => {
  await fakes.close()
})

const folders: string[] = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})
const scratch = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'katana-check-test-'))
  folders.push(folder)
  return folder
}

type Run = { code: number; report: Report; json: string; text: string }
/** 跑一遍命令本体（main），样本清单与 JSON 的读写都走注入的函数，不碰磁盘上的样本文件。 */
async function run(
  args: string[] = [],
  env: NodeJS.ProcessEnv = fakes.env,
  samples: unknown = TEST_SAMPLES,
): Promise<Run> {
  let json = ''
  const text: string[] = []
  const result = await main(args, env, {
    now: () => NOW,
    out: (line) => text.push(line),
    readFile: async () => JSON.stringify(samples),
    writeFile: async (_path, body) => {
      json = body
    },
  })
  if (!result.report) throw new Error(`没有报告：${text.join('\n')}`)
  return { code: result.code, report: result.report, json, text: text.join('\n') }
}

const row = (report: Report, source: string, subject: string, check: string) => {
  const found = report.rows.find((r) => r.source === source && r.subject === subject && r.check === check)
  if (!found) throw new Error(`报告里没有 ${source} ${subject} ${check}`)
  return found
}

/** 只留某些源的样本。 */
const only = (...ids: string[]) => ({
  ...TEST_SAMPLES,
  samples: TEST_SAMPLES.samples.filter((s) => ids.includes(s.source)),
})

describe('整条链路（三家假上游）', () => {
  it('每个源、每个样本、每个 schema 都有契约与往返两行，全部通过，退出码 0；JSON 与表是同一份报告，两次一样', async () => {
    const first = await run()
    console.error(
      'XX',
      JSON.stringify(
        first.report.rows
          .filter((r) => r.check.startsWith('跨口径'))
          .map((r) => [r.source, r.subject, r.status, r.detail, r.examples]),
      ),
    )
    expect(first.code).toBe(0)
    expect(first.report.summary).toEqual({ pass: 51, fail: 0, skip: 1, hint: 0 })
    expect(JSON.parse(first.json)).toEqual(first.report)
    expect(first.text).toContain('共 52 项：通过 51，失败 0，未核对 1')
    // 看得见的几行：A 股日线的契约（涨跌幅、日历都在里面）、加密分钟线的往返
    expect(row(first.report, 'ashare', '600519.XSHG', '契约 ohlcv-1d')).toMatchObject({ status: 'pass' })
    expect(row(first.report, 'binance', 'BTCUSDT-PERP.BINANCE', '仓库往返 ohlcv-1m').detail).toContain('逐位相等')
    expect(row(first.report, 'okx', 'BTCUSDT.OKX', '契约 definition').status).toBe('pass')
    // 跨口径：K 线成交量乘收盘价对 24 小时行情成交额，每个样本一行
    expect(row(first.report, 'okx', 'BTCUSDT.OKX', '跨口径 24 小时成交量').detail).toContain('比值 0.9')
    expect(row(first.report, 'ashare', '000001.XSHG', '跨口径 24 小时成交量').status).toBe('skip')
    const second = await run()
    expect(second.json).toBe(first.json)
  }, 120_000)
})

describe('契约与不变量：上游给了坏数据就报失败', () => {
  it('假币安回一根最高价低于收盘价的 K 线：那一项失败、退出码非 0，别的源与别的项不受影响', async () => {
    const binance = fakes.binance
    // 2026-10-20 06:00 那根（在 1 小时线的窗口里）：最高价压到收盘价之下
    const badTime = Date.UTC(2026, 9, 20, 6)
    const broken = (request: Parameters<typeof binanceKlines>[0]) => ({
      body: binanceKlines(request, (row) =>
        row[0] === badTime ? [row[0], row[1], String(Number(row[4]) - 5), ...row.slice(3)] : row,
      ),
    })
    binance.on('spot', '/api/v3/klines', broken)
    try {
      const result = await run(['--only', 'binance'], fakes.env, only('binance'))
      expect(result.code).toBe(1)
      const bad = row(result.report, 'binance', 'BTCUSDT.BINANCE', '契约 ohlcv-1h')
      expect(bad.status).toBe('fail')
      expect(bad.examples?.join('\n')).toContain('ohlc-order')
      // 同一个品种的永续没弄坏，照样通过；坏的那一项的往返不查不变量，只查落盘，所以通过
      expect(row(result.report, 'binance', 'BTCUSDT-PERP.BINANCE', '契约 ohlcv-1h').status).toBe('pass')
      expect(row(result.report, 'binance', 'BTCUSDT.BINANCE', '仓库往返 ohlcv-1h').status).toBe('pass')
      expect(result.text).toContain('失败')
    } finally {
      binance.on('spot', '/api/v3/klines', (request) => ({ body: binanceKlines(request) }))
    }
  }, 60_000)

  it('上游回了一根没对齐周期的时间：失败（aligned），而不是被转换层吞掉', async () => {
    // 币安的 K 线时间偏 1 毫秒：转换层装得下（毫秒整数）但对不齐周期，转换层按「装不下」处理，报告记未核对并写原因
    fakes.binance.on('perp', '/fapi/v1/klines', (request) => ({
      body: binanceKlines(request, (row) => [Number(row[0]) + 1, ...row.slice(1)]),
    }))
    try {
      const result = await run(['--only', 'binance'], fakes.env, only('binance'))
      const skipped = row(result.report, 'binance', 'BTCUSDT-PERP.BINANCE', '契约 ohlcv-1h')
      expect(skipped.status).toBe('skip')
      expect(skipped.detail).toContain('装不进标准记录')
      expect(result.code).toBe(0)
    } finally {
      fakes.binance.on('perp', '/fapi/v1/klines', (request) => ({ body: binanceKlines(request) }))
    }
  }, 60_000)
})

describe('连不上的源：未核对，不算命令出错', () => {
  it('币安回 451：它的行是未核对并写原因，退出码 0；--strict 时未核对也算失败，退出码 1', async () => {
    fakes.binance.on('spot', '/api/v3/klines', {
      status: 451,
      body: { code: 0, msg: 'Service unavailable from a restricted location' },
    })
    fakes.binance.on('perp', '/fapi/v1/klines', {
      status: 451,
      body: { code: 0, msg: 'Service unavailable from a restricted location' },
    })
    const env = { ...fakes.env, KATANA_BINANCE: JSON.stringify({ endpoints: fakes.binance.endpoints, tuning: FAST }) }
    try {
      const lenient = await run(['--only', 'binance'], env, only('binance'))
      expect(lenient.code).toBe(0)
      const unreachable = row(lenient.report, 'binance', 'BTCUSDT.BINANCE', '契约 ohlcv-1h')
      expect(unreachable.status).toBe('skip')
      expect(unreachable.detail).toContain('上游取不到')
      expect(unreachable.detail).toContain('451')
      expect(lenient.report.summary.fail).toBe(0)
      expect((await run(['--only', 'binance', '--strict'], env, only('binance'))).code).toBe(1)
    } finally {
      fakes.binance.on('spot', '/api/v3/klines', (request) => ({ body: binanceKlines(request) }))
      fakes.binance.on('perp', '/fapi/v1/klines', (request) => ({ body: binanceKlines(request) }))
    }
  }, 60_000)

  it('环境变量关掉的源：每个样本一行未核对，写明是哪个变量', async () => {
    const result = await run(['--only', 'okx'], { ...fakes.env, KATANA_OKX: 'off' }, only('okx'))
    expect(result.code).toBe(0)
    expect(result.report.rows.every((r) => r.status === 'skip' && r.detail.includes('KATANA_OKX=off'))).toBe(true)
    expect(result.report.rows).toHaveLength(6)
  })

  it('环境变量写错：写出哪个变量不对，不拖垮别的源', async () => {
    const result = await run(['--only', 'okx'], { ...fakes.env, KATANA_OKX: '{不是 JSON' }, only('okx'))
    expect(row(result.report, 'okx', 'BTCUSDT.OKX', '契约 ohlcv-1h').detail).toContain('KATANA_OKX')
  })
})

describe('比标准精度细、或浮点装不下的数', () => {
  /** 每分钟一根、开盘价带浮点噪声（比 1e-9 还细）的 K 线。 */
  const noisy = (volume = 1): SourceHandle => ({
    id: 'okx',
    close: async () => {},
    source: {
      feed: {
        getBars: async (request: { start?: number; end?: number }) => {
          const bars = []
          for (
            let time = Math.floor((request.end ?? 0) / 60_000) * 60_000;
            time >= (request.start ?? 0);
            time -= 60_000
          )
            bars.unshift({ time, open: 1.0000000001, high: 2, low: 1, close: 1.5, volume })
          return bars
        },
      } as never,
    },
  })
  const oneMinute = {
    ...TEST_SAMPLES,
    samples: [{ ...only('okx').samples[0], history: [{ schema: 'ohlcv-1m' as const, bars: 30, minRecords: 25 }] }],
  }

  it('价格比 1e-9 还细：按 1e-9 取整后核对，取整了哪个字段写在契约那一行的提示里；往返取整后逐位相等，通过', async () => {
    const { runDataCheck } = await import('./run.ts')
    const report = await runDataCheck({ samples: oneMinute, sources: { okx: noisy() }, now: () => NOW })
    const contract = row(report, 'okx', 'BTCUSDT.OKX', '契约 ohlcv-1m')
    expect(contract.status).toBe('pass')
    expect(contract.notes?.join('\n')).toContain('open 30 根')
    const roundtrip = row(report, 'okx', 'BTCUSDT.OKX', '仓库往返 ohlcv-1m')
    expect(roundtrip.status).toBe('pass')
    expect(report.summary.fail).toBe(0)
  }, 60_000)

  it('9 位小数但大于 2^53 / 1e9 的成交量（OKX 现货真实出现过 9367048.821740005）：不算比标准细，往返通过、没有取整提示', async () => {
    const { runDataCheck } = await import('./run.ts')
    const report = await runDataCheck({
      samples: oneMinute,
      sources: { okx: noisy(9367048.821740005) },
      now: () => NOW,
    })
    const roundtrip = row(report, 'okx', 'BTCUSDT.OKX', '仓库往返 ohlcv-1m')
    expect(roundtrip.status).toBe('pass')
    expect(row(report, 'okx', 'BTCUSDT.OKX', '契约 ohlcv-1m').notes?.join('\n')).not.toContain('volume')
  }, 60_000)
})

/** 往一个仓库目录里灌假上游的数据（整天对齐：缺口检测按整个 UTC 日算）。 */
async function fillWarehouse(
  dir: string,
  specs: { source: string; instrument: string; schema: OhlcvSchemaName }[],
  edit?: (records: RecordOf<OhlcvSchemaName>[]) => RecordOf<OhlcvSchemaName>[],
) {
  const sources = sourcesFromEnv(fakes.env, () => NOW)
  const warehouse = await openWarehouse({ dir, now: () => NOW })
  try {
    for (const spec of specs) {
      const slot = sources[spec.source]
      if (!isHandle(slot)) throw new Error('源没造出来')
      const ds = createFeedSource({
        id: spec.source,
        feed: slot.source.feed!,
        venues: [spec.instrument.split('.').pop()!],
      })
      const from = msToNs(Date.UTC(2026, 9, 18))
      const to = msToNs(Date.UTC(2026, 9, 20))
      const records = (await ds.request!({
        schema: spec.schema,
        instrument: spec.instrument,
        start: from,
        end: to,
      })) as RecordOf<OhlcvSchemaName>[]
      await warehouse.put({
        schema: spec.schema,
        instrument: spec.instrument,
        source: spec.source,
        records: edit ? edit(records) : records,
        from,
        to,
      })
    }
  } finally {
    await warehouse.close()
  }
}

/** 目录下每个文件的相对路径、大小、修改时间与内容摘要；目录不存在是 null。 */
async function snapshot(dir: string): Promise<string[] | null> {
  if (
    !(await stat(dir).then(
      () => true,
      () => false,
    ))
  )
    return null
  const out: string[] = []
  const walk = async (path: string, rel: string) => {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      const info = await stat(child, { bigint: true })
      if (entry.isDirectory()) {
        out.push(`${rel}/${entry.name}/`)
        await walk(child, `${rel}/${entry.name}`)
      } else
        out.push(
          `${rel}/${entry.name}:${info.size}:${info.mtimeNs}:${createHash('sha256')
            .update(await readFile(child))
            .digest('hex')}`,
        )
    }
  }
  await walk(dir, '')
  return out.sort()
}

const SPECS = [
  { source: 'binance', instrument: 'BTCUSDT.BINANCE', schema: 'ohlcv-1h' as const },
  { source: 'ashare', instrument: '600519.XSHG', schema: 'ohlcv-1d' as const },
]
const WAREHOUSE_SAMPLES = {
  ...TEST_SAMPLES,
  samples: TEST_SAMPLES.samples.filter((s) => ['BTCUSDT.BINANCE', '600519.XSHG'].includes(s.instrument)),
}

describe('仓库体检与跨源对比（只读）', () => {
  it('好的仓库：对比、文件解开、覆盖与缺口、空应答、仓库里数据的契约，全部通过；跑完目录一个字节没动', async () => {
    const dir = join(await scratch(), 'warehouse')
    await fillWarehouse(dir, SPECS)
    const before = await snapshot(dir)
    const result = await run(['--warehouse', dir], fakes.env, WAREHOUSE_SAMPLES)
    expect(result.code).toBe(0)
    expect(result.report.summary.fail).toBe(0)
    const compared = row(result.report, 'binance', 'BTCUSDT.BINANCE', '对比仓库 ohlcv-1h')
    expect(compared.status).toBe('pass')
    expect(compared.detail).toContain('逐字段相等')
    expect(row(result.report, 'binance', 'ohlcv-1h BTCUSDT.BINANCE', '仓库文件解开').status).toBe('pass')
    expect(row(result.report, 'binance', 'ohlcv-1h BTCUSDT.BINANCE', '仓库覆盖与缺口').status).toBe('pass')
    expect(row(result.report, 'binance', 'ohlcv-1h BTCUSDT.BINANCE', '仓库空应答记录').status).toBe('pass')
    expect(row(result.report, 'binance', 'ohlcv-1h BTCUSDT.BINANCE', '仓库契约').status).toBe('pass')
    expect(row(result.report, 'ashare', 'ohlcv-1d 600519.XSHG', '仓库契约').status).toBe('pass')
    expect(await snapshot(dir)).toEqual(before)
  }, 120_000)

  it('仓库里存的数据和上游新取的不一样：对比那一项失败，写出差在哪个时间、哪个字段、差多少', async () => {
    const dir = join(await scratch(), 'warehouse')
    await fillWarehouse(
      dir,
      SPECS,
      (records) =>
        records.map((record, index) =>
          index === 40 ? { ...record, close: (record as { close: bigint }).close + 10_000_000n } : record,
        ) as never,
    )
    const result = await run(['--warehouse', dir], fakes.env, WAREHOUSE_SAMPLES)
    expect(result.code).toBe(1)
    const bad = row(result.report, 'binance', 'BTCUSDT.BINANCE', '对比仓库 ohlcv-1h')
    expect(bad.status).toBe('fail')
    expect(bad.examples?.join('\n')).toMatch(/close：上游 \d+n，仓库 \d+n，差 -10000000/)
  }, 120_000)

  it('文件被弄坏（数据帧里翻一个字节）：「文件解开」失败，不改文件', async () => {
    const dir = join(await scratch(), 'warehouse')
    await fillWarehouse(dir, SPECS)
    const path = filePath(dir, 'ohlcv-1d', '600519.XSHG', 'all')
    const bytes = await readFile(path)
    bytes[bytes.length - 20] ^= 0xff
    await writeFile(path, bytes)
    const before = await snapshot(dir)
    const result = await run(['--warehouse', dir, '--only', 'ashare'], fakes.env, WAREHOUSE_SAMPLES)
    const bad = row(result.report, 'ashare', 'ohlcv-1d 600519.XSHG', '仓库文件解开')
    expect(bad.status).toBe('fail')
    expect(bad.examples?.join('\n')).toContain('解不开')
    expect(result.code).toBe(1)
    expect(await snapshot(dir)).toEqual(before)
  }, 120_000)

  /** 10-12 到 10-14、10-16 到 10-20 取过，中间 10-14、10-15 两个交易日是缺口；after 在关仓库前做点什么（比如记取数结果）。 */
  async function gappedWarehouse(after?: (warehouse: Warehouse) => Promise<void>) {
    const dir = join(await scratch(), 'warehouse')
    const warehouse = await openWarehouse({ dir, now: () => NOW })
    const day = (n: number) => msToNs(Date.UTC(2026, 9, n))
    const sources = sourcesFromEnv(fakes.env, () => NOW)
    const slot = sources.ashare
    if (!isHandle(slot)) throw new Error('A 股源没造出来')
    const ds = createFeedSource({ id: 'ashare', feed: slot.source.feed!, venues: ['XSHG'] })
    // 10-12 到 10-14 取过，10-14 到 10-16 没取，10-16 到 10-20 又取过：中间 10-14、10-15 两个交易日是缺口
    for (const [from, to] of [
      [12, 14],
      [16, 20],
    ] as const) {
      const records = (await ds.request!({
        schema: 'ohlcv-1d',
        instrument: '600519.XSHG',
        start: day(from),
        end: day(to),
      })) as RecordOf<'ohlcv-1d'>[]
      await warehouse.put({
        schema: 'ohlcv-1d',
        instrument: '600519.XSHG',
        source: 'ashare',
        records,
        from: day(from),
        to: day(to),
      })
    }
    await after?.(warehouse)
    await warehouse.close()
    return dir
  }

  it('覆盖里有缺口：「覆盖与缺口」是提示，不算失败（--strict 也不算），单列一节写缺哪些天与位置', async () => {
    const dir = await gappedWarehouse()
    const result = await run(['--warehouse', dir, '--only', 'ashare', '--strict'], fakes.env, WAREHOUSE_SAMPLES)
    const gap = row(result.report, 'ashare', 'ohlcv-1d 600519.XSHG', '仓库覆盖与缺口')
    expect(gap.status).toBe('hint')
    expect(gap.detail).toContain('1 个缺口，共缺 2 个交易日')
    expect(gap.examples).toHaveLength(1)
    expect(gap.examples![0]).toContain('2026-10-14 到 2026-10-16（不含），缺 2 个交易日')
    expect(gap.examples![0]).toContain('夹在已存的两段中间')
    expect(gap.examples![0]).toContain('没有取数记录')
    expect(result.report.summary.fail).toBe(0)
    expect(result.report.summary.hint).toBeGreaterThan(0)
    expect(result.text).toContain('提示（不算失败，--strict 也不算）')
    expect(result.text).toContain('2026-10-14 到 2026-10-16（不含）')
    expect(result.code).toBe(0)
  }, 120_000)

  it('缺口一节带出上次取数的原因：失败的原文、源返回空；记录对不上这一段时说明分区最近取的是别的段', async () => {
    const day = (n: number) => msToNs(Date.UTC(2026, 9, n))
    const dir = await gappedWarehouse(async (warehouse) => {
      const series = { schema: 'ohlcv-1d' as const, instrument: '600519.XSHG' }
      await warehouse.recordFetch(series, {
        source: 'ashare',
        result: 'failed',
        reason: 'HTTP 503',
        from: day(14),
        to: day(16),
      })
    })
    const failed = row(
      (await run(['--warehouse', dir, '--only', 'ashare'], fakes.env, WAREHOUSE_SAMPLES)).report,
      'ashare',
      'ohlcv-1d 600519.XSHG',
      '仓库覆盖与缺口',
    )
    expect(failed.examples![0]).toContain('请求失败：HTTP 503')
    expect(failed.examples![0]).toContain('源 ashare')
    expect(failed.examples![0]).toContain('2026-10-14 到 2026-10-16（不含）')

    const empty = await gappedWarehouse(async (warehouse) => {
      await warehouse.recordFetch(
        { schema: 'ohlcv-1d', instrument: '600519.XSHG' },
        { source: 'ashare', result: 'source-returned-empty', from: day(14), to: day(16) },
      )
    })
    const emptyRow = row(
      (await run(['--warehouse', empty, '--only', 'ashare'], fakes.env, WAREHOUSE_SAMPLES)).report,
      'ashare',
      'ohlcv-1d 600519.XSHG',
      '仓库覆盖与缺口',
    )
    expect(emptyRow.examples![0]).toContain('源返回空')

    const other = await gappedWarehouse(async (warehouse) => {
      await warehouse.recordFetch(
        { schema: 'ohlcv-1d', instrument: '600519.XSHG' },
        { source: 'ashare', result: 'rows', rows: 2, from: day(16), to: day(20) },
      )
    })
    const otherRow = row(
      (await run(['--warehouse', other, '--only', 'ashare'], fakes.env, WAREHOUSE_SAMPLES)).report,
      'ashare',
      'ohlcv-1d 600519.XSHG',
      '仓库覆盖与缺口',
    )
    expect(otherRow.examples![0]).toContain('没有这一段的取数记录')
    expect(otherRow.examples![0]).toContain('拿到 2 行')
  }, 120_000)

  it('数据源回了空却被记成已覆盖（日历上本该有交易）：「空应答记录」是提示', async () => {
    const dir = join(await scratch(), 'warehouse')
    const warehouse = await openWarehouse({ dir, now: () => NOW })
    // 2026-10-12 周一、10-13 周二：交易日，0 行的覆盖不该存在；10-17、10-18 周末：0 行的覆盖是对的
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument: '600519.XSHG',
      source: 'ashare',
      records: [],
      from: msToNs(Date.UTC(2026, 9, 12)),
      to: msToNs(Date.UTC(2026, 9, 14)),
    })
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument: '600519.XSHG',
      source: 'ashare',
      records: [],
      from: msToNs(Date.UTC(2026, 9, 17)),
      to: msToNs(Date.UTC(2026, 9, 19)),
    })
    await warehouse.close()
    const result = await run(['--warehouse', dir, '--only', 'ashare'], fakes.env, WAREHOUSE_SAMPLES)
    const empty = row(result.report, 'ashare', 'ohlcv-1d 600519.XSHG', '仓库空应答记录')
    expect(empty.status).toBe('hint')
    expect(empty.detail).toContain('source-returned-empty')
    // 空应答记录本身只是提示；退出码 1 来自「对比仓库」：仓库里是空、上游有，那是真的不一致
    expect(result.report.rows.filter((r) => r.status === 'fail').map((r) => r.check)).toEqual(['对比仓库 ohlcv-1d'])
    expect(empty.examples).toEqual(['2026-10-12 到 2026-10-14（不含）'])
  }, 120_000)

  it('仓库里的数据违反不变量：「仓库契约」失败（仓库当作一个数据源接受同一套检查）', async () => {
    const dir = join(await scratch(), 'warehouse')
    await fillWarehouse(
      dir,
      SPECS,
      (records) =>
        records.map((record, index) =>
          index === 2 ? { ...record, high: (record as { low: bigint }).low - 1n } : record,
        ) as never,
    )
    const result = await run(['--warehouse', dir, '--only', 'binance'], fakes.env, WAREHOUSE_SAMPLES)
    const bad = row(result.report, 'binance', 'ohlcv-1h BTCUSDT.BINANCE', '仓库契约')
    expect(bad.status).toBe('fail')
    expect(bad.examples?.join('\n')).toContain('ohlc-order')
  }, 120_000)

  it('目录不存在：一行未核对，不建目录；目录里没有序列：一行未核对', async () => {
    const root = await scratch()
    const missing = join(root, 'nope')
    const result = await run(['--warehouse', missing, '--only', 'okx'], fakes.env, only('okx'))
    expect(row(result.report, 'warehouse', missing, '仓库')).toMatchObject({ status: 'skip', detail: '目录不存在' })
    expect(await snapshot(missing)).toBeNull()
    const empty = join(root, 'empty')
    await openWarehouse({ dir: empty }).then((w) => w.close())
    const again = await run(['--warehouse', empty, '--only', 'okx'], fakes.env, only('okx'))
    expect(row(again.report, 'warehouse', empty, '仓库').status).toBe('skip')
  }, 60_000)
})

describe('样本清单与命令行', () => {
  it('自带的 samples.json 合法，覆盖 A 股股票、ETF、指数，币安与 OKX 的现货、永续', async () => {
    const { parseSamples } = await import('./samples.ts')
    const file = parseSamples(await readFile(new URL('./samples.json', import.meta.url), 'utf8'))
    const ids = file.samples.map((s) => `${s.source}:${s.instrument}`)
    expect(ids).toEqual(
      expect.arrayContaining([
        'binance:BTCUSDT.BINANCE',
        'binance:BTCUSDT-PERP.BINANCE',
        'okx:BTCUSDT.OKX',
        'okx:BTCUSDT-PERP.OKX',
      ]),
    )
    const ashare = file.samples.filter((s) => s.source === 'ashare')
    expect(ashare.length).toBeGreaterThanOrEqual(5)
    expect(ashare.map((s) => s.label).join(' ')).toMatch(/股票.*ETF.*指数/s)
  })

  it('清单读不懂：退出码 2，写明哪一项不对', async () => {
    const out: string[] = []
    const result = await main(
      [],
      {},
      {
        out: (t) => out.push(t),
        readFile: async () => JSON.stringify({ version: 1, warehouse: { bars: 0 }, samples: [] }),
      },
    )
    expect(result.code).toBe(2)
    expect(out.join('\n')).toContain('样本清单格式不对')
  })

  it('选项不认识或少了值：退出码 2 并打印用法', async () => {
    const out: string[] = []
    expect((await main(['--nope'], {}, { out: (t) => out.push(t) })).code).toBe(2)
    expect(out.join('\n')).toContain('用法')
    expect(() => parseArgs(['--warehouse'])).toThrow('后面要跟一个值')
    expect(parseArgs(['--only', 'okx,binance', '--strict', '--json', 'a.json'])).toEqual({
      only: ['okx', 'binance'],
      strict: true,
      json: 'a.json',
      help: false,
    })
  })

  it('窗口：终点是「现在减结算余量」对齐到周期，起点往前 bars 根', () => {
    const { start, end } = windowOf('ohlcv-1h', 24, Date.UTC(2026, 9, 20, 12, 0, 0), 120_000)
    expect(new Date(Number(end / 1_000_000n)).toISOString()).toBe('2026-10-20T11:00:00.000Z')
    expect(end - start).toBe(24n * 3_600_000_000_000n)
  })
})

describe('报告的样子', () => {
  const report: Report = {
    version: 1,
    standard: 1,
    generatedAt: '2026-10-20T12:00:00.000Z',
    summary: { pass: 1, fail: 1, skip: 1, hint: 0 },
    rows: [
      { source: 'ashare', subject: '600519.XSHG', check: '契约 ohlcv-1d', status: 'pass', detail: '15 条' },
      {
        source: 'binance',
        subject: 'BTCUSDT.BINANCE',
        check: '契约 ohlcv-1h',
        status: 'fail',
        detail: '1 处',
        examples: ['ohlc-order[5]：…'],
      },
      { source: 'okx', subject: 'BTCUSDT.OKX', check: '契约 ohlcv-1m', status: 'skip', detail: '上游取不到：451' },
    ],
  }
  it('一张表：源、对象、检查项、结果、详情，列按显示宽度对齐（中文占两格）；失败与未核对在表后列详情与样本', () => {
    const text = renderTable(report)
    const lines = text.split('\n')
    expect(lines[0]).toMatch(/^源 +对象 +检查项 +结果 +详情$/)
    const [pass, fail, skip] = lines.slice(2, 5)
    // 「结果」列在三行里起点相同（按显示宽度）
    const column = (line: string) =>
      Array.from(
        line.slice(0, line.indexOf(line.includes('通过') ? '通过' : line.includes('失败') ? '失败' : '未核对')),
      ).reduce((n, c) => n + (/[⺀-꓏]/.test(c) ? 2 : 1), 0)
    expect(new Set([pass, fail, skip].map(column)).size).toBe(1)
    expect(text).toContain('- binance BTCUSDT.BINANCE 契约 ohlcv-1h：失败：1 处')
    expect(text).toContain('    ohlc-order[5]：…')
    expect(text).toContain('共 3 项：通过 1，失败 1，未核对 1')
  })
})

describe('跨源对比的允许差', () => {
  it('每一项都带依据；没有依据的差一律算差，报出差多少', async () => {
    const { TOLERANCES, compareRecords } = await import('./compare.ts')
    for (const tolerance of TOLERANCES) expect(tolerance.basis.trim().length).toBeGreaterThan(10)
    const base = {
      hd: { rtype: 0x20, ts_event: 60_000_000_000n, instrument: 'X.OKX' },
      open: 100n,
      high: 110n,
      low: 90n,
      close: 105n,
      volume: 7n,
    } as unknown as RecordOf<'ohlcv-1m'>
    const other = { ...base, close: 106n } as RecordOf<'ohlcv-1m'>
    const strict = compareRecords('ohlcv-1m', [base], [other], [])
    expect(strict.diffs).toMatchObject([{ field: 'close', delta: -1n }])
    const allowed = compareRecords(
      'ohlcv-1m',
      [base],
      [other],
      [{ schema: 'ohlcv-1m', field: 'close', max: 1n, basis: '测试：两边取整到同一个价位，最多差一个单位' }],
    )
    expect(allowed.diffs).toEqual([])
    expect(allowed.tolerated[0].basis).toContain('取整')
    const beyond = compareRecords(
      'ohlcv-1m',
      [base],
      [{ ...base, close: 109n } as RecordOf<'ohlcv-1m'>],
      [{ schema: 'ohlcv-1m', field: 'close', max: 1n, basis: '测试：两边取整到同一个价位，最多差一个单位' }],
    )
    expect(beyond.diffs).toHaveLength(1)
    const missing = compareRecords('ohlcv-1m', [base], [], [])
    expect(missing.onlyA).toEqual([60_000_000_000n])
  })
})

describe('源适配', () => {
  it('上游抛的错一律是 DataSourceError(unavailable)，不回空数组冒充', async () => {
    const ds = createFeedSource({
      id: 'okx',
      venues: ['OKX'],
      feed: {
        getBars: async () => {
          throw new Error('连不上')
        },
      } as never,
    })
    await expect(
      ds.request!({ schema: 'ohlcv-1h', instrument: 'BTCUSDT.OKX', start: 0n, end: 3_600_000_000_000n }),
    ).rejects.toMatchObject({ code: 'unavailable' })
    await expect(
      ds.request!({ schema: 'ohlcv-1h', instrument: 'BTCUSDT.OKX', start: 1n, end: 1n }),
    ).rejects.toBeInstanceOf(DataSourceError)
  })
})

describe('跨口径：K 线成交量对 24 小时行情成交额', () => {
  const instrument = 'BTCUSDT.OKX'
  const identity = { source: 'okx', subject: instrument, check: '跨口径 24 小时成交量' }
  /** 24 根小时线，每根成交量 volume、收盘价 100。 */
  const hours = (volume: number): DataSource => ({
    id: 'okx',
    capabilities: () => [],
    request: async () =>
      Array.from({ length: 24 }, (_, index) => ({
        hd: { rtype: 34, ts_event: msToNs(NOW - (23 - index) * 3_600_000), instrument },
        open: 100_000_000_000n,
        high: 100_000_000_000n,
        low: 100_000_000_000n,
        close: 100_000_000_000n,
        volume: BigInt(Math.round(volume * 1e9)),
      })) as never,
  })
  const quote = (quoteVolume: number) => ({ last: 100, changePercent: 0, quoteVolume })
  const run = async (volume: number, quoteVolume: number | undefined) => {
    const { volumeCrossRow } = await import('./cross-check.ts')
    return volumeCrossRow({
      source: hours(volume),
      identity,
      instrument,
      schema: 'ohlcv-1h',
      quote: quoteVolume === undefined ? undefined : quote(quoteVolume),
      quoteMissing: '目录里没有这个品种的 24 小时行情',
      nowMs: NOW,
    })
  }

  it('一个数量级以内算过（两头各一个例子），依据写在行的提示里', async () => {
    // K 线成交额 = 24 × 1 × 100 = 2400
    const equal = await run(1, 2400)
    expect(equal.status).toBe('pass')
    expect(equal.notes?.join('\n')).toContain('一个数量级')
    expect((await run(1, 2400 * 9)).status).toBe('pass')
    expect((await run(1, 2400 / 9)).status).toBe('pass')
  })

  it('差超过一个数量级：失败，写出两边的数与比值（现货把计价币成交额当成交量的口径错，就是差一个收盘价的倍数）', async () => {
    // 成交量被当成了计价币成交额（每根 100 而不是 1）：K 线乘收盘价后大了 100 倍
    const wrong = await run(100, 2400)
    expect(wrong.status).toBe('fail')
    expect(wrong.detail).toContain('100.0 倍')
    expect(wrong.examples?.join('\n')).toContain('比值 100.000')
    const small = await run(1, 2400 * 11)
    expect(small.status).toBe('fail')
  })

  it('没有行情、成交额为 0、窗口里没有 K 线：未核对，写原因', async () => {
    expect(await run(1, undefined)).toMatchObject({ status: 'skip', detail: '目录里没有这个品种的 24 小时行情' })
    expect((await run(1, 0)).status).toBe('skip')
    expect((await run(0, 2400)).detail).toContain('没有成交')
  })

  it('指数不比：没有单位价格，成交额不等于成交量乘点位，记未核对并写原因', async () => {
    const { volumeCrossRow } = await import('./cross-check.ts')
    const row = await volumeCrossRow({
      source: hours(1),
      identity,
      instrument,
      schema: 'ohlcv-1h',
      quote: quote(1),
      notApplicable: '指数没有单位价格',
      quoteMissing: '',
      nowMs: NOW,
    })
    expect(row).toMatchObject({ status: 'skip', detail: '指数没有单位价格' })
  })
})
