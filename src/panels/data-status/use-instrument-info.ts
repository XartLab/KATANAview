// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { useDirectory } from '../../connections/sources/data-sources'
import { usePanelHost } from '../kit/host'

// 体检清单里品种的简称与价格精度（#2787 评审）：都取连着的数据源的品种目录（同台账表格的 useInstrumentPlaces 取精度的那份目录）。
// 目录里没有（没连、还没到、代码不在目录里）就没有简称、精度按 A 股股票的 2 位（交易所最小价位 0.01 元，rules-cn.ts 的交易所默认值）。

/** A 股股票的最小价位 0.01 元：目录里查不到这个品种时价格按 2 位写。ETF 等基金是 0.001（3 位），只有目录给了才知道。 */
export const FALLBACK_PRECISION = 2

export type InstrumentInfo = { name: string | null; precision: number }

export function useInstrumentInfo(): (ref: string) => InstrumentInfo {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  return useMemo(
    () => (ref) => {
      const found = directory?.byRef.get(ref)
      return { name: found?.name ?? null, precision: found?.precision ?? FALLBACK_PRECISION }
    },
    [directory],
  )
}
