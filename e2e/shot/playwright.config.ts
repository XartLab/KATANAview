// SPDX-License-Identifier: AGPL-3.0-only
// 单命令可复现截图（pnpm shot）专用的 Playwright 配置：借面板测试台服务器，零重试，单 worker 串行落盘。
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type PlaywrightTestConfig } from '@playwright/test'
import base from '../../playwright.config'

export const SHOT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

export function pinWebServerCwd(webServer: PlaywrightTestConfig['webServer']): PlaywrightTestConfig['webServer'] {
  if (!webServer) return webServer
  if (Array.isArray(webServer)) {
    return webServer.map((server) => ({ ...server, cwd: server.cwd ?? SHOT_REPO_ROOT }))
  }
  return { ...webServer, cwd: webServer.cwd ?? SHOT_REPO_ROOT }
}

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'capture.ts',
  projects: [{ name: 'shot' }],
  reporter: [['list']],
  retries: 0,
  workers: 1,
  outputDir: '../../test-results/shot-work',
  webServer: pinWebServerCwd(base.webServer),
})
