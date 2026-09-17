// docs/agent-first/l1-verbs.test.ts —— 颗粒度契约的第一道闸（ADR-0002 对齐规则 1 的半边）。
//
// 规则：一个 GUI 手势 ↔ 恰好一个 L1 动词。现在能机器判定的是"GUI → 动词"这一方向：
// panel-container.tsx 每个对外回调（onAddTab 这一族）必须在 L1-verbs.md 里被点名，否则就是
// 一条"只有点击能到"的路径——正是 ADR-0002 要消灭的东西。
// 反方向（动词 → 实现入口）等 W3 控制面落地后再补。
//
// 顺带守住三件事：动词 id 唯一、L0 schema 是合法 JSON 且顶层必填字段齐、schema 的 $defs 全部是领域词。

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { VERB_REGISTRY } from '../../lib/agent-first/verb-registry'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const verbsMd = readFileSync(join(repoRoot, 'docs', 'agent-first', 'L1-verbs.md'), 'utf8')
const schema = JSON.parse(readFileSync(join(repoRoot, 'docs', 'agent-first', 'L0-state.schema.json'), 'utf8')) as {
  required: string[]
  $defs: Record<string, unknown>
}
const panelContainer = readFileSync(join(repoRoot, 'components', 'terminal', 'panel-container.tsx'), 'utf8')

/** PanelContainer 组件对外 props 里的 on* 回调（只取顶层 props 类型块，排除内部子组件的 onFocus 之类）。 */
function panelContainerCallbacks(): string[] {
  const start = panelContainer.indexOf('onSetActiveTab:')
  const end = panelContainer.indexOf(String.fromCharCode(10) + '}', start) // props 类型块以顶格 } 结束
  const block = panelContainer.slice(start, end)
  return [...block.matchAll(/^\s*(on[A-Z][A-Za-z]*)\??:/gm)].map((m) => m[1])
}

function verbIds(): string[] {
  return [...verbsMd.matchAll(/^\| `([a-z]+\.[a-zA-Z]+)` \|/gm)].map((m) => m[1])
}

describe('L1 动词表（docs/agent-first/L1-verbs.md）', () => {
  it('每个已实现动词都在 L1 表中有一行（动词 → 实现入口）', () => {
    const documented = verbIds()
    for (const verb of VERB_REGISTRY) expect(documented).toContain(verb.id)
  })

  it('A/B/C 每一行都有已登记实现，读写总计十六条', () => {
    const workspaceVerbs = verbIds().filter((id) => /^(workspace|panel|group)\./.test(id))
    expect(workspaceVerbs).toHaveLength(16)
    for (const id of workspaceVerbs) expect(VERB_REGISTRY.map((verb) => verb.id)).toContain(id)
  })

  it('每个 PanelContainer 对外回调都被动词表点名（GUI → 动词 方向的平价）', () => {
    const callbacks = panelContainerCallbacks()
    expect(callbacks.length).toBeGreaterThanOrEqual(8)
    const missing = callbacks.filter((cb) => !verbsMd.includes(`\`${cb}\``))
    expect(missing, `这些 GUI 回调在动词表里没有对应动词（只有点击能到的路径）：${missing.join(', ')}`).toEqual([])
  })

  it('动词 id 唯一且数量与计数行一致', () => {
    const ids = verbIds()
    expect(ids.length).toBeGreaterThanOrEqual(25)
    expect(new Set(ids).size).toBe(ids.length)
    const m = verbsMd.match(/= \*\*(\d+) 条\*\*/)
    expect(m, '计数行缺失').not.toBeNull()
    expect(Number(m![1])).toBe(ids.length)
  })

  it('交易红线：order.submit 标 trading，trading.unlock 标人独占', () => {
    const submitRow = verbsMd.split('\n').find((l) => l.startsWith('| `order.submit`'))
    const unlockRow = verbsMd.split('\n').find((l) => l.startsWith('| `trading.unlock`'))
    expect(submitRow).toContain('`trading`')
    expect(unlockRow).toContain('人独占')
  })
})

describe('L0 状态 schema（docs/agent-first/L0-state.schema.json）', () => {
  it('顶层必填字段覆盖四类状态：工作区、行情连接、交易锁、活动工作区', () => {
    for (const k of ['activeWorkspaceId', 'workspaces', 'feedConnection', 'tradingLock']) {
      expect(schema.required).toContain(k)
    }
  })

  it('$defs 全部用 CONTEXT.md 的领域词命名', () => {
    const context = readFileSync(join(repoRoot, 'CONTEXT.md'), 'utf8')
    const terms = [...context.matchAll(/^\*\*(.+?)\*\*:/gm)].map((m) => m[1])
    const allowed = new Set([...terms, '容器', 'lane状态']) // 容器 / lane 是实现层名词，显式豁免
    allowed.add('布局项') // W3-b：RGL 容器布局的 L0 加法字段
    const bad = Object.keys(schema.$defs).filter((d) => !allowed.has(d))
    expect(bad, `这些 $defs 不是领域词：${bad.join(', ')}`).toEqual([])
  })

  it('schema 与动词表、ADR 三者都在', () => {
    expect(existsSync(join(repoRoot, 'docs', 'adr', '0002-agent-first-terminal.md'))).toBe(true)
  })
})
