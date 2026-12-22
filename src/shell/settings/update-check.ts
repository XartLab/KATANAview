// SPDX-License-Identifier: AGPL-3.0-only
// 检查更新：只读本仓库 GitHub Releases 的公开列表，比版本号，不下载、不安装（决策记录 0020，decisions.md 2026-12-20）。
// 读 /releases 而不是 /releases/latest：release.yml 发的都是预发布（prerelease: true），/latest 不返回预发布，永远是 404。
// 列表按创建时间排，不按版本，所以自己取最大的；标签不是 x.y.z 的跳过。文档 2026-12-20 读自 docs.github.com/rest/releases/releases#list-releases。

import { REPO_SLUG } from '../app-info'

export const RELEASES_API = `https://api.github.com/repos/${REPO_SLUG}/releases?per_page=30`
const TIMEOUT_MS = 10_000
const REPO_HOST = 'https://github.com/'

export type Release = {
  version: string
  url: string
  notes: string
  prerelease: boolean
  publishedAt: number | null
}

export type UpdateFailure =
  | { reason: 'offline' | 'unreachable' | 'timeout' | 'limited' | 'missing' | 'unreadable' }
  | { reason: 'status'; status: number }

export type UpdateCheck =
  | { kind: 'newer' | 'latest' | 'ahead'; release: Release }
  | { kind: 'none' }
  | ({ kind: 'failed' } & UpdateFailure)

type Parsed = { core: readonly [number, number, number]; pre: readonly string[] }

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/

export function parseVersion(text: string): Parsed | null {
  const match = VERSION.exec(text.trim())
  if (!match) return null
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split('.') : [] }
}

const NUMERIC = /^\d+$/

/** 语义化版本的先后（semver.org §11）：先比 x.y.z，再比预发布段：没有预发布段的更新，数字段小于字母段，段少的更旧。 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) return 0
  for (let i = 0; i < 3; i++) if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1
  if (left.pre.length === 0 || right.pre.length === 0) return Math.sign(right.pre.length - left.pre.length)
  for (let i = 0; i < Math.min(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i]
    const y = right.pre[i]
    if (x === y) continue
    const numbers = NUMERIC.test(x) && NUMERIC.test(y)
    if (numbers) return Number(x) < Number(y) ? -1 : 1
    if (NUMERIC.test(x) !== NUMERIC.test(y)) return NUMERIC.test(x) ? -1 : 1
    return x < y ? -1 : 1
  }
  return Math.sign(left.pre.length - right.pre.length)
}

function toRelease(raw: unknown): Release | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (item.draft === true || typeof item.tag_name !== 'string' || parseVersion(item.tag_name) === null) return null
  if (typeof item.html_url !== 'string' || !item.html_url.startsWith(REPO_HOST)) return null
  const published = typeof item.published_at === 'string' ? Date.parse(item.published_at) : Number.NaN
  return {
    version: item.tag_name.trim().replace(/^v/, ''),
    url: item.html_url,
    notes: typeof item.body === 'string' ? item.body : '',
    prerelease: item.prerelease === true,
    publishedAt: Number.isFinite(published) ? published : null,
  }
}

/** 列表里版本最大的一条；草稿、标签读不懂的、链接不在 github.com 的不算。 */
export function newestRelease(list: readonly unknown[]): Release | null {
  let best: Release | null = null
  for (const raw of list) {
    const release = toRelease(raw)
    if (release && (!best || compareVersions(release.version, best.version) > 0)) best = release
  }
  return best
}

export async function checkForUpdate(
  current: string,
  options: { fetchImpl?: typeof fetch; online?: boolean; signal?: AbortSignal } = {},
): Promise<UpdateCheck> {
  const { fetchImpl = (input, init) => fetch(input, init), online = true } = options
  if (!online) return { kind: 'failed', reason: 'offline' }
  if (parseVersion(current) === null) return { kind: 'failed', reason: 'unreadable' }
  let reply: Response
  try {
    reply = await fetchImpl(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
      signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(options.signal ? [options.signal] : [])]),
    })
  } catch (failure) {
    return {
      kind: 'failed',
      reason: failure instanceof Error && failure.name === 'TimeoutError' ? 'timeout' : 'unreachable',
    }
  }
  if (reply.status === 403 || reply.status === 429) return { kind: 'failed', reason: 'limited' }
  if (reply.status === 404) return { kind: 'failed', reason: 'missing' }
  if (!reply.ok) return { kind: 'failed', reason: 'status', status: reply.status }
  let body: unknown
  try {
    body = await reply.json()
  } catch {
    return { kind: 'failed', reason: 'unreadable' }
  }
  if (!Array.isArray(body)) return { kind: 'failed', reason: 'unreadable' }
  const release = newestRelease(body)
  if (!release) return body.length === 0 ? { kind: 'none' } : { kind: 'failed', reason: 'unreadable' }
  const order = compareVersions(release.version, current)
  return { kind: order > 0 ? 'newer' : order === 0 ? 'latest' : 'ahead', release }
}
