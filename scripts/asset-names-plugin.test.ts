// SPDX-License-Identifier: AGPL-3.0-only
import { tokens } from '@web3icons/common'
import { describe, expect, it } from 'vite-plus/test'
import { assetNames, assetNamesPlugin, ASSET_NAMES_MODULE } from './asset-names-plugin.ts'

describe('币种全名表', () => {
  it('代码转大写；同一代码后面的盖前面的', () => {
    expect(
      assetNames([
        { symbol: 'btc', name: 'Bitcoin' },
        { symbol: 'Eth', name: 'Ethereum' },
        { symbol: 'ETH', name: 'Ether' },
      ]),
    ).toEqual({ BTC: 'Bitcoin', ETH: 'Ether' })
  })

  it('对着真实的 tokens 表：每个代码都在，名字一致', () => {
    const names = assetNames(tokens)
    expect(names.BTC).toBe('Bitcoin')
    for (const token of tokens) expect(names[token.symbol.toUpperCase()]).toBeTruthy()
  })

  it('虚拟模块的内容是一份能直接求值的 names 表，不带整张 tokens', async () => {
    const plugin = assetNamesPlugin()
    const resolveId = plugin.resolveId as (id: string) => string | undefined
    const load = plugin.load as (id: string) => Promise<string | undefined>
    const resolved = resolveId(ASSET_NAMES_MODULE)
    expect(resolved).toBeDefined()
    const code = (await load(resolved!)) ?? ''
    expect(code.startsWith('export const names = {')).toBe(true)
    expect(code.length).toBeLessThan(80_000)
    expect(code).not.toContain('filePath')
    expect(await load('其它模块')).toBeUndefined()
  })
})
