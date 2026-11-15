// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { numericInstrumentId } from './dbn.ts'
import { filePath } from './layout.ts'
import { MS, makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 官方 dbn 命令行读我们写的文件（#1623 验收）。命令行是 databento/dbn 仓库 dbn-cli 编出来的（cargo build --release -p dbn-cli，#1621 用的 0.73.0），
// 路径从环境变量 KATANA_DBN_CLI 取，没设就找 PATH 里的 dbn。两处都没有就跳过（CI 里没装，跳过写在这里：CI 不跑这条，本地装了就跑）。
// 文件是「多次追加、含 0 行覆盖帧、含暂定帧、含主动买入量的扩展帧」的样子，覆盖官方 Rust 读取器的多帧解码与对可跳过帧（索引帧、扩展帧）的忽略。

const cli = process.env.KATANA_DBN_CLI ?? 'dbn'
const available = spawnSync(cli, ['--version']).status === 0
// 官方 Python 解码器（databento-dbn 的 Rust 绑定）：KATANA_DBN_PYTHON 指向装了 databento-dbn 与 zstandard 的 python；没设就跳过这一条。
const python = process.env.KATANA_DBN_PYTHON
const ID = '600519.XSHG'
const T0 = Date.UTC(2026, 5, 1, 1, 30)

describe.skipIf(!available)('官方 dbn 解码器', () => {
  let root: string
  let warehouse: Warehouse
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'katana-dbn-official-'))
    warehouse = await openWarehouse({ dir: join(root, 'warehouse') })
    // 三次追加：第一天 240 根；第二天没有数据（0 行覆盖帧）；第三天 240 根；再加一帧暂定的
    const day = (n: number) => BigInt(Date.UTC(2026, 5, 1 + n)) * MS
    await warehouse.put({
      schema: 'ohlcv-1m',
      instrument: ID,
      source: 'test',
      records: makeBars('ohlcv-1m', ID, T0, 240, 1, 1_000_000_000n, true),
      from: day(0),
      to: day(1),
    })
    await warehouse.put({ schema: 'ohlcv-1m', instrument: ID, source: 'test', records: [], from: day(1), to: day(2) })
    await warehouse.put({
      schema: 'ohlcv-1m',
      instrument: ID,
      source: 'test',
      records: makeBars('ohlcv-1m', ID, T0 + 2 * 86_400_000, 240, 3, 1_000_000_000n, true),
      from: day(2),
      to: day(3),
    })
    await warehouse.put({
      schema: 'ohlcv-1m',
      instrument: ID,
      source: 'test',
      records: makeBars('ohlcv-1m', ID, T0 + 3 * 86_400_000, 5, 4, 1_000_000_000n, true),
      from: day(3),
      to: day(3),
      open: true,
    })
  })
  afterAll(async () => {
    await warehouse.close()
    await rm(root, { recursive: true, force: true })
  })

  it('读得出全部记录，条数、时间、价格、成交量、品种 id 都对', async () => {
    const path = filePath(join(root, 'warehouse'), 'ohlcv-1m', ID, '2026')
    const run = spawnSync(cli, [path, '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    expect(run.status, run.stderr).toBe(0)
    const rows = run.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown> & { hd: Record<string, unknown> })
    expect(rows).toHaveLength(240 + 240 + 5)
    const want = await warehouse.read({
      schema: 'ohlcv-1m',
      instrument: ID,
      start: 0n,
      end: BigInt(Date.UTC(2027, 0, 1)) * MS,
    })
    expect(want).toHaveLength(rows.length)
    // 官方的 JSON（不加 --pretty-px）：价格是 1e-9 定点的整数字符串，时间是纳秒字符串
    for (const index of [0, 1, 239, 240, 479, 484]) {
      const row = rows[index]
      const ours = want[index]
      expect(row.hd.ts_event).toBe(ours.hd.ts_event.toString())
      expect(row.hd.instrument_id).toBe(numericInstrumentId(ID))
      expect(row.hd.rtype).toBe(0x21)
      expect(BigInt(String(row.volume))).toBe(ours.volume / 1_000_000_000n) // 整股：落盘是整数
      for (const field of ['open', 'high', 'low', 'close'] as const)
        expect(BigInt(String(row[field]))).toBe(ours[field])
    }
  })
})

describe.skipIf(!python)('官方 Python 解码器（databento-dbn）', () => {
  it('读得出元数据头与全部记录', async () => {
    const root = await mkdtemp(join(tmpdir(), 'katana-dbn-python-'))
    const warehouse = await openWarehouse({ dir: join(root, 'warehouse') })
    try {
      const day = (n: number) => BigInt(Date.UTC(2026, 5, 1 + n)) * MS
      await warehouse.put({
        schema: 'ohlcv-1d',
        instrument: ID,
        source: 'test',
        records: makeBars('ohlcv-1d', ID, Date.UTC(2026, 5, 1), 3, 1, 1_000_000_000n, true),
        from: day(0),
        to: day(3),
      })
      await warehouse.put({
        schema: 'ohlcv-1d',
        instrument: ID,
        source: 'test',
        records: makeBars('ohlcv-1d', ID, Date.UTC(2026, 5, 4), 2, 2, 1_000_000_000n, true),
        from: day(3),
        to: day(5),
      })
      const script = [
        'import sys, zstandard, databento_dbn as d',
        "raw = zstandard.ZstdDecompressor().stream_reader(open(sys.argv[1], 'rb'), read_across_frames=True).read()",
        'dec = d.DBNDecoder(has_metadata=True, ts_out=False, input_version=3, upgrade_policy=d.VersionUpgradePolicy.AS_IS)',
        'dec.write(raw)',
        'recs = dec.decode()',
        'print(recs[0].version, recs[0].dataset, recs[0].schema, len(recs) - 1, recs[1].close, recs[-1].volume)',
      ].join('\n')
      const run = spawnSync(python!, ['-I', '-c', script, filePath(join(root, 'warehouse'), 'ohlcv-1d', ID, 'all')], {
        encoding: 'utf8',
      })
      expect(run.status, run.stderr).toBe(0)
      const want = await warehouse.read({
        schema: 'ohlcv-1d',
        instrument: ID,
        start: 0n,
        end: BigInt(Date.UTC(2027, 0, 1)) * MS,
      })
      const [version, dataset, , count, close, volume] = run.stdout.trim().split(' ')
      expect([version, dataset, count]).toEqual(['3', 'XSHG', '5'])
      expect(BigInt(close)).toBe(want[0].close)
      expect(BigInt(volume)).toBe(want[4].volume / 1_000_000_000n)
    } finally {
      await warehouse.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
