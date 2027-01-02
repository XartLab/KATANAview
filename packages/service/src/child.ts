// SPDX-License-Identifier: AGPL-3.0-only
// 桌面外壳里的服务进程入口（Electron 的 utilityProcess，决策记录 0020）：主进程 fork 它，经 parentPort 发第一条 init 消息
// （token、允许的来源、版本），服务监听成功后回 ready 与端口；主进程发 shutdown 就收尾退出。
// 做法照 OpenChart 的 platform/desktop/src/backend-entry.ts 与 host-protocol.ts（longsurf-ai/openchart，2026-10-16 读，只照思路自己写）：
// token 走 Electron 的私有消息通道，不进命令行参数。
// 本包不依赖 Electron：parentPort 的形状在这里按需声明，runChild 接受任何同形状的端口，单测里用假的。

import type { LiveSources } from './exchanges/okx/live.ts'
import type { Network } from './network/network.ts'
import { createProductionSources, type ProductionOptions } from './production.ts'
import type { TasksService } from './tasks/route.ts'
import { parseHostMessage, type ServiceMessage } from './protocol.ts'
import { createVaultFromInit } from './secrets/vault.ts'
import { createService, type Service } from './server.ts'
export { targets } from './trading/paper-targets.ts'

/** utilityProcess 里的 process.parentPort 用到的那一小部分。 */
export type ParentPort = {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: ServiceMessage): void
}

export type ChildHooks = {
  /** 收尾退出；默认 process.exit。 */
  exit?: (code: number) => void
  /** 出错的报告处；默认 console.error（不会带 token：错误里不放它）。 */
  report?: (message: string) => void
  /** 数据源装配的选项（测试用）：A 股异动源的开关与钟点（production.ts 的 cnWatch）、盘后管道开机起不起（closePipelineAtStart）；默认不传，照正式的来。 */
  production?: Pick<ProductionOptions, 'cnWatch' | 'closePipelineAtStart'>
}

export function runChild(port: ParentPort, hooks: ChildHooks = {}): void {
  const exit = hooks.exit ?? ((code: number) => process.exit(code))
  const report = hooks.report ?? ((message: string) => console.error(message))
  let starting: Promise<Service> | null = null
  let sources: LiveSources | null = null
  let flushDerivatives: (() => Promise<void>) | null = null
  let network: Network | null = null
  let tasks: TasksService | null = null
  let closeMonitor: (() => Promise<void>) | null = null
  let closePacks: (() => Promise<void>) | null = null

  const handle = async (data: unknown) => {
    const message = parseHostMessage(data)
    if (!message) throw new Error('收到认不得的消息')
    if (message.type === 'init') {
      if (starting) throw new Error('重复收到 init')
      // 数据源见 production.ts。保险箱按外壳交来的主密钥造（拿不到系统钥匙串就是不可用，不退回明文）；主密钥只在这一步用，不进服务的选项。
      const { vault, dataDir, systemProxy, ...options } = message
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给外壳的错误回报，是日志性质
      const log = (text: string, error?: unknown) => report(error instanceof Error ? `${text}：${error.message}` : text)
      const production = createProductionSources({
        vault: createVaultFromInit(vault),
        dataDir,
        log,
        ...(systemProxy === undefined ? {} : { systemProxy }),
        ...hooks.production,
      })
      sources = production.sources
      flushDerivatives = production.flushDerivatives
      network = production.network
      tasks = production.tasks
      closeMonitor = production.closeMonitor
      production.watchEngine((running) => port.postMessage({ type: 'engine', running }))
      closePacks = production.closePacks
      const service = createService({
        ...options,
        hub: sources.hub,
        credentials: production.credentials,
        ...(production.connections ? { connections: production.connections } : {}),
        connectionList: production.connectionList,
        dataSources: production.dataSources,
        network: production.network,
        refresh: production.refresh,
        chat: production.chat,
        inbox: production.inbox,
        cnWatch: production.cnWatch,
        dataStatus: production.dataStatus,
        tasks: production.tasks,
        pageCalls: production.pageCalls,
        mcp: production.mcp,
        closePipeline: production.closePipeline,
        monitor: production.monitor,
        widgets: production.widgets,
        packs: production.packs,
        backup: production.backup,
        dataDir,
        ashareRouting: production.ashareRouting,
        historyCache: production.historyControl,
      })
      starting = Promise.resolve(service)
      port.postMessage({ type: 'ready', port: await service.listen() })
      return
    }
    // 系统代理变了（外壳定时问系统，变了才发）：服务还没起来就来了的丢掉（init 里带的才是起点）。
    if (message.type === 'system-proxy') return network?.setSystemProxy(message.url)
    // shutdown 来得早（还没 init）也照常退出；已经在启动的等它启动完再关。
    const service = await starting?.catch(() => null)
    await service?.close()
    sources?.close()
    await flushDerivatives?.()
    network?.close()
    tasks?.close()
    await closeMonitor?.()
    await closePacks?.()
    exit(0)
  }

  port.on('message', ({ data }) => {
    handle(data).catch((error: unknown) => {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 报给主进程的错误报告（写日志），不进界面
      report(error instanceof Error ? error.message : '服务出错')
      exit(1)
    })
  })
}

/** 作为 utilityProcess 的入口被 fork 时：process.parentPort 才有。直接用 node 跑它没有意义，明说。 */
const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort
if (parentPort) runChild(parentPort)
