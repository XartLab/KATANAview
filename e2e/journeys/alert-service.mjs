// SPDX-License-Identifier: AGPL-3.0-only
// 提醒只在主范围开放。给 J05 单独开一个本机服务，保留正式的主范围鉴权，
// 只挂手动时钟驱动的模拟行情，不接交易、外部渠道或持久化目录。
// 本机服务依赖 Node 的 ES2023 API。前端测试只通过配套声明使用它，避免扩大浏览器的 ES2022 能力范围。
import { generateToken, MAIN_PRINCIPAL } from '../../packages/service/src/access.ts'
import { createConnectionList } from '../../packages/service/src/connection-list.ts'
import { createManualClock } from '../../packages/service/src/dev/manual-clock.ts'
import { createMemoryVault } from '../../packages/service/src/dev/memory-vault.ts'
import { simAdapter } from '../../packages/service/src/dev/sim-source.ts'
import { createInboxStore } from '../../packages/service/src/inbox/store.ts'
import { mainOnly } from '../../packages/service/src/monitor/route.ts'
import { createMonitorService } from '../../packages/service/src/monitor/service.ts'
import { createService } from '../../packages/service/src/server.ts'
import { createScope } from '../../packages/service/src/sources.ts'

export async function withAlertService(origin, start, use) {
  const token = generateToken()
  const clock = createManualClock(start)
  const scope = createScope([simAdapter()], clock)
  const monitor = createMonitorService({ scope, inbox: createInboxStore(), vault: createMemoryVault() })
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
    await use({ url: `http://127.0.0.1:${port}`, token }, async (time) => {
      clock.set(time)
      await monitor.settled()
    })
  } finally {
    monitor.close()
    await service.close()
  }
}
