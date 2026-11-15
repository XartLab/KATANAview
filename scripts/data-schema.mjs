// SPDX-License-Identifier: AGPL-3.0-only
// 把数据接口标准 v1 的 JSON Schema 写到 packages/market/schema/data-standard-v1.json（决策记录 0044）。
// 用法：pnpm schema:data（写文件，写完跑 pnpm exec vp check --fix 排版）、pnpm schema:data --check（只比内容，不比排版，不一致就退出码 1；wire/standard 的单测也做同样的比对）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = join(root, 'packages/market/schema/data-standard-v1.json')
const { dataStandardJsonSchema } = await import(
  pathToFileURL(join(root, 'packages/market/src/wire/standard/json-schema.ts')).href
)
const text = `${JSON.stringify(dataStandardJsonSchema(), null, 2)}\n`

if (process.argv.includes('--check')) {
  let current = ''
  try {
    current = readFileSync(target, 'utf8')
  } catch {
    // 文件不存在，下面报不一致
  }
  if (current === '' || JSON.stringify(JSON.parse(current)) !== JSON.stringify(JSON.parse(text))) {
    console.error('packages/market/schema/data-standard-v1.json 与 schema 定义不一致，运行 pnpm schema:data 重新生成')
    process.exit(1)
  }
} else {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, text)
  console.log(`写入 ${target}`)
}
