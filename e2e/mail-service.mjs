// SPDX-License-Identifier: AGPL-3.0-only
// 邮件推送渠道的浏览器测试（e2e/email-channel.spec.ts，#3089）：单开一个本机服务（正式的主范围鉴权、内存保险箱）加一个本机假 SMTP 收件端
// （packages/service/src/dev/fake-smtp.ts，不加密模式：浏览器测试不碰证书，三种加密在服务的单测里各走一遍）。不连外网。
// 本机服务依赖 Node 的 ES2023 API。前端测试只通过配套声明使用它，避免扩大浏览器的 ES2022 能力范围（同 journeys/alert-service.mjs）。
import { generateToken, MAIN_PRINCIPAL } from '../packages/service/src/access.ts'
import { createConnectionList } from '../packages/service/src/connection-list.ts'
import { startFakeSmtp } from '../packages/service/src/dev/fake-smtp.ts'
import { createManualClock } from '../packages/service/src/dev/manual-clock.ts'
import { createMemoryVault } from '../packages/service/src/dev/memory-vault.ts'
import { simAdapter } from '../packages/service/src/dev/sim-source.ts'
import { createInboxStore } from '../packages/service/src/inbox/store.ts'
import { mainOnly } from '../packages/service/src/monitor/route.ts'
import { createMonitorService } from '../packages/service/src/monitor/service.ts'
import { createService } from '../packages/service/src/server.ts'
import { createScope } from '../packages/service/src/sources.ts'

export async function withMailService(origin, start, use, options = {}) {
  const smtp = await startFakeSmtp({
    security: 'none',
    user: 'bot@example.test',
    password: 'right-code',
    authOptional: options.authOptional === true,
    ...(options.authDelayMs ? { authDelayMs: options.authDelayMs } : {}),
  })
  const token = generateToken()
  const scope = createScope([simAdapter()], createManualClock(start))
  // 测试里不等 1 秒的重试间隔：失败路径（授权码错）本来就不重试，连不上才重试。
  const monitor = createMonitorService({
    scope,
    inbox: createInboxStore(),
    vault: createMemoryVault(),
    emailOptions: { retryDelayMs: 0 },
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
    await use({ url: `http://127.0.0.1:${port}`, token }, smtp)
  } finally {
    monitor.close()
    await service.close()
    await smtp.close()
  }
}
