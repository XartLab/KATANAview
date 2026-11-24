// SPDX-License-Identifier: AGPL-3.0-only
import { NotRepresentableError } from '@katanaview/market/bars-standard'
import { auditHistoryReport, type HistoryCase } from '@katanaview/market/conformance'
import { DataSourceError, type DataSource } from '@katanaview/market/wire/standard/source'
import { EXAMPLE_LIMIT, type CheckRow } from './report.ts'

// 一次「去问一个标准数据源、按一致性审计逐条检查」落成报告里的一行（决策记录 0046）。
// 问的过程里出的错怎么记：
// - 上游取不到（DataSourceError unavailable：连不上、被拒、限频、451……）：未核对，原因照写；不是数据的错，也不是命令的错；
// - 数据装不进标准（NotRepresentableError：成交量为负、开盘时间没对齐周期，如 OKX 按北京时间开的日线）：未核对，原因照写；
//   这是转换层的已知限制（warehouse/bars-store.ts 同样「装不下就不存」），不是新出现的数据问题；
// - 别的错（样本里的品种上游不认识、检查自己抛了意外的错）：失败，把错写出来。

export type RowIdentity = Pick<CheckRow, 'source' | 'subject' | 'check'>

const iso = (ns: bigint) => new Date(Number(ns / 1_000_000n)).toISOString().replace('.000Z', 'Z')

export function failureOf(identity: RowIdentity, error: unknown): CheckRow {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof NotRepresentableError)
    return { ...identity, status: 'skip', detail: `装不进标准记录（转换层的已知限制）：${message}` }
  if (error instanceof DataSourceError && error.code === 'unavailable')
    return { ...identity, status: 'skip', detail: `上游取不到：${message}` }
  if (error instanceof DataSourceError) return { ...identity, status: 'fail', detail: `${error.code}：${message}` }
  return { ...identity, status: 'fail', detail: `检查本身出错：${message}` }
}

/**
 * 取 [start, end) 的记录并按标准逐条检查。minRecords 不写就是 1（上游回空算失败）；
 * optional 为真时一条都没有只是「未核对」（仓库里这一段没有数据，不是仓库的错）。
 */
export async function auditRow(
  source: DataSource,
  identity: RowIdentity,
  history: HistoryCase,
  options: { optional?: boolean } = {},
): Promise<CheckRow> {
  try {
    const count = (
      await source.request!({
        schema: history.schema,
        instrument: history.instrument,
        start: history.start,
        end: history.end,
      })
    ).length
    if (count === 0 && options.optional) return { ...identity, status: 'skip', detail: '窗口里没有记录' }
    const report = await auditHistoryReport({ source }, history)
    const window = history.schema === 'definition' ? '品种定义' : `${iso(history.start)} 到 ${iso(history.end)}`
    if (report.violations.length > 0)
      return {
        ...identity,
        status: 'fail',
        detail: `${report.violations.length} 处不符合标准（${count} 条，${window}）`,
        examples: report.violations
          .slice(0, EXAMPLE_LIMIT)
          .map((v) => `${v.rule}${v.index === undefined ? '' : `[${v.index}]`}：${v.message}`),
        ...(report.notes.length > 0 ? { notes: report.notes.map((n) => n.message) } : {}),
      }
    return {
      ...identity,
      status: 'pass',
      detail: history.schema === 'definition' ? `${count} 条品种定义` : `${count} 条，${window}`,
      ...(report.notes.length > 0 ? { notes: report.notes.map((n) => n.message) } : {}),
    }
  } catch (error) {
    return failureOf(identity, error)
  }
}
