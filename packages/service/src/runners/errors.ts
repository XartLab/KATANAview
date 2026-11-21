// SPDX-License-Identifier: AGPL-3.0-only
// 运行器的失败：每种都有代码，数据集的状态与取数的 WireError 都用它写原因（决策记录 0005：取不到写原因，不回空表）。
// 文字是英文：它是数据源给的原话一类的专名文字（线上的 Text 是字符串），不进 Lingui 目录。

import { WireError, type ReasonCode } from '@katanaview/market/wire/protocol'

export type RunnerFailureCode =
  /** 进程起不来（命令不存在、握手失败）。 */
  | 'start_failed'
  /** 超过清单里的 timeoutMs。 */
  | 'timeout'
  /** 进程在调用中途没了（崩溃、被杀）。 */
  | 'crashed'
  /** 人取消了。 */
  | 'cancelled'
  /** 运行器自己报错（tool 返回 isError）。 */
  | 'tool_error'
  /** 返回的东西不合约定（没有表、字段对不上、时点不对）。 */
  | 'bad_result'
  /** 运行器关了（扩展卸载）。 */
  | 'closed'

export class RunnerError extends Error {
  readonly code: RunnerFailureCode
  constructor(code: RunnerFailureCode, message: string) {
    super(message)
    this.name = 'RunnerError'
    this.code = code
  }
}

const REASON: Record<RunnerFailureCode, ReasonCode> = {
  start_failed: 'disconnected',
  timeout: 'timeout',
  crashed: 'disconnected',
  cancelled: 'error',
  tool_error: 'error',
  bad_result: 'format_changed',
  closed: 'disconnected',
}

/** 线上的原因代码（数据集状态与 WireError 共用）。 */
export const reasonOf = (error: RunnerError): { code: ReasonCode; text: string } => ({
  code: REASON[error.code],
  text: error.message,
})

/** 取数抛给调用方的错：带原因，不回空表。 */
export function toWireError(error: unknown): WireError {
  if (error instanceof WireError) return error
  const failure = error instanceof RunnerError ? error : new RunnerError('crashed', String(error))
  return new WireError('source_error', failure.message, reasonOf(failure))
}
