// SPDX-License-Identifier: AGPL-3.0-only
// 部件页的出口（决策记录 0053，#2061）。每个浏览器里的部件 realm 用自己的子域名 `w-<随机>.localhost:<端口>` 载入页面，
// 浏览器按站点分进程，一个部件死循环不拖慢别的部件。这些请求不带 token（iframe 的导航带不了）：
// 只认 Host 是这种子域的请求，只出登记表里的部件页，别的一律 404；主接口（Host 是 127.0.0.1）收不到它们，它们也够不到主接口。
//   GET /p/<包>/<部件>/<哈希>   部件页：入口脚本内联在页面里（部件入口必须是单文件的自包含脚本），CSP 的 script-src 是它的 sha256，
//                              connect-src 只开包声明的域名；读出来的字节再核一遍哈希，磁盘上被改过的不发
// 部件页之外的列表接口 GET /widgets 走主接口（要 token），给界面看有哪些部件、各自的哈希。
import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  buildCsp,
  buildWidgetPage,
  inlineScript,
  isRealmHost,
  LOCKDOWN_SCRIPT,
  type WidgetListing,
} from '@katana/widget-sdk'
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

/**
 * 一张登记表就是它自己；开发入口有两张（#2272）：设置 › 扩展与 `katana-pack dev` 装进的主范围、测试车道的 /__test/packs 装夹具包的那张。
 * 给多张时按次序查，同一个 包/部件 先到的赢；列表是各张的并集。
 */
export function createWidgetsService(source: PackRegistry | readonly PackRegistry[]): WidgetsService {
  const registries: readonly PackRegistry[] = Array.isArray(source) ? source : [source]
  const items = () => {
    // 同一个 包/部件 先到的赢（与 find 一致）：列表里只出一条，免得界面看到两项、后一项的页面又被前一项遮住。
    const seen = new Set<string>()
    return registries
      .flatMap((registry) => registry.items('widgets').map((row) => row.data as WidgetItem))
      .filter((item) => !seen.has(`${item.pack}/${item.id}`) && Boolean(seen.add(`${item.pack}/${item.id}`)))
  }
  const find = (pack: string, widget: string) => {
    for (const registry of registries) {
      const row = registry.get('widgets', pack, widget)
      if (row) return { item: row.data as WidgetItem, registry }
    }
    return undefined
  }

  const sha256 = (text: string | Uint8Array, encoding: 'hex' | 'base64') =>
    createHash('sha256').update(text).digest(encoding)
  const lockdownHash = sha256(LOCKDOWN_SCRIPT, 'base64')

  async function page(response: ServerResponse, head: boolean, pack: string, widget: string, hash: string) {
    const found = find(pack, widget)
    const item = found?.item
    const dir = found?.registry.list().find((status) => status.id === pack && status.state === 'active')?.dir
    if (!item || item.hash !== hash || !dir) return notFound(response)
    let bytes: Uint8Array
    try {
      bytes = await packFiles(dir).readBytes(item.entry)
    } catch {
      return notFound(response)
    }
    // 登记之后文件被改过：这个哈希对应的内容已经不在了，不发别的内容冒充。
    if (sha256(bytes, 'hex') !== hash) return notFound(response)
    const entryScript = inlineScript(new TextDecoder().decode(bytes))
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      // 联网域名来自登记表，包更新后会变；页面带着 CSP，所以不缓存。
      'cache-control': 'no-store',
      'content-security-policy': buildCsp(item.network, [lockdownHash, sha256(entryScript, 'base64')]),
      ...SECURITY_HEADERS,
    })
    response.end(head ? undefined : buildWidgetPage(entryScript))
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
      // ['', 'p', pack, widget, hash]
      if (parts[0] === '' && parts[1] === 'p' && parts.length === 5)
        return page(response, head, parts[2]!, parts[3]!, parts[4]!)
      return notFound(response)
    },
  }
}
