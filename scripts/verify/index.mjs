// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify <子命令>：验证 KATANAview 工作台的几个原语（#2200）。用法见 .claude/skills/verify-katanaview/SKILL.md 与 docs/contributing/testing.md「pnpm verify」。
import { cleanup } from './cleanup.mjs'
import { doctor } from './doctor.mjs'
import { drive } from './drive.mjs'
import { evidence } from './evidence.mjs'
import { launch } from './launch.mjs'
import { look } from './look.mjs'
import { map } from './map.mjs'
import { report } from './report.mjs'
import { walk } from './walk.mjs'

const COMMANDS = {
  doctor: { run: doctor, text: '环境对不对（只读；--fix 建 Playwright 浏览器软链）' },
  launch: { run: launch, text: '起环境（默认 dev:all；--lane 起测试车道：时间固定、数据固定）' },
  drive: { run: drive, text: '跑一条旅程并出证据包：drive <旅程> [--headed]' },
  evidence: { run: evidence, text: '看证据包、拼 PR 评论：evidence <包|旅程> [--pr N] [--dry-run（默认）| --push]' },
  cleanup: { run: cleanup, text: '收尾：关自己起的进程、清自己的状态（--keep 只关进程，--all 连共用的开发状态）' },
  walk: {
    run: walk,
    text: '用户走查（受限驱动，只看屏幕）：walk <任务卡> start|shot|click|type|press|scroll|wait|note|done|sus',
  },
  look: { run: look, text: '量样子：look <看板> [--at 时刻]，出 look.json 与截图（<60 秒）' },
  report: { run: report, text: '把证据包汇成一份 Markdown 与一页 HTML：report [包…]' },
  map: { run: map, text: '功能地图与对齐表：哪些功能有旅程、哪些「有」的行没验证过' },
}

const [name, ...rest] = process.argv.slice(2)
const entry = COMMANDS[name]
if (!entry) {
  console.error('用法：pnpm verify <子命令> [参数]\n')
  for (const [key, { text }] of Object.entries(COMMANDS)) console.error(`  ${key.padEnd(9)}${text}`)
  process.exit(name === undefined || name === 'help' || name === '--help' ? 0 : 2)
}
process.exitCode = await entry.run(rest)
