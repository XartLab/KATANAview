// 本机服务跟外界说话的约定：主进程 ↔ 服务进程的消息，和健康检查的响应形状（决策记录 0020）。
// 只有类型和纯函数，不碰 Node 与 Electron：外壳（packages/desktop）用它收发消息，服务自己用它解析。
// 前端不引入这个包（依赖图里没有它，见 .dependency-cruiser.cjs 的 frontend-not-service）：它在 src/connections/local-service.ts
// 里按同样的形状自己校验响应，两边靠 PROTOCOL_VERSION 对齐。

export const SERVICE_NAME = 'katana-service'

/**
 * 线上约定的版本：响应形状、鉴权方式或 WebSocket 消息有不兼容改动时加一，界面见到不认识的版本就报「版本不符」。
 * 与前端、WebSocket 的 hello 用同一个数（市场包 wire 里定，不是三处各写一份）。
 */
export { PROTOCOL_VERSION } from '@katanaview/market/wire'
import { PROTOCOL_VERSION } from '@katanaview/market/wire'

export const HEALTH_PATH = '/health'
/** POST：用 Bearer 换一张 WebSocket 的一次性票据（10 秒、只能用一次、绑定来源）。 */
export const TICKET_PATH = '/ticket'
/** GET 升级成 WebSocket；票据在 Sec-WebSocket-Protocol 里（katana.v1, ticket.<票据>）。 */
export const WS_PATH = '/ws'

/** 健康检查的响应（GET /health，要过 Host / Origin / token 三关）。 */
export type HealthResponse = {
  ok: true
  service: typeof SERVICE_NAME
  protocol: typeof PROTOCOL_VERSION
  version: string
}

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
}

/** 请服务收尾退出。 */
export type ShutdownMessage = { type: 'shutdown' }

export type HostMessage = InitMessage | ShutdownMessage

/** 服务监听成功后告诉主进程用哪个端口。 */
export type ReadyMessage = { type: 'ready'; port: number }

export type ServiceMessage = ReadyMessage

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** 认不得的消息一律 null，由调用方当作出错，不猜。 */
export function parseHostMessage(data: unknown): HostMessage | null {
  if (!isRecord(data)) return null
  if (data.type === 'shutdown') return { type: 'shutdown' }
  if (data.type !== 'init') return null
  const { token, allowedOrigins, version, dataDir } = data
  if (typeof token !== 'string' || typeof version !== 'string') return null
  if (!Array.isArray(allowedOrigins) || !allowedOrigins.every((origin) => typeof origin === 'string')) return null
  if (dataDir !== undefined && (typeof dataDir !== 'string' || dataDir === '')) return null
  return {
    type: 'init',
    token,
    allowedOrigins: [...(allowedOrigins as string[])],
    version,
    ...(dataDir === undefined ? {} : { dataDir }),
  }
}

export function parseServiceMessage(data: unknown): ServiceMessage | null {
  if (!isRecord(data) || data.type !== 'ready') return null
  const { port } = data
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535) return null
  return { type: 'ready', port }
}
