// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { checkBoard } from '../workspace/templates/pack-boards'
import { checkDefinition } from './definition'

// 样板包与模板的深校验（#2060）：服务只查外壳，这里把每份分析工具过 checkDefinition、每份看板模板过工作区导入的校验，
// 跟用户装上后前端做的是同一件事。字符串里 `pack.<包>.` 开头的是文案 id，照 .po 换成英文再校验。
const ROOTS = [
  ['ashare-market', join(process.cwd(), 'packages/service/example-packs/ashare-market')],
  ['uzi', join(process.cwd(), 'packages/service/example-packs/uzi')],
  ['hello', join(process.cwd(), 'templates/katana-pack')],
] as const

const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8')
function messages(dir: string): Map<string, string> {
  const map = new Map<string, string>()
  const text = read(dir, 'i18n/en.po')
  for (const match of text.matchAll(/msgid "(.+)"\nmsgstr "(.*)"/g))
    map.set(match[1]!, match[2]!.replaceAll('{{', '{{'))
  return map
}
function localize(value: unknown, table: Map<string, string>, id: string): unknown {
  if (typeof value === 'string')
    return value.replaceAll('{{id}}', id).startsWith('pack.')
      ? (table.get(value.replaceAll('{{id}}', id)) ?? value)
      : value
  if (Array.isArray(value)) return value.map((item) => localize(item, table, id))
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, localize(item, table, id)]))
  return value
}

describe('样板包与模板里的分析工具与看板', () => {
  for (const [name, dir] of ROOTS) {
    const manifest = JSON.parse(read(dir, 'package.json')).katana
    const table = messages(dir)
    const id = manifest.id.replaceAll('{{id}}', name)
    it(`${name}：每份分析工具过 checkDefinition`, () => {
      const tools = manifest.contributes.tools as Array<{ id: string; file: string }>
      expect(tools.length).toBeGreaterThan(0)
      for (const tool of tools) {
        const raw = JSON.parse(read(dir, tool.file).replaceAll('{{id}}', id).replaceAll('{{name}}', name))
        const checked = checkDefinition(
          localize(raw, table.size ? new Map([...table].map(([k, v]) => [k.replaceAll('{{id}}', id), v])) : table, id),
        )
        expect(checked.ok, `${tool.id}: ${JSON.stringify(!checked.ok && checked.problems)}`).toBe(true)
      }
    })
    it(`${name}：每份看板模板过工作区校验，且只引用本包的工具`, () => {
      const boards = manifest.contributes.boards as Array<{ id: string; file: string }>
      const tools = new Set((manifest.contributes.tools as Array<{ id: string }>).map((tool) => tool.id))
      for (const board of boards) {
        const template = JSON.parse(read(dir, board.file).replaceAll('{{id}}', id).replaceAll('{{name}}', name))
        const checked = checkBoard(template)
        expect(
          'workspace' in checked,
          `${board.id}: ${JSON.stringify('problems' in checked && checked.problems)}`,
        ).toBe(true)
        const used = [...JSON.stringify(template).matchAll(new RegExp(`ext:${id}:([A-Za-z0-9-]+)`, 'g'))].map(
          (m) => m[1]!,
        )
        expect(used.length).toBeGreaterThan(0)
        for (const tool of used) expect(tools.has(tool)).toBe(true)
      }
    })
  }
  it('样板包目录里每个 tools/*.json 都登记了', () => {
    for (const [name, dir] of ROOTS.slice(0, 2)) {
      const manifest = JSON.parse(read(dir, 'package.json')).katana
      expect(readdirSync(join(dir, 'tools')).length, name).toBe(manifest.contributes.tools.length)
    }
  })
})
