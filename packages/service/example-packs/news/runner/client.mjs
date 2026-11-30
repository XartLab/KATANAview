// SPDX-License-Identifier: MIT
// 向新闻服务要时间流：一次 HTTP GET，取不到就抛带原因的错（不回空表，决策记录 0005）。
// 与 server.mjs 分开，是为了测试能不起 MCP 进程就调它（超时、错误信息）。

/**
 * 新闻服务一页最多给这么多：服务端 server/feed/params.ts 的 MAX_LIMIT（200；那里注释写明是待定值，没按前端实测推出，
 * 提交 06acca5，2026-11-27 读）。服务改了上限，这里要跟着改，否则 limit 会被服务拒掉（400）。
 */
export const LIMIT_MAX = 200

/**
 * 一次取数最多等多久：与清单里这个运行器的 timeoutMs 是同一个数（30 s，测试核对两处相等）。
 * 依据：没有对真实服务的实测（README 里写了，实测在 XartLab/KATANAview#2063），所以和宿主给整次调用的上限取一样的数，
 * 不另编一个更严的；不设的话宿主到点会杀进程，用户只看到「超时」，这里到点自己抛错，写明是哪台服务没答。
 */
export const FETCH_TIMEOUT_MS = 30_000

/** 错误信息里带的服务原因最多取几个字符（服务的 400 / 403 带 { message }）。待定：只为不把一整页 HTML 塞进错误里。 */
const REASON_MAX = 200

export function baseUrl(env = process.env) {
  const raw = env.NEWSNOW_URL
  if (!raw) throw new Error('NEWSNOW_URL is not set')
  return raw.replace(/\/+$/, '')
}

/** 服务答非 2xx 时的原因：响应体是 { message } 取 message，否则取正文开头；都没有就空。 */
async function reasonOf(response) {
  let body = ''
  try {
    body = await response.text()
  } catch {
    return ''
  }
  try {
    const message = JSON.parse(body)?.message
    if (typeof message === 'string' && message !== '') return message.slice(0, REASON_MAX)
  } catch {
    // 不是 JSON：下面取正文开头
  }
  return body.trim().slice(0, REASON_MAX)
}

/** GET {base}/api/feed?...；params 里值为 undefined 的不带。返回解析好的 JSON。 */
export async function fetchFeed(base, params, { timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  const url = new URL(`${base}/api/feed`)
  for (const [name, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(name, String(value))
  let response
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    if (error?.name === 'TimeoutError')
      throw new Error(`news service at ${url.host} did not answer within ${timeoutMs} ms`)
    const why = error?.cause?.code ?? error?.cause?.message ?? error?.message ?? String(error)
    throw new Error(`news service at ${url.host} is not reachable (${why})`)
  }
  if (!response.ok) {
    const reason = await reasonOf(response)
    throw new Error(`news service answered ${response.status}${reason ? `: ${reason}` : ''}`)
  }
  try {
    return await response.json()
  } catch (error) {
    if (error?.name === 'TimeoutError')
      throw new Error(`news service at ${url.host} did not finish answering within ${timeoutMs} ms`)
    throw new Error('news service answered a body that is not JSON')
  }
}

/** 表的 source.provider：tableSchema 限 64 个字符（src/runners/table.ts），长域名会让整张表变 bad_result，所以截断。 */
export const providerOf = (base) => `newsnow fork at ${new URL(base).host}`.slice(0, 64)
