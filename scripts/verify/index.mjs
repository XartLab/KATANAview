// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify <子命令>：验证 KATANAview 工作台的几个原语（#2200）。用法见 .claude/skills/verify-katanaview/SKILL.md 与 docs/contributing/testing.md「pnpm verify」。
import { doctor } from './doctor.mjs'
import { launch } from './launch.mjs'

const COMMANDS = {
  doctor: [doctor, '环境对不对（只读；--fix 建 Playwright 浏览器软链）'],
  launch: [launch, '起环境（默认 dev:all；--lane 起测试车道：时间固定、数据固定）'],
}

const [name, ...rest] = process.argv.slice(2)
const entry = COMMANDS[name]
if (!entry) {
  console.error('用法：pnpm verify <子命令> [参数]\n')
  for (const [key, [, text]] of Object.entries(COMMANDS)) console.error(`  ${key.padEnd(9)}${text}`)
  process.exit(name === undefined || name === 'help' || name === '--help' ? 0 : 2)
}
process.exitCode = await entry[0](rest)
