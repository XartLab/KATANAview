// SPDX-License-Identifier: AGPL-3.0-only
// PR 改没改界面（#1337，CI 减量）：浏览器测试 4 片加汇总是 CI 里最贵的一段，没改界面的 PR 不跑它。
// 照 bors 的做法：合并前的结果才是门禁（合并机器人在合并结果上跑 pnpm test / typecheck / build），PR 上只给快反馈。
// 用法：git diff --name-only <分叉点> HEAD | node scripts/ci/changed-scopes.mjs，输出一行 `ui=true|false`。
// 读不到改动列表（空输入）按改了界面算：宁可多跑，不漏跑。
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// 会影响浏览器里看到的东西、或影响浏览器测试本身的路径。
const UI = [
  /^src\//,
  /^packages\//,
  /^e2e\//,
  /^public\//,
  /^design\/tokens\.json$/,
  /^pnpm-lock\.yaml$/,
  /^package\.json$/,
  /^vite\.config\.ts$/,
  /^playwright\.config\./,
  /^index\.html$/,
  /^scripts\/ci\//,
  /^\.github\/workflows\/ci\.yml$/,
]

export function touchesUi(files) {
  if (files.length === 0) return true
  return files.some((file) => UI.some((pattern) => pattern.test(file)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = readFileSync(0, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  console.log(`ui=${touchesUi(files)}`)
}
