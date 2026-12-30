// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务跟外界说话的约定：主进程 ↔ 服务进程的消息，和健康检查的响应形状（决策记录 0020）。
// 只有类型和纯函数，不碰 Node 与 Electron：外壳（packages/desktop）用它收发消息，服务自己用它解析。
// 前端不引入这个包（依赖图里没有它，见 .dependency-cruiser.cjs 的 frontend-not-service）：它在 src/connections/service/local-service.ts
// 里按同样的形状自己校验响应，两边靠 PROTOCOL_VERSION 对齐。

export const SERVICE_NAME = 'katana-service'

/**
 * 线上约定的版本：响应形状、鉴权方式或 WebSocket 消息有不兼容改动时加一，界面见到不认识的版本就报「版本不符」。
 * 与前端、WebSocket 的 hello 用同一个数（市场包 wire 里定，不是三处各写一份）。
 */
export { PROTOCOL_VERSION } from '@katanaview/market/wire/protocol'
import { isMessage, type Message } from '@katanaview/market/wire/message'
import { PROTOCOL_VERSION } from '@katanaview/market/wire/protocol'

export type { Message }

export const HEALTH_PATH = '/health'
/** POST：用 Bearer 换一张 WebSocket 的一次性票据（10 秒、只能用一次、绑定来源）。 */
export const TICKET_PATH = '/ticket'
/** GET 升级成 WebSocket；票据在 Sec-WebSocket-Protocol 里（katana.v6, ticket.<票据>）。 */
export const WS_PATH = '/ws'

/** 健康检查的响应（GET /health，要过 Host / Origin / token 三关）。 */
export type HealthResponse = {
  ok: true
  service: typeof SERVICE_NAME
  protocol: typeof PROTOCOL_VERSION
  version: string
}

/**
 * 密钥保险箱的设置（#405）：主进程把系统钥匙串里的主密钥（base64，32 字节）连同密文存放的目录交给服务；
 * 钥匙串用不了就交「用不了」和原因（消息描述符，界面按语言翻），服务据此明说不能保存密钥，不退回明文。主密钥只走这条私有通道。
 */
export type VaultInit = { directory: string; masterKey: string } | { unavailable: Message }

/** 主进程发给服务进程的第一条消息：这一次运行的 token 与允许的来源。token 只走这条私有通道，不进命令行参数、环境变量与日志。 */
export type InitMessage = {
  type: 'init'
  token: string
  /** 允许的 Origin，逐个全等比较（外壳的自定义协议、开发服务器的来源）。 */
  allowedOrigins: readonly string[]
  version: string
  /**
   * 交易模块存数据的目录（决策记录 0029 第 7 节；外壳给用户数据目录下的 trading）。不给就不启用交易模块：
   * 交易这一族 op 回 unavailable，不退到内存库悄悄用。
   */
  dataDir?: string
  /** 没有就是没有可用的保险箱（不是桌面外壳拉起的）。 */
  vault?: VaultInit
  /** 外壳读到的系统代理（#1609）：地址（http://主机:端口、socks5h://… 等）；null 是系统说直连；不给是没有外壳可问（开发入口、网页版）。 */
  systemProxy?: string | null
}

/** 系统代理变了（外壳定时重新问系统，变了才发）。url 同 InitMessage.systemProxy。 */
export type SystemProxyMessage = { type: 'system-proxy'; url: string | null }

/** 请服务收尾退出。 */
export type ShutdownMessage = { type: 'shutdown' }

export type HostMessage = InitMessage | ShutdownMessage | SystemProxyMessage

/** 服务监听成功后告诉主进程用哪个端口。 */
export type ReadyMessage = { type: 'ready'; port: number }

/** 面板起的引擎现在跑不跑：外壳关最后一个窗口前要先问（关了引擎跟着停）。 */
export type EngineRunningMessage = { type: 'engine'; running: boolean }

export type ServiceMessage = ReadyMessage | EngineRunningMessage

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0

/** 认不得的保险箱设置整条消息作废（null），不退回「没有保险箱」：设置坏了是外壳的 bug，要被看见。 */
function parseVault(value: unknown): { ok: true; vault: VaultInit | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, vault: undefined }
  if (!isRecord(value)) return { ok: false }
  if (isMessage(value.unavailable)) return { ok: true, vault: { unavailable: value.unavailable } }
  if (nonEmptyString(value.directory) && nonEmptyString(value.masterKey))
    return { ok: true, vault: { directory: value.directory, masterKey: value.masterKey } }
  return { ok: false }
}

/** 代理地址里允许的协议（系统代理、环境变量、自定义都只认这些）。 */
export const PROXY_PROTOCOLS = ['http:', 'https:', 'socks:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'] as const

/** 外壳交来的系统代理：null 或一个协议认得的地址；别的整条消息作废（外壳的 bug 要被看见）。 */
function parseSystemProxy(value: unknown): { ok: true; url: string | null } | { ok: false } {
  if (value === null) return { ok: true, url: null }
  if (typeof value !== 'string') return { ok: false }
  try {
    return (PROXY_PROTOCOLS as readonly string[]).includes(new URL(value).protocol)
      ? { ok: true, url: value }
      : { ok: false }
  } catch {
    return { ok: false }
  }
}

/** 认不得的消息一律 null，由调用方当作出错，不猜。 */
export function parseHostMessage(data: unknown): HostMessage | null {
  if (!isRecord(data)) return null
  if (data.type === 'shutdown') return { type: 'shutdown' }
  if (data.type === 'system-proxy') {
    const proxy = parseSystemProxy(data.url)
    return proxy.ok ? { type: 'system-proxy', url: proxy.url } : null
  }
  if (data.type !== 'init') return null
  const { token, allowedOrigins, version, dataDir } = data
  if (typeof token !== 'string' || typeof version !== 'string') return null
  if (!Array.isArray(allowedOrigins) || !allowedOrigins.every((origin) => typeof origin === 'string')) return null
  if (dataDir !== undefined && (typeof dataDir !== 'string' || dataDir === '')) return null
  const vault = parseVault(data.vault)
  if (!vault.ok) return null
  const systemProxy = data.systemProxy === undefined ? undefined : parseSystemProxy(data.systemProxy)
  if (systemProxy && !systemProxy.ok) return null
  return {
    type: 'init',
    token,
    allowedOrigins: [...(allowedOrigins as string[])],
    version,
    ...(dataDir === undefined ? {} : { dataDir }),
    ...(vault.vault ? { vault: vault.vault } : {}),
    ...(systemProxy ? { systemProxy: systemProxy.url } : {}),
  }
}

export function parseServiceMessage(data: unknown): ServiceMessage | null {
  if (!isRecord(data)) return null
  if (data.type === 'engine')
    return typeof data.running === 'boolean' ? { type: 'engine', running: data.running } : null
  if (data.type !== 'ready') return null
  const { port } = data
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535) return null
  return { type: 'ready', port }
}
