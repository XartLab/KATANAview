// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 唯一关口的结构检查（决策记录 0018，照 execution/single-entrance.test.ts 的做法）：Agent 对应用的每一次读写都经 gate.ts 的 guard。
// 运行期的保证在 gate.test.ts（句柄上的调用 = 操作表，每个调用 × 每一档都有断言）；这里把「谁能碰什么」钉死，
// 再加一条依赖规则（.dependency-cruiser.cjs 的 agent-entry-only-main）：src/agent/ 只有入口 main.tsx 能引入。

const SRC = fileURLToPath(new URL('../', import.meta.url))

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}
const productFiles = walk(SRC)
  .filter((path) => /\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path))
  .map((path) => ({ file: relative(SRC, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

const agentFiles = productFiles.filter(({ file }) => file.startsWith('agent/') && file !== 'agent/test-agent.ts')
const filesWith = (files: typeof productFiles, pattern: RegExp) =>
  files.filter(({ text }) => pattern.test(text)).map(({ file }) => file)

describe('Agent 的唯一关口', () => {
  it('window.katana 只在 agent/bridge.ts 里赋值', () => {
    expect(filesWith(productFiles, /window\.katana\s*=[^=]/)).toEqual(['agent/bridge.ts'])
  })

  it('控制器的写入口只出现在 agent/ops.ts（run 里），其余 agent/ 文件不碰', () => {
    const writes =
      /controller\.(panelAction|watchlistAction|symbolFavoriteAction|alertAction|ledgerAction|addWidget|setWorkspaceLayout|movePanel)\(|execution\.submitPending\(/
    expect(filesWith(agentFiles, writes)).toEqual(['agent/ops.ts'])
  })

  it('操作表里的 run 只有 gate.ts 调', () => {
    expect(filesWith(agentFiles, /\brun\(ctx, \.\.\.args\)/)).toEqual(['agent/gate.ts'])
  })

  it('agent/ 里没有改权限、接受或拒绝待确认、接受或还原试穿、标为已核对、开关交易锁、台账导入重置的名字（这些只给界面）', () => {
    const forbidden =
      /setAgentGrant|removeAgent|acceptPending|rejectPending|acceptTrial|revertTrial|verifyAgentWork|setLocked|importAll|ledger\.reset|proposals\.(accept|reject)|batch\.(accept|reject)/
    expect(filesWith(agentFiles, forbidden)).toEqual([])
  })

  it('每个调用都经 guard 生成：句柄由操作表一次建出，没有手写的成员', () => {
    const gate = agentFiles.find(({ file }) => file === 'agent/gate.ts')!.text
    expect(gate).toContain('build(OPS, [])')
    expect(gate).toMatch(/guard\(\[\.\.\.path, name\]\.join\('\.'\), node, args\)/)
  })
})
