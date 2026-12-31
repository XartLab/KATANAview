// SPDX-License-Identifier: AGPL-3.0-only
// 与浏览器回归使用相同的模拟引擎和原服务；数据目录由容器为每个入口单独创建。
import { register } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

register('../../packages/service/src/dev/ts-resolve.mjs', import.meta.url)
const data = process.env.KATANA_DATA_DIR
if (!data || !process.env.KATANA_SERVICE_HANDOFF) throw new Error('缺少隔离测试目录')
Object.assign(process.env, {
  KATANA_ENGINE_URL: 'off',
  KATANA_OKX: 'fake',
  KATANA_BINANCE: 'off',
  KATANA_ASHARE: 'off',
  KATANA_ALPACA: 'off',
  KATANA_MACRO: 'off',
  KATANA_DETECT: 'off',
  KATANA_SIM_ASHARE: 'fixture',
})
if (process.argv[2] === 'TALOS') {
  const { startFakeEngine } = await import('../../packages/service/src/dev/fake-engine.ts')
  const { strategyMarkets } = await import('../../e2e/journeys/strategy-markets.ts')
  const engine = await startFakeEngine()
  const market = strategyMarkets(Date.now())
  market.push(engine)
  setInterval(() => market.push(engine), 1500).unref()
  process.env.KATANA_ENGINE_URL = engine.url
  await writeFile(
    join(data, 'connections.json'),
    JSON.stringify({
      connections: [
        {
          id: 'sim',
          provider: 'sim',
          name: 'Simulation',
          autoConnect: true,
          env: 'live',
          fields: {},
          on: true,
          manual: false,
        },
      ],
    }),
    { flag: 'wx' },
  )
}
await import('../../packages/service/src/dev/run.ts')
