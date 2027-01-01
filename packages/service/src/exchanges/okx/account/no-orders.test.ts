// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 本票（#405）的底线：账户只读，**没有任何下单、撤单、改单、改持仓模式、改杠杆的代码路径**。依赖规则管不了「调了 okx-api 的哪个方法」，
// 这里读源码守着：okx/account/ 里（不含测试）出现写接口的名字就红；rest.ts / stream.ts 调 okx-api 的方法必须在白名单里。
// 假 OKX 一侧还有另一道：它只收 GET，写请求回 405 并记下，manager.test.ts / rest.test.ts 断言它从没收到过。
// 第三方库 okx-api 自己带着下单的方法（打进 service.cjs 的是整个库），那些我们不调用：下面第二、三项守着这一点。

const DIRECTORY = fileURLToPath(new URL('.', import.meta.url))
const sources = readdirSync(DIRECTORY)
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .map((name) => ({ name, text: readFileSync(join(DIRECTORY, name), 'utf8') }))

// 去掉注释再扫（注释里解释「没有下单」要提到这些词）。
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const WRITE =
  /submitOrder|placeOrder|batchSubmit|cancelOrder|cancelAllOrders|amendOrder|closePosition|setPositionMode|setLeverage|setMarginMode|postPrivate|deletePrivate|putPrivate|WebsocketAPIClient|\/api\/v5\/trade\/(order|batch|cancel|amend|close)|\/api\/v5\/account\/(set-|position\/margin)|\bmethod:\s*['"](POST|PUT|DELETE|PATCH)/i

/** okx-api 的 RestClient 里账户这一票会用到的方法：全是 GET 的读。 */
const REST_METHODS = new Set([
  'getAccountConfiguration',
  'getBalance',
  'getPositions',
  'getOrderList',
  'getAlgoOrderList',
  'getOrderHistory',
  'getFills',
  'getBillsArchive',
])
// getWsStore 与 executeReconnectableClose：代理设置变了，断开已连上的连接让 okx-api 重连（#1609），不发任何请求。
const STREAM_METHODS = new Set(['on', 'subscribe', 'closeAll', 'getWsStore', 'executeReconnectableClose'])

describe('OKX 账户只读：没有下单路径', () => {
  it('okx/account/ 里有源码可扫', () => {
    expect(sources.map((item) => item.name)).toEqual(
      expect.arrayContaining(['rest.ts', 'stream.ts', 'manager.ts', 'mapping.ts', 'credentials.ts']),
    )
  })

  it('源码里没有任何写接口的名字', () => {
    for (const { name, text } of sources) expect(code(text), name).not.toMatch(WRITE)
  })

  it('rest.ts 只调白名单里的读方法', () => {
    const rest = sources.find((item) => item.name === 'rest.ts')!
    const used = [...code(rest.text).matchAll(/\bclient\.(\w+)\(/g)].map((match) => match[1])
    expect(used.length).toBe(REST_METHODS.size)
    for (const method of used) expect(REST_METHODS.has(method), method).toBe(true)
  })

  it('stream.ts 只调订阅、监听与关闭', () => {
    const stream = sources.find((item) => item.name === 'stream.ts')!
    const used = [...code(stream.text).matchAll(/\bclient\.(\w+)\(/g)].map((match) => match[1])
    expect(used.length).toBeGreaterThan(0)
    for (const method of used) expect(STREAM_METHODS.has(method), method).toBe(true)
  })

  it('这几个检查真的会红：把下单的写法塞进去能被扫出来', () => {
    expect(code("client.submitOrder({ instId: 'BTC-USDT' })")).toMatch(WRITE)
    expect(code("client.postPrivate('/api/v5/trade/order', {})")).toMatch(WRITE)
    expect(code('client.cancelOrder(order)')).toMatch(WRITE)
    expect(code("fetch(url, { method: 'POST' })")).toMatch(WRITE)
    expect(code('await client.setPositionMode({ posMode })')).toMatch(WRITE)
    expect(code('// 没有 submitOrder，也不会 cancelOrder\nconst a = 1')).not.toMatch(WRITE)
    expect(
      new Set([...code('client.getFills(x); client.submitOrder(y)').matchAll(/\bclient\.(\w+)\(/g)].map((m) => m[1])),
    ).not.toEqual(REST_METHODS)
  })
})
