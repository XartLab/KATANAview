// SPDX-License-Identifier: AGPL-3.0-only
// 部件页与入口脚本的出口（决策记录 0053，#2061）。每个浏览器里的部件 realm 用自己的子域名 `w-<随机>.localhost:<端口>` 载入页面，
// 浏览器按站点分进程，一个部件死循环不拖慢别的部件。这些请求不带 token（iframe 的导航带不了）：
// 只认 Host 是这种子域的请求，只出登记表里的部件页与入口脚本，别的一律 404；主接口（Host 是 127.0.0.1）收不到它们，它们也够不到主接口。
//   GET /p/<包>/<部件>/<哈希>          部件页：每次一个新的 nonce，CSP 在响应头里，connect-src 只开包声明的域名
//   GET /a/<包>/<哈希>/<入口路径>      入口脚本：路径里的哈希就是缓存键，内容不变所以不可变缓存；读出来的字节再核一遍哈希，磁盘上被改过的不发
// 部件页之外的列表接口 GET /widgets 走主接口（要 token），给界面看有哪些部件、各自的哈希。
import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { assetPath, buildCsp, buildWidgetPage, isRealmHost, newNonce, type WidgetListing } from '@katana/widget-sdk'
import { packFiles } from '../packs/files.ts'
import type { PackRegistry } from '../packs/types.ts'
import type { WidgetItem } from './category.ts'

export const WIDGETS_PATH = '/widgets'

export type WidgetsService = {
  /** 登记表里的全部部件（GET /widgets 的内容）。 */
  list(): WidgetListing[]
  /** 这个请求是不是发给部件子域的：是就不再走主接口的任何一关。 */
  claims(request: IncomingMessage, port: number): boolean
  serve(request: IncomingMessage, response: ServerResponse): Promise<void>
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
} as const

function notFound(response: ServerResponse) {
  response.writeHead(404, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    ...SECURITY_HEADERS,
  })
  response.end('not found')
}

export function createWidgetsService(registry: PackRegistry): WidgetsService {
  const items = () => registry.items('widgets').map((row) => row.data as WidgetItem)
  const find = (pack: string, widget: string) => registry.get('widgets', pack, widget)?.data as WidgetItem | undefined

  async function page(response: ServerResponse, head: boolean, pack: string, widget: string, hash: string) {
    const item = find(pack, widget)
    if (!item || item.hash !== hash) return notFound(response)
    const nonce = newNonce()
    const body = buildWidgetPage({ nonce, script: assetPath(pack, hash, item.entry) })
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      // nonce 每次不同，页面不缓存。
      'cache-control': 'no-store',
      'content-security-policy': buildCsp(item.network, nonce),
      ...SECURITY_HEADERS,
    })
    response.end(head ? undefined : body)
  }

  async function asset(response: ServerResponse, head: boolean, pack: string, hash: string, entry: string) {
    const item = registry.items('widgets', pack).find((row) => {
      const data = row.data as WidgetItem
      return data.hash === hash && data.entry === entry
    })?.data as WidgetItem | undefined
    const dir = registry.list().find((status) => status.id === pack && status.state === 'active')?.dir
    if (!item || !dir) return notFound(response)
    let bytes: Uint8Array
    try {
      bytes = await packFiles(dir).readBytes(item.entry)
    } catch {
      return notFound(response)
    }
    // 登记之后文件被改过：这个哈希对应的内容已经不在了，不发别的内容冒充。
    if (createHash('sha256').update(bytes).digest('hex') !== hash) return notFound(response)
    response.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'content-length': bytes.byteLength,
      // 哈希在路径里，同一个地址永远是同一份内容。
      'cache-control': 'public, max-age=31536000, immutable',
      ...SECURITY_HEADERS,
    })
    response.end(head ? undefined : bytes)
  }

  return {
    list: items,
    claims: (request, port) => isRealmHost(request.headers.host, port),
    async serve(request, response) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { allow: 'GET, HEAD', 'cache-control': 'no-store', ...SECURITY_HEADERS })
        return void response.end()
      }
      const head = request.method === 'HEAD'
      const { pathname } = new URL(request.url ?? '/', 'http://localhost')
      const parts = pathname.split('/')
      // ['', 'p', pack, widget, hash] 或 ['', 'a', pack, hash, ...entry]
      if (parts[0] === '' && parts[1] === 'p' && parts.length === 5)
        return page(response, head, parts[2]!, parts[3]!, parts[4]!)
      if (parts[0] === '' && parts[1] === 'a' && parts.length >= 5)
        return asset(response, head, parts[2]!, parts[3]!, parts.slice(4).join('/'))
      return notFound(response)
    },
  }
}
