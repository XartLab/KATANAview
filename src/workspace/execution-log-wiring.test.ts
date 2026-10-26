// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { createConsoleController } from './store'

// 默认接线（决策记录 0029）：控制器的执行入口是接本机服务链路的客户端，页面里没有网关。
// 原来这里断言「网关的日志写进应用日志」；网关搬进了服务，锁的日志由服务写（服务自己的日志），页面一侧只剩这条接线要守：
// 没连上服务时命令不出页面、也没有任何本地替身代为执行。

it('默认接线：没连上本机服务，下单和上锁都被拒，不在本地执行', async () => {
  const map = new Map<string, string>()
  const controller = createConsoleController({
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  })
  expect(controller.execution.store.state).toMatchObject({ connected: false, locked: false })
  expect(await controller.execution.setLocked(true)).toMatchObject({ ok: false })
  expect(controller.execution.store.state.locked).toBe(false)
  expect(
    await controller.execution.place({ account: 'a', instrument: 'X@y', side: 'buy', type: 'market', qty: '1' }),
  ).toMatchObject({ ok: false, message: '未连接本机服务，不能下单' })
})
