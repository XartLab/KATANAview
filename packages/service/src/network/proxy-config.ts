// SPDX-License-Identifier: AGPL-3.0-only
import type { Message } from '@katanaview/market/wire/message'
import { getProxyForUrl } from 'proxy-from-env'
import { z } from 'zod'
import { PROXY_PROTOCOLS } from '../protocol.ts'

// 出网代理的设置与「这一个请求走哪个代理」的取法（#1609）。全局一个设置、不按连接分（用户 2026-11-06 定，照 ATAS）；
// 三选一照 Telegram Desktop 的「连接类型」（不用代理 / 使用系统代理 / 自定义，2026-11-06 读自 issue #1609 的参照，原页待核对），
// 自定义的字段照 ATAS：类型（HTTP / SOCKS5）、主机、端口、用户名、密码（字段名凭记忆，待核对：help.atas.net 没读到）。
// 「跟随系统」的说法与取法照 VS Code 的 http.proxy（留空跟随系统，系统代理由 Electron 的 session.resolveProxy 读出，2026-11-06 读自 issue #1609 的参照）。
//
// 取地址的次序（用户 2026-11-06 定）：设置 > 环境变量（HTTPS_PROXY / https_proxy，NO_PROXY 照旧）> 直连。
//   不用代理：一律直连，连环境变量也不看（明确选了就是不用）。
//   自定义：就用填的这个。
//   跟随系统：桌面外壳交来的系统代理；它说直连（或没有外壳，开发入口、网页版）就读环境变量；环境变量也没有就直连。
// NO_PROXY 只管环境变量这一条路（Node 其余部分、axios 的老语义）；系统代理的绕过名单由系统自己的 PAC 管，这里不解析。

export const PROXY_TYPES = ['http', 'socks5'] as const
export type ProxyType = (typeof PROXY_TYPES)[number]
export const PROXY_MODES = ['system', 'none', 'custom'] as const
export type ProxyMode = (typeof PROXY_MODES)[number]

export type CustomProxy = { type: ProxyType; host: string; port: number }

/** 存在偏好文件里的部分：没有任何密钥。custom 在不选自定义时也留着，切回来不用重填。 */
export type ProxyPreferences = { mode: ProxyMode; custom: CustomProxy | null }

/** 进保险箱的部分：代理的用户名和密码（用户 2026-11-06 定：不进偏好，不回给界面）。 */
export type ProxyCredentials = { username: string; password: string }

export const DEFAULT_PREFERENCES: ProxyPreferences = { mode: 'system', custom: null }

// 主机名（含点分 IPv4）或 IPv6 字面量；不含 @ / : ? # 空白，拼进地址时不会改变地址的结构。
const HOSTNAME = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/
const IPV6 = /^[0-9A-Fa-f:]*:[0-9A-Fa-f:.]*$/

const customSchema = z.object({
  type: z.enum(PROXY_TYPES),
  host: z
    .string()
    .trim()
    .max(253)
    .refine((host) => HOSTNAME.test(host) || (IPV6.test(host) && host.length >= 2)),
  port: z.number().int().min(1).max(65_535),
})

const credentialsSchema = z.object({ username: z.string().max(255), password: z.string().max(255) })

const inputSchema = z.object({
  mode: z.enum(PROXY_MODES),
  type: z.unknown().optional(),
  host: z.unknown().optional(),
  port: z.unknown().optional(),
  auth: z.union([credentialsSchema, z.null()]).optional(),
})

/** 界面交来的一次修改：custom 不给是保留原来的；auth 不给是保留、null 是清掉、给了是换掉。 */
export type ProxyUpdate = {
  mode: ProxyMode
  custom?: CustomProxy
  auth?: ProxyCredentials | null
}

const INVALID_SETTING: Message = /*i18n*/ {
  id: 'service.network.invalid',
  message: '代理设置不对：检查类型、主机和端口',
}
const NEED_CUSTOM: Message = /*i18n*/ {
  id: 'service.network.needCustom',
  message: '选了自定义就要填类型、主机和端口',
}

/** 请求体解析成一次修改；形状不对给一句话，不回显请求体的内容。 */
export function parseProxyUpdate(body: unknown): { ok: true; update: ProxyUpdate } | { ok: false; message: Message } {
  const parsed = inputSchema.safeParse(body)
  if (!parsed.success) return { ok: false, message: INVALID_SETTING }
  const { mode, type, host, port, auth } = parsed.data
  const given = type !== undefined || host !== undefined || port !== undefined
  let custom: CustomProxy | undefined
  if (given || mode === 'custom') {
    const checked = customSchema.safeParse({ type, host, port })
    if (!checked.success) return { ok: false, message: mode === 'custom' && !given ? NEED_CUSTOM : INVALID_SETTING }
    custom = checked.data
  }
  return {
    ok: true,
    update: { mode, ...(custom ? { custom } : {}), ...(auth === undefined ? {} : { auth }) },
  }
}

/** 偏好文件里读出来的东西：不合格就整份不要（回默认），不猜。 */
export function parsePreferences(value: unknown): ProxyPreferences | null {
  if (typeof value !== 'object' || value === null) return null
  const { v, mode, custom } = value as Record<string, unknown>
  if (v !== 1 || !(PROXY_MODES as readonly unknown[]).includes(mode)) return null
  let checked: CustomProxy | null = null
  if (custom !== null && custom !== undefined) {
    const parsed = customSchema.safeParse(custom)
    if (!parsed.success) return null
    checked = parsed.data
  }
  if (mode === 'custom' && !checked) return null
  return { mode: mode as ProxyMode, custom: checked }
}

/** 自定义代理拼成地址。SOCKS5 用 socks5h：域名交给代理去解析，本机的 DNS 被污染时（国内连交易所常见）也走得通。 */
export function customProxyUrl(custom: CustomProxy, credentials: ProxyCredentials | null): string {
  const scheme = custom.type === 'socks5' ? 'socks5h' : 'http'
  const host = custom.host.includes(':') ? `[${custom.host}]` : custom.host
  const auth =
    credentials && (credentials.username !== '' || credentials.password !== '')
      ? `${encodeURIComponent(credentials.username)}:${encodeURIComponent(credentials.password)}@`
      : ''
  return `${scheme}://${auth}${host}:${custom.port}`
}

export type ProxyState = {
  preferences: ProxyPreferences
  credentials: ProxyCredentials | null
  /** 桌面外壳交来的系统代理（地址）；没有外壳或系统说直连是 null。 */
  hostProxy: string | null
}

export type ProxySource = 'custom' | 'system' | 'environment'

/** 这个请求走哪个代理；null 是直连。目标地址的 ws:/wss: 折成 http:/https: 再查环境变量。 */
export function chooseProxy(state: ProxyState, url: string): { proxy: string; source: ProxySource } | null {
  const { mode, custom } = state.preferences
  if (mode === 'none') return null
  if (mode === 'custom') return custom ? { proxy: customProxyUrl(custom, state.credentials), source: 'custom' } : null
  if (state.hostProxy) return { proxy: state.hostProxy, source: 'system' }
  const proxy = getProxyForUrl(url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'))
  return proxy ? { proxy, source: 'environment' } : null
}

/** 代理地址的协议、主机、端口三样；地址不对或协议不认得抛不带地址的错：地址里可能有用户名和密码。 */
export function checkedProxy(proxy: string): { protocol: string; host: string; port: string } {
  try {
    const url = new URL(proxy)
    if (!(PROXY_PROTOCOLS as readonly string[]).includes(url.protocol)) throw new Error()
    return { protocol: url.protocol.slice(0, -1), host: url.hostname, port: url.port }
  } catch {
    throw new Error('Invalid proxy configuration')
  }
}

export type EffectiveProxy =
  | { source: 'direct' }
  | { source: ProxySource; scheme: string; host: string; port: number | null }
  | { source: 'invalid' }

/** 界面上「现在实际走哪里」：只有协议、主机、端口，没有用户名和密码。用 OKX 的地址代表（NO_PROXY 要看目标）。 */
export function describeEffective(state: ProxyState, url: string): EffectiveProxy {
  const chosen = chooseProxy(state, url)
  if (!chosen) return { source: 'direct' }
  try {
    const { protocol, host, port } = checkedProxy(chosen.proxy)
    return { source: chosen.source, scheme: protocol, host, port: port === '' ? null : Number(port) }
  } catch {
    return { source: 'invalid' }
  }
}
