// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源请求谁（#2262 的审查）：链路本地与云主机元数据地址不连（字面的、域名解析出来的都判），不跟随跳转；
// 回环与内网照常。请求口默认的 fetch 带这层判断。只连本机起的 HTTP 服务，不连外网。
import { createServer, type Server } from 'node:http'
import { type AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { decodeJson } from '../http.ts'
import { parseConfig } from './config.ts'
import { DEMO_YAML } from './exchange-fixture.ts'
import { providerWith } from './query.ts'
import { blockedTarget, guardedFetch, isBlockedAddress } from './url-guard.ts'

const parsed = parseConfig(DEMO_YAML, { venues: ['DEMOEX'] })
if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
const config = parsed.config

let server: Server | null = null
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = null
})

/** 本机起一个服务：/jump 跳到 /final，/final 回一个 JSON 数组。 */
async function serve(): Promise<string> {
  server = createServer((request, response) => {
    if (request.url === '/jump') {
      response.writeHead(302, { location: '/final' })
      response.end()
    } else {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end('[]')
    }
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`
}

describe('请求口不连链路本地与元数据地址，不跟随跳转', () => {
  it('名单：链路本地、云主机元数据（含 IPv4 映射与 NAT64 写法）在；回环、内网、公网不在', () => {
    for (const address of [
      '169.254.169.254',
      '169.254.0.23',
      'fe80::1',
      '::ffff:169.254.169.254',
      'fd00:ec2::254',
      '168.63.129.16',
      '::a9fe:a9fe',
      '2002:a9fe:a9fe::',
      '2002:6464:64c8::1',
      '64:ff9b:1::a9fe:a9fe',
      '64:ff9b::a83f:8110',
    ])
      expect(isBlockedAddress(address), address).toBe(true)
    for (const address of ['100.100.100.200', '64:ff9b::a9fe:a9fe'])
      expect(isBlockedAddress(address), address).toBe(true)
    for (const address of ['127.0.0.1', '::1', '10.0.0.5', '192.168.1.10', '172.16.0.1', '8.8.8.8', 'not-an-ip'])
      expect(isBlockedAddress(address), address).toBe(false)
    expect(blockedTarget('http://[::ffff:a9fe:a9fe]/x')).toBe('::ffff:a9fe:a9fe')
    expect(blockedTarget('http://metadata.google.internal/')).toBeNull()
  })

  it('域名解析出被拦的地址：不发请求，报被拦的地址；解析出公网地址照常发，且不跟随跳转', async () => {
    const sent: Array<{ url: string; redirect: string | undefined }> = []
    const fake: typeof fetch = async (input, init) => {
      sent.push({ url: input instanceof Request ? input.url : input.toString(), redirect: init?.redirect })
      return new Response('[]')
    }
    const lookup = async (host: string) =>
      host === 'metadata.google.internal' ? [{ address: '169.254.169.254' }] : [{ address: '93.184.215.14' }]
    const guarded = guardedFetch(fake, lookup)
    await expect(guarded('http://metadata.google.internal/computeMetadata/v1/')).rejects.toMatchObject({
      code: 'KATANA_BLOCKED_TARGET',
      message: expect.stringContaining('169.254.169.254'),
    })
    await expect(guarded('http://[fe80::1]:8080/')).rejects.toMatchObject({ code: 'KATANA_BLOCKED_TARGET' })
    expect(sent).toEqual([])
    await guarded('https://api.example.com/k', { method: 'GET' })
    expect(sent).toEqual([{ url: 'https://api.example.com/k', redirect: 'manual' }])
  })

  it('默认的请求口：元数据地址直接报原因，不去连', async () => {
    const provider = providerWith(config, { rpm: 6000, timeout: 1 })
    await expect(provider.request('http://169.254.169.254/latest/meta-data/', decodeJson)).rejects.toMatchObject({
      name: 'UpstreamError',
      message: expect.stringContaining('链路本地或云主机元数据'),
    })
  })

  it('默认的请求口：上游回 302 按失败报，不跟过去', async () => {
    const base = await serve()
    const provider = providerWith(config, { rpm: 6000, timeout: 5 })
    await expect(provider.request(`${base}/final`, decodeJson)).resolves.toEqual([])
    await expect(provider.request(`${base}/jump`, decodeJson)).rejects.toMatchObject({
      name: 'UpstreamError',
      message: expect.stringContaining('302'),
    })
  })
})
