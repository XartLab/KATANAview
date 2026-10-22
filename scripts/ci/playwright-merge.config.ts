// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from '@playwright/test'

// 汇总浏览器测试的 blob 报告用（ci.yml 的 browser 任务：playwright merge-reports -c 这个文件）。
// 图表包与面板是两套配置，testDir 不同（packages/chart/e2e 与 e2e），Playwright 不给合并，要显式给一个公共的目录：这里取仓库根。
// 合并后的报告里用例的路径因此带上 e2e/ 或 packages/chart/e2e/ 前缀，看得出是哪一套。
export default defineConfig({ testDir: '../..' })
