// SPDX-License-Identifier: AGPL-3.0-only
import { tokens } from '@web3icons/common'
import { TokenIcon } from '@web3icons/react/dynamic'
import type { AssetRow } from '@katanaview/market/instruments'

// 币种图标与全名来自开源的 web3icons（MIT）：图标按需加载，没有的退回字母块。

const NAMES = new Map(tokens.map((token) => [token.symbol.toUpperCase(), token.name]))

export const assetName = (base: string): string | null => NAMES.get(base.toUpperCase()) ?? null

/** 资产行上写的名字：目录里品种自己的简称（A 股的「贵州茅台」）优先，其次币种全名，都没有就是代码。 */
export const rowName = (row: AssetRow): string => row.instruments[0]?.instrument.name || assetName(row.base) || row.base

export function AssetIcon({ base, size = 28 }: { base: string; size?: number }) {
  const fallback = (
    <span className="kc-asset-mark" style={{ width: size, height: size, fontSize: Math.max(8, size / 3) }}>
      {base.slice(0, 3)}
    </span>
  )
  if (!NAMES.has(base.toUpperCase())) return fallback
  return (
    <span className="kc-asset-icon" style={{ width: size, height: size }} aria-hidden="true">
      <TokenIcon symbol={base.toLowerCase()} variant="branded" size={size} fallback={fallback} />
    </span>
  )
}
