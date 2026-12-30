// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { isMessage, type Text } from '@katanaview/market/wire/message'
import { translateText } from '../../i18n/translate-message'

// 本机日 K 补到哪天、还差多少（服务的 /ashare/history，#2499）。服务的包不进前端依赖图，回答的形状在这里校验，认不出当没有。

export type AshareHistory = {
  state: 'ok' | 'filling' | 'down'
  latest: string | null
  expected: string
  missing: number
  lastError: Text | null
}

export function parseAshareHistory(value: unknown): AshareHistory | null {
  if (typeof value !== 'object' || value === null) return null
  const { state, latest, expected, missing, lastError } = value as Record<string, unknown>
  if (state !== 'ok' && state !== 'filling' && state !== 'down') return null
  if ((latest !== null && typeof latest !== 'string') || typeof expected !== 'string' || typeof missing !== 'number')
    return null
  return { state, latest, expected, missing, lastError: isMessage(lastError) ? lastError : null }
}

/** 「A 股数据」那一行怎么写：状态字、要不要按警告色、下面补的一句。 */
export function ashareLine(history: AshareHistory): { text: string; warn: boolean; note: string | null } {
  const { state, latest, expected, missing } = history
  const day = latest?.slice(5) ?? ''
  const fresh = latest !== null && latest >= expected
  const why = history.lastError === null ? null : translateText(history.lastError)
  if (state === 'ok') return { text: latest === null ? t`已连接` : t`更新到 ${day}`, warn: false, note: null }
  if (state === 'filling')
    return fresh
      ? { text: t`更新到 ${day}`, warn: false, note: t`正在补历史日 K，还差 ${missing} 天` }
      : { text: t`正在补`, warn: false, note: t`日 K 还差 ${missing} 天` }
  // 停住了：最新一天已有就只说历史；湖打不开时 latest 是空，天数不代表实情，只写原因。
  if (fresh)
    return {
      text: t`更新到 ${day}`,
      warn: false,
      note: why === null ? t`历史日 K 暂时补不上` : t`历史日 K 暂时补不上：${why}`,
    }
  return { text: latest === null ? t`取不到` : t`停在 ${day}`, warn: true, note: why }
}
