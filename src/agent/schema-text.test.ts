// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { activateLocale } from '../i18n/i18n'
import { createConsoleController } from '../workspace/store'
import {
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type StoragePort,
} from '../workspace/model'
import { connectTestAgent } from './test-agent'

// Agent 拿到的 schema（设置字段、列、工具条）里，名字与选项都是中文源文字符串，不随界面语言变：
// 界面切到英文时，Agent 仍读到同一份中文（它按源文理解面板）。描述符直接给了 Agent 会是对象，这里断言的就是字符串。
// 「功能不在就会失败」：把 agent/ops.ts 的 schema 改回 labelText / 原样给描述符，下面的断言红。

afterEach(async () => {
  await activateLocale('zh-CN')
})

async function setup() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const storage: StoragePort = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  }
  const controller = createConsoleController(storage, ledger)
  return connectTestAgent(controller, { name: 'schema' })
}

describe('Agent 的 schema 给源文字符串', () => {
  it('切到英文后，journal 的字段、列、工具条的名字仍是中文字符串', async () => {
    const agent = await setup()
    await activateLocale('en')
    const schema = agent.schema('journal') as {
      fields: { label: unknown; options?: [string, unknown][] }[]
      columns: { label: unknown }[]
      tools: { label: unknown }[]
    }
    for (const entry of [...schema.fields, ...schema.columns, ...schema.tools]) {
      expect(typeof entry.label).toBe('string')
    }
    for (const field of schema.fields) {
      for (const [, name] of field.options ?? []) expect(typeof name).toBe('string')
    }
    expect(schema.columns.map((column) => column.label)).toContain('账户')
    expect(schema.fields.map((field) => field.label)).toContain('页')
    expect(schema.fields.flatMap((field) => field.options ?? []).map(([, name]) => name)).toContain('两种都算')
  })
})
