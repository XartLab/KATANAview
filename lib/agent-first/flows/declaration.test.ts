import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { issueFrontmatterSchema, issueWhenSchema } from './declaration'

it('开盘例程 frontmatter 通过声明契约；手动执行不携带 when', () => {
  const markdown = readFileSync(new URL('./opening-routine.flow.md', import.meta.url), 'utf8')
  const text = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]
  const declaration = issueFrontmatterSchema.parse(JSON.parse(text!))
  expect(declaration.title).toBe('开盘例程')
  expect(declaration.when).toBeUndefined()
  expect(issueFrontmatterSchema.safeParse({ title: '流程', status: 'running' }).success).toBe(false)
})

it('OpenAlice when 保留三种互斥 schedule 与时区约束', () => {
  expect(issueWhenSchema.parse({ kind: 'at', at: '2026-09-18T01:30:00Z' })).toEqual({ kind: 'at', at: '2026-09-18T01:30:00Z' })
  expect(issueWhenSchema.parse({ kind: 'every', every: '5m' })).toEqual({ kind: 'every', every: '5m' })
  expect(issueWhenSchema.parse({ kind: 'cron', cron: '30 9 * * 1-5', timezone: 'Asia/Shanghai' })).toMatchObject({ timezone: 'Asia/Shanghai' })
  expect(issueWhenSchema.safeParse({ kind: 'cron', cron: '30 9 * * 1-5', timezone: 'not/a-zone' }).success).toBe(false)
  expect(issueWhenSchema.safeParse({ kind: 'at', every: '5m' }).success).toBe(false)
})
