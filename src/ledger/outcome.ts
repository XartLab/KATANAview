// SPDX-License-Identifier: AGPL-3.0-only
import type { LedgerResult, Message } from '@katanaview/ledger'
import { translateMessage } from '../i18n/translate-message'

/** 台账动作的结果，文字已按当前界面语言翻好：台账包给的是消息描述符（#1539，包不引 Lingui），在应用与包交界的地方翻一次，下游照旧收字符串。 */
export type LedgerOutcome = ({ ok: true; message?: string; id?: string } | { ok: false; message: string }) & {
  ids?: string[]
  batchId?: string
  added?: number
  skipped?: number
  conflicts?: number
}

export function ledgerOutcome(result: LedgerResult): LedgerOutcome {
  return { ...result, ...(result.message ? { message: translateMessage(result.message) } : {}) } as LedgerOutcome
}

/** 整库导入、重置、导出的结果同理。 */
export function backupOutcome<T extends { message: Message }>(result: T): Omit<T, 'message'> & { message: string } {
  return { ...result, message: translateMessage(result.message) }
}
