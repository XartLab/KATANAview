// SPDX-License-Identifier: AGPL-3.0-only
// 测试车道这一套环境怎么起：本机服务（测试车道，时间固定）与整个应用的打包产物预览。
// playwright.config.ts 的两个 webServer 与 `pnpm verify launch --lane`（scripts/verify/launch.mjs）共用这一份，免得两边各写一份命令与环境变量、日久对不上。
// 只引 Node 内置与 local-service-support：scripts/verify 在不经 Playwright 的 Node 里直接 import 它，所以相对引入要写 .ts 扩展名。
import { APP_ORIGIN, PAGE_ORIGIN, LANES_HANDOFF, SERVICE_PORT, SERVICE_URL } from './local-service-support.ts'

/** 自带对话（#1915）的浏览器测试：服务进程的环境里放一个假的 API key，页面里任何地方出现它都是泄露（e2e/builtin-chat.spec.ts 断言）。 */
export const SENTINEL_API_KEY = 'sk-ant-e2e-sentinel-do-not-leak'

/** 浏览器测试共用的本机服务（开发 / 测试入口，#324）：一个进程，每个用例一条车道。 */
export const laneService = {
  command: 'node --no-warnings --experimental-strip-types packages/service/src/standalone.ts',
  // 没有 token 的 /health 回 401 或 403：Playwright 认 400–403 为已经起来。
  url: `${SERVICE_URL}/health`,
  env: {
    KATANA_SERVICE_PORT: String(SERVICE_PORT),
    // 整个应用（APP_ORIGIN）也连这个服务：无障碍回归（e2e/a11y-regression.spec.ts）要在默认工作区里看到行情。
    KATANA_SERVICE_ORIGINS: `${PAGE_ORIGIN},${APP_ORIGIN}`,
    KATANA_SERVICE_HANDOFF: LANES_HANDOFF,
    // 共用服务不连外网的币安（#325）：币安的用例自己起服务、指向本机的假币安。
    KATANA_BINANCE: 'off',
    KATANA_ASHARE: 'off',
    KATANA_ALPACA: 'off',
    KATANA_MACRO: 'off',
    // 设置 › 网络的「测试」按钮连这个地址，不连外网的 OKX（e2e/network-settings.spec.ts 起本机的「代理」应答）。
    KATANA_NETWORK_PROBE_URL: 'http://okx.test/api/v5/public/time',
  },
}

/** 整个应用的打包产物预览（先打包，源码哈希没变就跳过，#1678）；outDir 是产物目录的绝对路径。 */
export const laneAppCommand = (outDir: string) =>
  `node scripts/e2e-build.mjs app && vp preview --config e2e/vite.app.config.ts --outDir ${outDir}`
