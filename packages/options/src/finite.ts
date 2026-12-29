// SPDX-License-Identifier: AGPL-3.0-only
// 包的出口约定（#2457 审查）：公开函数不返回 Infinity 或 NaN。公式在内部照常算（无效输入是 NaN，发散是 Infinity），
// 出口这一层换成 null 或带原因的失败。
import type { Result } from './types.ts'

export const finiteOrNull = (value: number): number | null => (Number.isFinite(value) ? value : null)

/** 一组读数里有一项不是有限数，整组给 null。 */
export const allFinite = <T extends object>(values: T): T | null =>
  Object.values(values).every(Number.isFinite) ? values : null

export const finiteResult = (value: number): Result<number> =>
  Number.isFinite(value) ? { ok: true, value } : { ok: false, reason: 'bad-input' }
