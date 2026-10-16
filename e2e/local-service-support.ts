import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 本机服务浏览器测试（e2e/local-service.spec.ts）与 playwright.config.ts 共用：测试页的来源，和开发服务器插件、服务进程、
// 测试三方约定的交接文件路径（按端口分开，几个工作副本同时跑也不串）。
const PORT = Number(process.env.E2E_PORT ?? 5330)
export const PAGE_ORIGIN = `http://127.0.0.1:${PORT}`
export const HANDOFF_FILE = join(tmpdir(), `katana-e2e-handoff-${PORT}`, 'run', 'service.json')
