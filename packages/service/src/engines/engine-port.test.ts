// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type AddressInfo, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { freePort } from './engine-port.ts'

const held: Server[] = []
afterEach(async () => {
  await Promise.all(held.splice(0).map((server) => new Promise((resolve) => server.close(resolve))))
})
const hold = (host = '127.0.0.1') =>
  new Promise<number>((resolve) => {
    const server = createServer()
    held.push(server)
    server.listen(0, host, () => resolve((server.address() as AddressInfo).port))
  })

describe('本机模拟撮合的桥端口（#3324）', () => {
  it('被占着换一个空闲的，空着就用它', async () => {
    const taken = await hold()
    const other = await freePort(taken)
    expect(other).not.toBe(taken)
    expect(await freePort(other)).toBe(other)
  })

  it('只占着 IPv6 回环也算占着', async () => {
    const taken = await hold('::1')
    expect(await freePort(taken)).not.toBe(taken)
  })
})
