// SPDX-License-Identifier: AGPL-3.0-only
import type { Plugin } from 'vite-plus'

// 币种全名表：src/ui/AssetIcon.tsx 只要「代码 → 全名」，而 @web3icons/common 的 tokens 整张元数据表（地址、变体、文件路径）有 1.1 MB，
// 原来整张打进首屏。这里在构建时只抽出代码和名字，作为虚拟模块 `virtual:asset-names` 交给应用；同一代码出现多次时后面的盖前面的（同原来的 new Map）。
export const ASSET_NAMES_MODULE = 'virtual:asset-names'
const RESOLVED = `\0${ASSET_NAMES_MODULE}`

export interface TokenRow {
  readonly symbol: string
  readonly name: string
}

/** 大写代码 → 全名。 */
export function assetNames(tokens: readonly TokenRow[]): Record<string, string> {
  const names: Record<string, string> = {}
  for (const token of tokens) names[token.symbol.toUpperCase()] = token.name
  return names
}

export function assetNamesPlugin(): Plugin {
  return {
    name: 'katana-asset-names',
    resolveId: (id) => (id === ASSET_NAMES_MODULE ? RESOLVED : undefined),
    async load(id) {
      if (id !== RESOLVED) return undefined
      const { tokens } = await import('@web3icons/common')
      return `export const names = ${JSON.stringify(assetNames(tokens))}`
    },
  }
}
