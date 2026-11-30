// SPDX-License-Identifier: AGPL-3.0-only
import { readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DataSourceError, declares, type DataSource } from '@katanaview/market/wire/standard/source'
import { OHLCV_INTERVAL_NS, type OhlcvSchemaName } from '@katanaview/market/wire/standard/records'
import { parseInstrumentId } from '@katanaview/market/wire/standard/venue'
import { calendarOfInstrument, expectedDays } from '../warehouse/calendar.ts'
import { readFrame, scanFile, withFile } from '../warehouse/file.ts'
import type { FetchOutcome, RecordedOutcome } from '../warehouse/fetch-outcome.ts'
import { findGaps, auditRows } from '../warehouse/gaps.ts'
import { FILE_EXTENSION, filePath, partitionsIn } from '../warehouse/layout.ts'
import { isClosed, openWarehouse, type ListedSeries, type Series, type Warehouse } from '../warehouse/warehouse.ts'
import { EXAMPLE_LIMIT, type CheckRow } from './report.ts'
import { auditRow } from './audit-row.ts'

// 仓库体检（决策记录 0046，只读）：对已存的每个序列做四件事——
// 1. 文件能不能按帧完整解开（每个文件扫索引、每一帧解压并校验）；
// 2. 覆盖与缺口：取过哪些段，按交易日历算出没取过的日子（缺口检测同回补用的那份，warehouse/gaps.ts），已覆盖的日子里根数偏少的列成提示；
// 3. 0 行的覆盖帧：数据源回了空，却被记成了「已覆盖」，而交易日历说那一段本该有交易（#1624 审查定的规矩：这种空应答不记覆盖，下次再取）；
// 4. 已存的数据过同一套契约与不变量（把仓库当成一个数据源去问）。
// 一律经 openWarehouse 的 readOnly 打开：不建目录、不拿锁、不清 tmp、不重写坏帧。

const seriesName = (series: Series) => `${series.schema} ${series.instrument}`

/** 把仓库当成一个标准的 DataSource：只有已存的 K 线的历史。 */
export function warehouseSource(warehouse: Warehouse, listed: readonly ListedSeries[]): DataSource {
  const has = (schema: string, instrument: string) =>
    listed.some((s) => s.schema === schema && s.instrument === instrument)
  const source: DataSource = {
    id: 'warehouse',
    capabilities: () =>
      [...new Set(listed.map((s) => s.schema))].map((schema) => ({
        schema,
        mode: 'history' as const,
        venues: [
          ...new Set(
            listed
              .filter((s) => s.schema === schema)
              .map((s) => parseInstrumentId(s.instrument)?.venue)
              .filter((v): v is string => v !== undefined),
          ),
        ],
      })),
    async request(request) {
      const { schema, instrument, start, end } = request
      if (!declares(source, schema, 'history', instrument))
        throw new DataSourceError('unsupported', `仓库里没有 ${schema}`)
      if (end <= start) throw new DataSourceError('bad_request', '终点不晚于起点')
      if (!has(schema, instrument))
        throw new DataSourceError('unknown_instrument', `仓库里没有 ${schema} ${instrument}`)
      const records = await warehouse.read({ schema: schema as OhlcvSchemaName, instrument, start, end })
      return (request.limit === undefined ? records : records.slice(0, request.limit)) as never
    },
  }
  return source
}

type FileProblem = { file: string; message: string }

async function inspectFiles(dir: string, series: Series) {
  const folder = dirname(filePath(dir, series.schema, series.instrument, 'x'))
  const names = (await readdir(folder).catch(() => [] as string[])).filter((n) => n.endsWith(FILE_EXTENSION)).sort()
  const problems: FileProblem[] = []
  const notes: string[] = []
  let frames = 0
  let rows = 0
  for (const name of names) {
    await withFile(join(folder, name), async (handle, size) => {
      const scan = await scanFile(handle, size)
      if (scan.state === 'corrupt')
        problems.push({
          file: name,
          message: `索引读不懂（${scan.frames.length} 个完整帧之后），整个文件下次写入时会被隔离`,
        })
      if (scan.state === 'torn') notes.push(`${name} 末尾有残尾（写到一半被杀留下的），读不受影响，下次写入方会截掉`)
      for (const frame of scan.frames) {
        try {
          const columns = await readFrame(handle, series.schema, frame)
          if (columns.rows !== frame.rows)
            problems.push({
              file: name,
              message: `帧 @${frame.indexOffset} 索引说 ${frame.rows} 行，解出 ${columns.rows} 行`,
            })
          rows += columns.rows
          frames++
        } catch (error) {
          problems.push({
            file: name,
            message: `帧 @${frame.indexOffset} 解不开：${error instanceof Error ? error.message : String(error)}`,
          })
        }
      }
    })
  }
  return { files: names.length, frames, rows, problems, notes }
}

/** 0 行的覆盖帧里，交易日历说本该有交易的那些段。 */
async function emptyCoverage(dir: string, series: Series): Promise<{ from: bigint; to: bigint }[]> {
  const folder = dirname(filePath(dir, series.schema, series.instrument, 'x'))
  const calendar = calendarOfInstrument(series.instrument)
  const out: { from: bigint; to: bigint }[] = []
  for (const name of (await readdir(folder).catch(() => [] as string[])).filter((n) => n.endsWith(FILE_EXTENSION))) {
    await withFile(join(folder, name), async (handle, size) => {
      for (const frame of (await scanFile(handle, size)).frames)
        if (frame.rows === 0 && isClosed(frame) && expectedDays(calendar, frame.coverFrom, frame.coverTo).length > 0)
          out.push({ from: frame.coverFrom, to: frame.coverTo })
    })
  }
  return out
}

/** 给人读的一句话：结果与原因。 */
export function describeOutcome(outcome: FetchOutcome): string {
  switch (outcome.result) {
    case 'rows':
      return `拿到 ${outcome.rows ?? 0} 行`
    case 'confirmed-no-data':
      return '确认无数据（交易日历上这段没有交易）'
    case 'source-returned-empty':
      return '源返回空（日历上该有数据，没记覆盖）'
    case 'failed':
      return `请求失败：${outcome.reason ?? '原因没记'}`
  }
}

/** 一个缺口最近一次取数是什么结果（命令行与界面共用，#2377）。 */
export type GapFetch =
  /** 记录的区间与缺口重叠，取最近的。 */
  | { kind: 'hit'; outcome: FetchOutcome }
  /** 所在分区最近一次取的是别的段，不拿它冒充这一段的结果。 */
  | { kind: 'other-segment'; outcome: FetchOutcome }
  | { kind: 'none' }

/** 一个缺口最近一次取数是什么结果：区间与缺口重叠的取最近的；没有重叠的说明该分区最近一次取的是别的段。 */
export function gapFetchOf(
  series: Series,
  outcomes: readonly RecordedOutcome[],
  gap: { from: bigint; to: bigint },
): GapFetch {
  const keys = new Set(partitionsIn(series.schema, gap.from, gap.to))
  const inPartitions = outcomes.filter((o) => keys.has(o.partition)).map((o) => o.outcome)
  const hit = inPartitions.filter((o) => o.from < gap.to && o.to > gap.from).sort((a, b) => b.at - a.at)[0]
  if (hit) return { kind: 'hit', outcome: hit }
  const other = inPartitions.sort((a, b) => b.at - a.at)[0]
  return other ? { kind: 'other-segment', outcome: other } : { kind: 'none' }
}

function lastFetch(series: Series, outcomes: readonly RecordedOutcome[], gap: { from: bigint; to: bigint }): string {
  const found = gapFetchOf(series, outcomes, gap)
  const when = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ')
  if (found.kind === 'hit') {
    const hit = found.outcome
    return `上次取数 ${when(hit.at)} UTC，源 ${hit.source}，${day(hit.from)} 到 ${day(hit.to)}（不含）：${describeOutcome(hit)}`
  }
  if (found.kind === 'other-segment') {
    const other = found.outcome
    return `没有这一段的取数记录（所在分区最近一次取的是 ${day(other.from)} 到 ${day(other.to)}：${describeOutcome(other)}）`
  }
  return '没有取数记录（没试过，或记录丢了）'
}

const day = (ns: bigint) => new Date(Number(ns / 1_000_000n)).toISOString().slice(0, 10)

export type WarehouseCheckOptions = {
  dir: string
  now: () => number
  /** 契约检查取每个序列最近多少根。 */
  windowBars: number
}

/** 对一个仓库目录体检；目录不存在或没有序列，只给一行「未核对」。 */
export async function inspectWarehouse(options: WarehouseCheckOptions): Promise<CheckRow[]> {
  const { dir, now } = options
  const rows: CheckRow[] = []
  const exists = await stat(dir).then(
    (info) => info.isDirectory(),
    () => false,
  )
  if (!exists) return [{ source: 'warehouse', subject: dir, check: '仓库', status: 'skip', detail: '目录不存在' }]
  const log: string[] = []
  const warehouse = await openWarehouse({ dir, now, readOnly: true, log: (message) => log.push(message) })
  try {
    const listed = await warehouse.list()
    if (listed.length === 0)
      return [{ source: 'warehouse', subject: dir, check: '仓库', status: 'skip', detail: '仓库里没有已存的序列' }]
    const source = warehouseSource(warehouse, listed)
    for (const series of listed) {
      const from = series.source ?? 'warehouse'
      const subject = seriesName(series)

      const files = await inspectFiles(dir, series)
      rows.push({
        source: from,
        subject,
        check: '仓库文件解开',
        status: files.problems.length > 0 ? 'fail' : 'pass',
        detail:
          files.problems.length > 0
            ? `${files.problems.length} 处解不开`
            : `${files.files} 个文件、${files.frames} 帧、${files.rows} 行，全部解开`,
        ...(files.problems.length > 0
          ? { examples: files.problems.slice(0, EXAMPLE_LIMIT).map((p) => `${p.file}：${p.message}`) }
          : {}),
        ...(files.notes.length > 0 ? { notes: files.notes } : {}),
      })

      const coverage = await warehouse.coverage(series)
      const calendar = calendarOfInstrument(series.instrument)
      const gaps = await findGaps(warehouse, series, { now })
      const short = await auditRows(warehouse, series, { now })
      const outcomes = await warehouse.fetchOutcomes(series)
      const gapNotes =
        gaps.length > EXAMPLE_LIMIT
          ? [`还有 ${gaps.length - EXAMPLE_LIMIT} 个缺口没列；开着服务让回补去补，或重新取`]
          : []
      const shortNotes =
        short.length > 0
          ? [
              `${short.length} 个已覆盖的交易日根数比应有的少（停牌日、上市首日本来就少，只报告）：` +
                short
                  .slice(0, EXAMPLE_LIMIT)
                  .map((s) => `${day(s.day)} ${s.have}/${s.expect}`)
                  .join('，'),
            ]
          : []
      rows.push({
        source: from,
        subject,
        check: '仓库覆盖与缺口',
        // 缺口在回补之前是正常状态：只给提示，不算失败（#1628 审查定）
        status: gaps.length > 0 ? 'hint' : 'pass',
        detail:
          gaps.length > 0
            ? `${gaps.length} 个缺口，共缺 ${gaps.reduce((sum, g) => sum + expectedDays(calendar, g.from, g.to).length, 0)} 个交易日（覆盖了 ${coverage.length} 段）`
            : coverage.length === 0
              ? '没有已闭合的覆盖'
              : `覆盖 ${day(coverage[0].from)} 到 ${day(coverage[coverage.length - 1].to)}，共 ${coverage.length} 段，没有缺口`,
        ...(gaps.length > 0
          ? {
              examples: gaps.slice(0, EXAMPLE_LIMIT).map((g) => {
                const days = expectedDays(calendar, g.from, g.to)
                const tail = g.to >= coverage[coverage.length - 1].to
                return (
                  `${day(g.from)} 到 ${day(g.to)}（不含），缺 ${days.length} 个交易日：` +
                  (tail ? '在已存的最后一段之后。' : '夹在已存的两段中间。') +
                  lastFetch(series, outcomes, g)
                )
              }),
            }
          : {}),
        ...(gapNotes.length + shortNotes.length > 0 ? { notes: [...gapNotes, ...shortNotes] } : {}),
      })

      const empties = await emptyCoverage(dir, series)
      rows.push({
        source: from,
        subject,
        check: '仓库空应答记录',
        status: empties.length > 0 ? 'hint' : 'pass',
        detail:
          empties.length > 0
            ? `${empties.length} 段 0 行的覆盖，日历上本该有交易：source-returned-empty 被记成了已覆盖`
            : '没有把「该有数据却回了空」记成覆盖的帧',
        ...(empties.length > 0
          ? { examples: empties.slice(0, EXAMPLE_LIMIT).map((e) => `${day(e.from)} 到 ${day(e.to)}（不含）`) }
          : {}),
      })

      // 契约：最近 windowBars 根，终点是最后一个闭合覆盖的末尾
      const last = coverage[coverage.length - 1]
      const interval = OHLCV_INTERVAL_NS[series.schema]
      const end = last ? (last.to / interval) * interval : 0n
      const start = end - interval * BigInt(options.windowBars)
      if (!last || end <= 0n) {
        rows.push({
          source: from,
          subject,
          check: '仓库契约',
          status: 'skip',
          detail: '没有已闭合的覆盖，没有可核对的数据',
        })
        continue
      }
      const clipped = coverage.filter((c) => c.to > start)
      const first = clipped[0] ? (clipped[0].from > start ? clipped[0].from : start) : start
      rows.push(
        await auditRow(
          source,
          { source: from, subject, check: '仓库契约' },
          { schema: series.schema, instrument: series.instrument, start: first, end },
          { optional: true },
        ),
      )
    }
  } finally {
    await warehouse.close()
  }
  return rows
}
