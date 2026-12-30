// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 公开行情这一层的底线：没有密钥、账户、下单。依赖规则管不了「调了 okx-api 的哪个方法」，这里读源码守着：
// okx/ 目录里（不含测试）出现密钥、私有接口、交易相关的名字就红；rest.ts / stream.ts 调 okx-api 的方法必须在白名单里。
// 只扫本目录这一层，不含子目录：账户只读（#405）住在 okx/account/，那里有密钥和私有接口，由 okx/account/no-orders.test.ts 守着（只许读，没有任何写）；
// 这一层的适配器（adapter.ts）只经一个不带密钥字样的端口接账户，装配（live.ts）把 account/ 的管理器放进端口；所以这里的扫描照旧不放行任何密钥相关的名字。
// 第三方库 okx-api 自己带着签名、私有接口的代码（打进 service.cjs 的是整个库），那些我们不调用、也没有凭据可传：
// 构造 RestClient / WebsocketClient 时不传 apiKey 等字段，下面的检查守着这一点。

const DIRECTORY = fileURLToPath(new URL('.', import.meta.url))
// rules.ts、limits.generated.ts 不扫：它们是限速表，只列接口的名字，一个请求都不发
const sources = readdirSync(DIRECTORY)
  .filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !['rules.ts', 'limits.generated.ts'].includes(name),
  )
  .map((name) => ({ name, text: readFileSync(join(DIRECTORY, name), 'utf8') }))

// 去掉注释再扫（注释里解释「没有密钥」要提到这些词）。
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const FORBIDDEN =
  /apiKey|apiSecret|apiPass|passphrase|OK-ACCESS|getPrivate|postPrivate|deletePrivate|demoTrading|submitOrder|placeOrder|cancelOrder|amendOrder|\/api\/v5\/(trade|account|asset)\b|\bbalance\b|\bapi[_-]?secret\b/i

// 只放行这两处。rest.ts 用它读模拟盘的公开合约目录：模拟盘的面值、步长与实盘不同（#3546），同样不带密钥。stream.ts 用它挑模拟盘的公开行情端点（wspap），不登录、不带密钥。模拟账户盯价改止损要用模拟盘自己的价
//（2026-12-29 实测 AAVE 永续两边差 0.8%）。别的文件、别的写法出现 demoTrading 照旧红。
const DEMO_FEED = 'demoTrading: options.demo === true,'
const allowed = (name: string, text: string) =>
  name === 'stream.ts' || name === 'rest.ts' ? text.replace(DEMO_FEED, '') : text

const REST_METHODS = new Set([
  'getInstruments',
  'getTickers',
  'getOpenInterest',
  'getCandles',
  'getHistoricCandles',
  'getTrades',
  'getHistoricTrades',
  'getFundingRate',
  'getFundingRateHistory',
  'getOpenInterestHistory',
])
// getWsStore 与 executeReconnectableClose：代理设置变了，断开已连上的连接让 okx-api 重连（#1609），不发任何请求。
const STREAM_METHODS = new Set([
  'on',
  'subscribe',
  'unsubscribe',
  'closeAll',
  'getWsStore',
  'executeReconnectableClose',
])

describe('OKX 接入没有密钥、账户、下单', () => {
  it('okx/ 里有源码可扫', () => {
    expect(sources.map((item) => item.name)).toEqual(expect.arrayContaining(['rest.ts', 'stream.ts', 'adapter.ts']))
  })

  it('源码里没有密钥、私有接口、交易相关的名字', () => {
    for (const { name, text } of sources) expect(allowed(name, code(text)), name).not.toMatch(FORBIDDEN)
  })

  it('rest.ts 只调公开行情的方法', () => {
    const rest = sources.find((item) => item.name === 'rest.ts')!
    const used = [...code(rest.text).matchAll(/\bclient\.(\w+)\(/g)].map((match) => match[1])
    expect(used.length).toBeGreaterThan(0)
    for (const method of used) expect(REST_METHODS.has(method), method).toBe(true)
  })

  it('stream.ts 只调订阅、退订、监听与关闭', () => {
    const stream = sources.find((item) => item.name === 'stream.ts')!
    const used = [...code(stream.text).matchAll(/\bclient\.(\w+)\(/g)].map((match) => match[1])
    expect(used.length).toBeGreaterThan(0)
    for (const method of used) expect(STREAM_METHODS.has(method), method).toBe(true)
  })

  it('这几个检查真的会红：把密钥、下单的写法塞进去能被扫出来', () => {
    expect(code('const client = new RestClient({ apiKey, apiSecret })')).toMatch(FORBIDDEN)
    expect(code("client.postPrivate('/api/v5/trade/order', {})")).toMatch(FORBIDDEN)
    expect(code("headers['OK-ACCESS-KEY'] = key")).toMatch(FORBIDDEN)
    expect(code('// 没有 apiKey，也没有 passphrase\nconst a = 1')).not.toMatch(FORBIDDEN)
  })
})
