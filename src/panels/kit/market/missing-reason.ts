// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { CapabilityId } from '@katanaview/market/wire/protocol'
import type { DataSource } from '../../../connections/sources/source-types'

// 数据源缺能力时，空态里追加它为什么缺（#324）：经本机服务的数据源把服务报的原因记在 missing 里（能力声明里的 reason.text），
// 没有这项记录的返回 null（空态还是原来的文案）。多项缺同一个原因只说一遍。

export function missingReason(source: DataSource, ...ids: CapabilityId[]): string | null {
  const reasons = new Set<string>()
  for (const id of ids) {
    const text = source.missing?.[id]
    if (text) reasons.add(text)
  }
  if (reasons.size === 0) return null
  const separator = t`；`
  return t`服务说：${[...reasons].join(separator)}`
}
