// SPDX-License-Identifier: AGPL-3.0-only
// 币安账户目录里能发写请求的只有 trade.ts（下单、改单、撤单）和 direct.ts（急停）。别的文件只读，stream.ts 只能续推送用的 listenKey。
// 划转、提现、改杠杆这些接口哪个文件都不碰。
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vite-plus/test'

const directory = fileURLToPath(new URL('.', import.meta.url))
const files = readdirSync(directory).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
const read = (name: string) => readFileSync(`${directory}/${name}`, 'utf8')
const writesIn = (text: string) => [...text.matchAll(/'(?:POST|PUT|DELETE)',\s*'([^']+)'/g)].map((found) => found[1]!)

const ALLOWED: Record<string, readonly string[]> = {
  'trade.ts': ['/api/v3/order', '/api/v3/order/cancelReplace', '/fapi/v1/order', '/fapi/v1/algoOrder'],
  'direct.ts': ['/api/v3/order', '/fapi/v1/order', '/fapi/v1/algoOrder'],
  'stream.ts': ['/fapi/v1/listenKey'],
}

it.each(files)('%s 只发得出清单里的写请求', (name) => {
  const text = read(name)
  expect(writesIn(text).filter((path) => !(ALLOWED[name] ?? []).includes(path))).toEqual([])
  // 会改东西的那个入口（trade）也只有这两个文件调
  if (name !== 'trade.ts' && name !== 'direct.ts') expect(text).not.toMatch(/\.trade(<[^(]*>)?\(/)
})

it('清单里的文件真的在发，不是正则没认出来', () => {
  for (const name of Object.keys(ALLOWED)) expect(new Set(writesIn(read(name)))).toEqual(new Set(ALLOWED[name]))
})

/** 仅 reader.ts 允许发这三条只读 GET 查询充提与划转历史；其余文件与任何写操作一律禁止。 */
const ALLOWED_WALLET_GETS = [
  '/sapi/v1/capital/deposit/hisrec',
  '/sapi/v1/capital/withdraw/history',
  '/sapi/v1/asset/transfer',
] as const

const walletGetPattern = (path: string, flags?: string) =>
  new RegExp(`'GET',\\s*'${path.replaceAll('/', '\\/')}'`, flags)

const stripAllowedWalletGets = (name: string, text: string) =>
  name !== 'reader.ts'
    ? text
    : ALLOWED_WALLET_GETS.reduce(
        (source, path) => source.replace(walletGetPattern(path, 'g'), "'GET', '<allowed-wallet-read>'"),
        text,
      )

it('reader.ts 确实只通过 GET 调用清单里的三条只读钱包历史接口', () => {
  const text = read('reader.ts')
  for (const path of ALLOWED_WALLET_GETS) expect(text).toMatch(walletGetPattern(path))
})

it.each(files)('%s 不碰划转、提现、改杠杆、改持仓模式', (name) => {
  expect(stripAllowedWalletGets(name, read(name))).not.toMatch(
    /withdraw\/apply|\/transfer|\/leverage'|marginType'|\/sapi\/v1\/capital/i,
  )
})
