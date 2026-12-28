// SPDX-License-Identifier: AGPL-3.0-only
// 企业微信智能机器人渠道的浏览器测试（e2e/wecom-bot-channel.spec.ts，#3104）：单开一个本机服务（正式的主范围鉴权、内存保险箱），
// 长连接指向本机的假服务端（packages/service/src/dev/fake-wecom-bot.ts，按官方帧格式应答），心跳与退避缩短。不连外网。
// 本机服务依赖 Node 的 ES2023 API。前端测试只通过配套声明使用它（同 mail-service.mjs）。
import { generateToken, MAIN_PRINCIPAL } from '../packages/service/src/access.ts'
import { createConnectionList } from '../packages/service/src/connection-list.ts'
import { startFakeWecomBot } from '../packages/service/src/dev/fake-wecom-bot.ts'
import { createManualClock } from '../packages/service/src/dev/manual-clock.ts'
import { createMemoryVault } from '../packages/service/src/dev/memory-vault.ts'
import { simAdapter } from '../packages/service/src/dev/sim-source.ts'
import { createInboxStore } from '../packages/service/src/inbox/store.ts'
import { mainOnly } from '../packages/service/src/monitor/route.ts'
import { createMonitorService } from '../packages/service/src/monitor/service.ts'
import { createService } from '../packages/service/src/server.ts'
import { createScope } from '../packages/service/src/sources.ts'

export async function withWecomBotService(origin, start, use) {
  const bot = await startFakeWecomBot({ botId: 'katana-bot', secret: 'right-secret' })
  const token = generateToken()
  // 范围的时钟是手动时钟（同 mail-service.mjs）；长连接的状态与会话时刻按墙上时钟（monitor/service.ts 的说明）。
  const scope = createScope([simAdapter()], createManualClock(start))
  const monitor = createMonitorService({
    scope,
    inbox: createInboxStore(),
    vault: createMemoryVault(),
    wecomBot: {
      url: bot.url,
      timing: { heartbeatMs: 2000, reconnectBaseMs: 500, reconnectCapMs: 2000 },
      send: { retryDelayMs: 0 },
    },
  })
  const service = createService({
    token,
    allowedOrigins: [origin],
    version: 'test',
    hub: { scope: (principal) => (principal === MAIN_PRINCIPAL ? scope : null) },
    monitor: mainOnly(monitor),
    connectionList: createConnectionList(),
  })
  try {
    const port = await service.listen()
    await use({ url: `http://127.0.0.1:${port}`, token }, bot)
  } finally {
    monitor.close()
    await service.close()
    await bot.close()
  }
}
