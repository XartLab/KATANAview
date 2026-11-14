// SPDX-License-Identifier: AGPL-3.0-only
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 本机服务浏览器测试（e2e/local-service.spec.ts）与 playwright.config.ts 共用：测试页的来源，和开发服务器插件、服务进程、
// 测试三方约定的交接文件路径（按端口分开，几个工作副本同时跑也不串）。
const PORT = Number(process.env.E2E_PORT ?? 5330)
export const PAGE_ORIGIN = `http://127.0.0.1:${PORT}`
export const HANDOFF_FILE = join(tmpdir(), `katana-e2e-handoff-${PORT}`, 'run', 'service.json')

// 浏览器测试共用的那个本机服务（开发 / 测试入口，playwright.config.ts 的第二个 webServer，#324）：一个进程跑完整个 e2e，
// 每个用例一条车道（自己的 token、手动拨的时钟），所以并行互不干扰。端口默认是页面端口加一；管理 token 由配置随机生成，经环境变量交给服务与测试进程。
export const SERVICE_PORT = Number(process.env.E2E_SERVICE_PORT ?? PORT + 1)
export const SERVICE_URL = `http://127.0.0.1:${SERVICE_PORT}`
/** 这个服务自己的交接文件（本机服务的另一组用例用上面的 HANDOFF_FILE，不能共用）。 */
export const LANES_HANDOFF = join(tmpdir(), `katana-e2e-lanes-${PORT}`, 'service.json')

// 整个应用（不是面板测试台）的开发服务器：测「菜单 › 帮助 › 训练场」这类要走完整界面的用例（e2e/training.spec.ts）。
// 端口默认是页面端口加二（加一是上面的服务）。它不连本机服务，也不用交接文件里的服务。
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? PORT + 2)
export const APP_ORIGIN = `http://127.0.0.1:${APP_PORT}`
