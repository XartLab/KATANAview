// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DATA_STANDARD_VERSION, declares, type DataSource } from '@katanaview/market/wire/standard/source'
import { type Directory } from '@katanaview/market/wire/source'
import { parseInstrumentId } from '@katanaview/market/wire/standard/venue'
import { type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'
import { DEFAULT_SETTLE_MS, openWarehouse, type Warehouse } from '../warehouse/warehouse.ts'
import { auditRow, failureOf, type RowIdentity } from './audit-row.ts'
import { volumeCrossRow } from './cross-check.ts'
import { compareRecords, describeComparison, totalDifferences } from './compare.ts'
import { createFeedSource } from './feed-source.ts'
import { buildReport, EXAMPLE_LIMIT, type CheckRow, type Report } from './report.ts'
import { windowOf, type Sample, type SamplesFile } from './samples.ts'
import { isHandle, type SourceSlot } from './sources.ts'
import { inspectWarehouse } from './warehouse-check.ts'

// 体检的编排（决策记录 0046）：样本清单 × 数据源 → 报告。只读：不往用户的仓库写、不改任何配置；
// 「仓库往返」写的是系统临时目录里一个用完就删的仓库，不是用户的。
// 各个数据源互不相干（各问各的上游、各有各的限频），并行跑；同一个源里的样本按清单次序一个接一个问。

export type RunOptions = {
  samples: SamplesFile
  sources: Readonly<Record<string, SourceSlot>>
  now: () => number
  /** 用户的仓库目录（<数据目录>/warehouse）；不给就不做仓库体检与跨源对比。 */
  warehouseDir?: string
  /** 只体检这些源（空是全部）。 */
  only?: readonly string[]
  /** 结算余量（毫秒）：最近这一根可能还没走完，窗口终点往前让这么多。默认同仓库（DEFAULT_SETTLE_MS，交易所的历史接口会晚几秒落库）。 */
  settleMs?: number
  /** 「仓库往返」用的临时目录的父目录；默认系统临时目录。 */
  tmpRoot?: string
}

const MAX_NS = (1n << 64n) - 2n

/** 一个源的全部样本。 */
async function runSource(
  id: string,
  slot: SourceSlot | undefined,
  samples: readonly Sample[],
  options: RunOptions,
  user: Warehouse | null,
): Promise<CheckRow[]> {
  const rows: CheckRow[] = []
  if (!slot || !isHandle(slot) || !slot.source.feed) {
    const reason = !slot ? '没有这个数据源' : !isHandle(slot) ? slot.unavailable : '这个源没有行情（feed）'
    for (const sample of samples)
      for (const history of sample.history)
        rows.push({
          source: id,
          subject: sample.instrument,
          check: `契约 ${history.schema}`,
          status: 'skip',
          detail: reason,
        })
    return rows
  }
  let directory: Directory | undefined
  let directoryError: string | undefined
  try {
    directory = await slot.source.directory?.()
    if (!directory) directoryError = '这个源没有品种目录'
  } catch (error) {
    directoryError = error instanceof Error ? error.message : String(error)
  }
  const venues = [...new Set(samples.flatMap((s) => parseInstrumentId(s.instrument)?.venue ?? []))]
  const common = {
    id,
    feed: slot.source.feed,
    venues,
    ...(directory ? { directory } : {}),
    ...(directoryError ? { directoryError } : {}),
  }
  // 数值按标准精度 1e-9 取整后核对（转换层的规则，bars-standard.ts）；取整过的字段写在契约那一行的 notes 里。
  const ds = createFeedSource(common)
  const settle = options.settleMs ?? DEFAULT_SETTLE_MS
  const quotes = directory?.quotes
  for (const sample of samples) {
    const subject = sample.instrument
    if (declares(ds, 'definition', 'history', subject)) {
      rows.push(
        await auditRow(
          ds,
          { source: id, subject, check: '契约 definition' },
          {
            schema: 'definition',
            instrument: subject,
            start: 0n,
            end: MAX_NS,
          },
        ),
      )
    } else {
      rows.push({
        source: id,
        subject,
        check: '契约 definition',
        status: 'skip',
        detail: `没有品种定义（${directoryError ?? '目录里没有这个源'}），最小价位按默认 0.01、板块按代码段认来核对`,
      })
    }
    for (const history of sample.history) {
      const { start, end } = windowOf(history.schema, history.bars, options.now(), settle)
      const case_ = { schema: history.schema, instrument: subject, start, end, minRecords: history.minRecords ?? 1 }
      const contract = await auditRow(ds, { source: id, subject, check: `契约 ${history.schema}` }, case_)
      const rounding = ds.takeNotes(subject, history.schema)
      rows.push(rounding.length > 0 ? { ...contract, notes: [...(contract.notes ?? []), ...rounding] } : contract)
      rows.push(await roundtripRow(ds, { source: id, subject, check: `仓库往返 ${history.schema}` }, case_, options))
      if (user)
        rows.push(await compareRow(ds, { source: id, subject, check: `对比仓库 ${history.schema}` }, case_, user))
    }
    // 跨口径：K 线成交量（乘收盘价）对 24 小时行情的成交额；有小时线用小时线，只有日线用最近一根日线
    const volumeSchema =
      sample.history.find((h) => h.schema === 'ohlcv-1h')?.schema ??
      sample.history.find((h) => h.schema === 'ohlcv-1d')?.schema
    if (volumeSchema) {
      rows.push(
        await volumeCrossRow({
          source: ds,
          identity: { source: id, subject, check: '跨口径 24 小时成交量' },
          instrument: subject,
          schema: volumeSchema,
          quote: quotes?.get(subject),
          ...(directory?.instruments.find((i) => i.ref === subject)?.category === 'indices'
            ? { notApplicable: '指数没有单位价格，成交额不等于「成交量 × 点位」，这条检查的前提不成立' }
            : {}),
          quoteMissing: directory
            ? '目录里没有这个品种的 24 小时行情'
            : `没有目录，也就没有 24 小时行情（${directoryError ?? '这个源没有品种目录'}）`,
          nowMs: options.now(),
        }),
      )
    }
  }
  return rows
}

type OhlcvCase = { schema: OhlcvSchemaName; instrument: string; start: bigint; end: bigint }

/** 上游取一段，灌进一个临时仓库再读出来，要逐位相等（真数据过一遍落盘的编码与解码），而且这一段算已覆盖。 */
async function roundtripRow(
  ds: DataSource,
  identity: RowIdentity,
  c: OhlcvCase,
  options: RunOptions,
): Promise<CheckRow> {
  let folder: string | undefined
  let warehouse: Warehouse | undefined
  try {
    const fetched = await ds.request!({ schema: c.schema, instrument: c.instrument, start: c.start, end: c.end })
    if (fetched.length === 0) return { ...identity, status: 'skip', detail: '上游这一段没有记录' }
    folder = await mkdtemp(join(options.tmpRoot ?? tmpdir(), 'katana-data-check-'))
    warehouse = await openWarehouse({ dir: join(folder, 'warehouse'), now: options.now })
    await warehouse.put({
      schema: c.schema,
      instrument: c.instrument,
      source: ds.id,
      records: fetched as RecordOf<OhlcvSchemaName>[],
      from: c.start,
      to: c.end,
    })
    const back = await warehouse.read({ schema: c.schema, instrument: c.instrument, start: c.start, end: c.end })
    const comparison = compareRecords(c.schema, fetched, back, [])
    const covered = await warehouse.isCovered(c, c.start, c.end)
    const problems = describeComparison(comparison, { a: '上游', b: '读回' }, EXAMPLE_LIMIT)
    if (!covered) problems.push('写进去的这一段没有被记成已覆盖')
    if (problems.length > 0)
      return {
        ...identity,
        status: 'fail',
        detail: `${totalDifferences(comparison) + (covered ? 0 : 1)} 处不一致（${fetched.length} 条）`,
        examples: problems,
      }
    return { ...identity, status: 'pass', detail: `${fetched.length} 条灌进临时仓库再读出来，逐位相等` }
  } catch (error) {
    return failureOf(identity, error)
  } finally {
    await warehouse?.close()
    if (folder) await rm(folder, { recursive: true, force: true })
  }
}

/** 上游新取的，对用户仓库里已经闭合覆盖的那几段，逐条逐字段比；暂定的最后一根不在覆盖里，不比。 */
async function compareRow(ds: DataSource, identity: RowIdentity, c: OhlcvCase, user: Warehouse): Promise<CheckRow> {
  try {
    const coverage = await user.coverage(c)
    const pieces = coverage
      .map((i) => ({ from: i.from > c.start ? i.from : c.start, to: i.to < c.end ? i.to : c.end }))
      .filter((p) => p.to > p.from)
    if (pieces.length === 0) return { ...identity, status: 'skip', detail: '仓库里没有取过这一段' }
    const fresh = await ds.request!({ schema: c.schema, instrument: c.instrument, start: c.start, end: c.end })
    const upstream: RecordOf<OhlcvSchemaName>[] = []
    const stored: RecordOf<OhlcvSchemaName>[] = []
    for (const piece of pieces) {
      upstream.push(
        ...(fresh as RecordOf<OhlcvSchemaName>[]).filter(
          (r) => r.hd.ts_event >= piece.from && r.hd.ts_event < piece.to,
        ),
      )
      stored.push(...(await user.read({ ...c, start: piece.from, end: piece.to })))
    }
    const comparison = compareRecords(c.schema, upstream, stored)
    const notes = [...new Set(comparison.tolerated.map((t) => `允许差：${t.diff.field}（${t.basis}）`))]
    const covers =
      pieces.length === 1 && pieces[0].from === c.start && pieces[0].to === c.end ? '整段' : `${pieces.length} 段`
    if (totalDifferences(comparison) > 0)
      return {
        ...identity,
        status: 'fail',
        detail: `${totalDifferences(comparison)} 处与仓库不一致（比了${covers}，上游 ${upstream.length} 条，仓库 ${stored.length} 条）`,
        examples: describeComparison(comparison, { a: '上游', b: '仓库' }, EXAMPLE_LIMIT),
        ...(notes.length > 0 ? { notes } : {}),
      }
    return {
      ...identity,
      status: 'pass',
      detail: `${upstream.length} 条与仓库逐字段相等（比了${covers}）`,
      ...(notes.length > 0 ? { notes } : {}),
    }
  } catch (error) {
    return failureOf(identity, error)
  }
}

export async function runDataCheck(options: RunOptions): Promise<Report> {
  const wanted = options.only?.length ? new Set(options.only) : null
  const grouped = new Map<string, Sample[]>()
  for (const sample of options.samples.samples) {
    if (wanted && !wanted.has(sample.source)) continue
    grouped.set(sample.source, [...(grouped.get(sample.source) ?? []), sample])
  }
  const extra: CheckRow[] = []
  let user: Warehouse | null = null
  if (options.warehouseDir) {
    try {
      user = await openWarehouse({ dir: options.warehouseDir, now: options.now, readOnly: true })
    } catch (error) {
      extra.push({
        source: 'warehouse',
        subject: options.warehouseDir,
        check: '仓库',
        status: 'fail',
        detail: `打不开：${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }
  try {
    const parts = await Promise.all(
      [...grouped].map(([id, samples]) => runSource(id, options.sources[id], samples, options, user)),
    )
    const rows = parts.flat()
    if (user && options.warehouseDir)
      rows.push(
        ...(await inspectWarehouse({
          dir: options.warehouseDir,
          now: options.now,
          windowBars: options.samples.warehouse.bars,
        })),
      )
    rows.push(...extra)
    return buildReport(rows, DATA_STANDARD_VERSION, options.now())
  } finally {
    await user?.close()
  }
}
