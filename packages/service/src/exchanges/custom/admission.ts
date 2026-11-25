// SPDX-License-Identifier: AGPL-3.0-only
// 用户的源登记前的准入（#2258，决策记录 0044 的「用户源」一节）：把这个源按它声明的每项能力拿 0044 的一致性审计去问一遍，
// 有一条不合格就不登记，并写清是哪个 schema、哪一条规则、哪一行数据（记录的下标，从 0 起，按 ts_event 升序）。
// 审计就是内置源体检用的那套（@katanaview/market/conformance，决策记录 0046），不为用户的源另写一份松的。
// 问的窗口来自配置里每个 schema 的 probe；会真的请求上游（过配置的 rpm 限频）。

import {
  auditCapabilities,
  auditHistoryReport,
  type ConformanceRig,
  type ConformanceSubject,
  auditLiveSettled,
  type HistoryCase,
  type LiveCase,
} from '@katanaview/market/conformance'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import type { CustomSourceConfig } from './config.ts'
import type { RecordSource } from './source.ts'

export type AdmissionFailure = {
  /** 哪个 schema；能力声明本身的问题没有。 */
  schema: string | null
  mode: 'history' | 'live' | 'capability'
  /** 一致性套件的规则名（ohlc-order、aligned……）。 */
  rule: string
  message: string
  /** 哪一行记录（按 ts_event 升序的下标，从 0 起）。 */
  index?: number
}

export type AdmissionReport = {
  ok: boolean
  /** 检查的时刻（毫秒 epoch）。 */
  at: number
  /** 每个 schema 的结果：通过、不合格、记了提示的。 */
  schemas: Array<{ schema: string; mode: 'history' | 'live'; ok: boolean }>
  failures: AdmissionFailure[]
  /** 没核对但不判不合格的事。 */
  notes: string[]
}

/** 一个配置的准入窗口：每个声明了历史的 schema 一条，品种 id 是「代码.场所」。 */
export function historyCases(config: CustomSourceConfig): HistoryCase[] {
  return Object.entries(config.records).flatMap(([schema, record]) =>
    record.history || record.file
      ? [
          {
            schema: schema as HistoryCase['schema'],
            instrument: `${record.probe.instrument}.${config.venue}`,
            start: msToNs(Date.parse(record.probe.start)),
            end: msToNs(Date.parse(record.probe.end)),
            minRecords: record.probe.min_records,
            venues: [config.venue!],
          },
        ]
      : [],
  )
}

/** 声明了实时（poll）的 schema 各一条用例：能力的覆盖检查要它；问哪个品种同历史的 probe。 */
export function liveCases(config: CustomSourceConfig): LiveCase[] {
  return Object.entries(config.records).flatMap(([schema, record]) =>
    record.poll
      ? [
          {
            schema: schema as LiveCase['schema'],
            instrument: `${record.probe.instrument}.${config.venue}`,
            advanceMs: 0,
            venues: [config.venue!],
          },
        ]
      : [],
  )
}

const failureOf = (
  violation: { rule: string; message: string; index?: number },
  schema: string | null,
  mode: AdmissionFailure['mode'],
): AdmissionFailure => ({
  schema,
  mode,
  rule: violation.rule,
  message: violation.message,
  ...(violation.index === undefined ? {} : { index: violation.index }),
})

export type AdmitOptions = { now?: () => number }

/** 按这个源声明的历史能力逐项问；不合格的写进 failures。 */
export async function admit(
  config: CustomSourceConfig,
  source: RecordSource,
  options: AdmitOptions = {},
): Promise<AdmissionReport> {
  const rig: ConformanceRig = { source }
  const history = historyCases(config)
  const live = liveCases(config)
  const subject: ConformanceSubject = { name: config.id, create: () => rig, history, live }
  const failures: AdmissionFailure[] = []
  const notes: string[] = []
  const schemas: AdmissionReport['schemas'] = []
  for (const violation of await auditCapabilities(rig, subject)) failures.push(failureOf(violation, null, 'capability'))
  for (const c of history) {
    let report
    try {
      report = await auditHistoryReport(rig, c)
    } catch (error) {
      // 上游取不到、响应对不上配置：源报的 DataSourceError，原因写进不合格。
      failures.push({
        schema: c.schema,
        mode: 'history',
        rule: 'unavailable',
        message: `${c.schema} ${c.instrument}: ${error instanceof Error ? error.message : String(error)}`,
      })
      schemas.push({ schema: c.schema, mode: 'history', ok: false })
      continue
    }
    for (const violation of report.violations) failures.push(failureOf(violation, c.schema, 'history'))
    for (const note of report.notes) notes.push(note.message)
    schemas.push({ schema: c.schema, mode: 'history', ok: report.violations.length === 0 })
  }
  for (const c of live) {
    const outcome = await auditLiveSettled(rig, c, () => source.settle())
    failures.push(...outcome.violations.map((violation) => failureOf(violation, c.schema, 'live')))
    notes.push(...outcome.notes)
    schemas.push({ schema: c.schema, mode: 'live', ok: outcome.violations.length === 0 })
  }
  return { ok: failures.length === 0, at: (options.now ?? Date.now)(), schemas, failures, notes }
}
