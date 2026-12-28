// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { decodeAlerts } from '@katanaview/alerts'
import { alertEntry, incomingRows, watchlistEntry, type ExistingEntry } from './backup-entries'
import type { CategoryId } from './backup-format'
import {
  changeSummary,
  planSteps,
  previewCategory,
  previewTotals,
  uniqueName,
  type CategoryPreview,
  type IncomingCategory,
} from './import-plan'

// 预览结果的金样例（#2925）：拿备份包的金样例（fixtures/backup-golden.json）里的条目，对着一台「已经有东西」的本机算预览，
// 每类新增 / 冲突 / 跳过的条数与每一行的状态跟 fixtures/preview-golden.json 一样。改规则就改样例，审的人看得到哪一行变了。
const backup = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'backup-golden.json'), 'utf8')) as {
  input: { id: CategoryId; items: unknown[] }[]
}
const golden = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'preview-golden.json'), 'utf8')) as unknown

beforeAll(() => activateLocale('zh-CN'))

const items = (id: CategoryId) => backup.input.find((item) => item.id === id)!.items

/** 本机现状：有一张同名但品种不同的「核心持仓」（冲突），有一条跟包里一模一样的 BTC 告警（跳过）。 */
function existing(): Partial<Record<CategoryId, ExistingEntry[]>> {
  const alerts = decodeAlerts({ alerts: items('alerts'), log: [] }).alerts
  return {
    watchlists: [
      {
        ...watchlistEntry({
          id: 'w-local',
          name: '核心持仓',
          items: [{ type: 'symbol', ref: '000001.XSHE' }],
          sort: null,
        }),
        ref: 'w-local',
      },
    ],
    alerts: [{ ...alertEntry({ ...alerts[1], id: 'a-local' }), ref: 'a-local' }],
    secrets: [],
  }
}

/** 预览里给人看的部分（不带写入用的 payload）。 */
const shown = (categories: CategoryPreview[]) =>
  categories.map((category) => ({
    id: category.id,
    problem: category.problem,
    counts: category.counts,
    rows: category.rows.map((row) => ({
      id: row.id,
      label: row.label,
      detail: row.detail,
      status: row.state.status,
      ...('existing' in row.state ? { existing: row.state.existing.ref } : {}),
      ...('reason' in row.state ? { reason: row.state.reason } : {}),
    })),
  }))

function preview(damaged: CategoryId | null = null): CategoryPreview[] {
  const local = existing()
  return backup.input.map(({ id, items: list }) => {
    const incoming: IncomingCategory =
      id === damaged
        ? { id, status: 'hashMismatch', count: list.length, expected: 'aa', actual: 'bb' }
        : { id, status: 'ok', items: list, count: list.length }
    return previewCategory(incoming, local[id] ?? [], incomingRows)
  })
}

describe('导入预览', () => {
  it('每类的新增 / 冲突 / 跳过与每一行的状态跟金样例一样', () => {
    expect(shown(preview())).toEqual(golden)
  })

  it('哈希对不上的那一类整类不导：预览指出是它，条数全算跳过，别的类不受影响', () => {
    const categories = preview('alerts')
    const alerts = categories.find((item) => item.id === 'alerts')!
    expect(alerts.problem).toEqual({ kind: 'hashMismatch', expected: 'aa', actual: 'bb' })
    expect(alerts.counts).toEqual({ added: 0, conflicts: 0, skipped: 2 })
    expect(categories.find((item) => item.id === 'watchlists')!.problem).toBeNull()
    expect(planSteps(categories, {}).some((step) => step.row.category === 'alerts')).toBe(false)
  })

  it('本机读不到的类（服务没连上）整类跳过', () => {
    const category = previewCategory(
      {
        id: 'tasks',
        status: 'ok',
        items: [
          {
            name: '盘后复盘',
            prompt: '',
            tools: [],
            trigger: { kind: 'manual' },
            caps: { maxSteps: 1, maxTokens: 1, maxDurationSec: 1 },
          },
        ],
        count: 1,
      },
      null,
      incomingRows,
    )
    expect(category.problem).toEqual({ kind: 'unavailable' })
    expect(category.counts).toEqual({ added: 0, conflicts: 0, skipped: 1 })
  })

  it('合计', () => {
    expect(previewTotals(preview())).toEqual({ added: 1, conflicts: 1, skipped: 1 })
  })
})

describe('写入计划', () => {
  it('没选的冲突按「保留现有」不写；新增的照写', () => {
    const steps = planSteps(preview(), {})
    expect(steps.map((step) => [step.op, step.row.id])).toEqual([['create', 'alerts:0']])
  })

  it('选「换成导入的」写到本机那一条上；选「两个都留」按名字另起一个不撞的', () => {
    const replace = planSteps(preview(), { 'watchlists:0': 'replace' })
    expect(replace[0]).toMatchObject({ op: 'replace', ref: 'w-local' })
    const both = planSteps(preview(), { 'watchlists:0': 'both' })
    expect(both[0]).toMatchObject({ op: 'create', rename: '核心持仓 (2)' })
  })

  it('不能换的那条（台账里不是导入来的账户）选了「换成导入的」也按保留处理', () => {
    const category: CategoryPreview = {
      id: 'ledger',
      problem: null,
      counts: { added: 0, conflicts: 1, skipped: 0 },
      rows: [
        {
          id: 'ledger:0',
          category: 'ledger',
          label: '主账户',
          detail: '',
          key: '主账户',
          payload: null,
          state: {
            status: 'conflict',
            existing: {
              key: '主账户',
              label: '主账户',
              detail: '',
              fingerprint: null,
              ref: 'acc-1',
              replaceBlocked: '手工账户',
            },
          },
        },
      ],
    }
    expect(planSteps([category], { 'ledger:0': 'replace' })).toEqual([])
  })

  it('本机那一条是空的（新装自带的空自选）：冲突默认换成导入的；人选了保留就保留', () => {
    const categories = preview()
    const row = categories[0].rows[0]
    if (row.state.status !== 'conflict') throw new Error('应该是冲突')
    const emptied: CategoryPreview = {
      ...categories[0],
      rows: [{ ...row, state: { ...row.state, existing: { ...row.state.existing, empty: true } } }],
    }
    expect(planSteps([emptied], {})).toMatchObject([{ op: 'replace', ref: 'w-local' }])
    expect(planSteps([emptied], { 'watchlists:0': 'keep' })).toEqual([])
  })

  it('「本次变更」跟着选择变：新增、覆盖、跳过；没勾的类整类算跳过', () => {
    expect(changeSummary(preview(), {})).toEqual({ added: 1, replaced: 0, skipped: 2 })
    expect(changeSummary(preview(), { 'watchlists:0': 'replace' })).toEqual({ added: 1, replaced: 1, skipped: 1 })
    expect(changeSummary(preview(), { 'watchlists:0': 'both' })).toEqual({ added: 2, replaced: 0, skipped: 1 })
    expect(changeSummary(preview(), { 'watchlists:0': 'replace' }, new Set(['alerts']))).toEqual({
      added: 0,
      replaced: 1,
      skipped: 2,
    })
  })

  it('只能有一份的（偏好的一组、保险箱里的名字）选「两个都留」按保留处理', () => {
    const categories = preview()
    const row = categories[0].rows[0]
    if (row.state.status !== 'conflict') throw new Error('应该是冲突')
    const single: CategoryPreview = {
      ...categories[0],
      rows: [{ ...row, state: { ...row.state, existing: { ...row.state.existing, single: true } } }],
    }
    expect(planSteps([single], { 'watchlists:0': 'both' })).toEqual([])
    expect(planSteps([single], { 'watchlists:0': 'replace' })).toMatchObject([{ op: 'replace' }])
  })

  it('自建页面跟着「收藏、模板与脚本」一起导，认不得的键不收', () => {
    const [row] = incomingRows('prefs', [{ group: 'library', values: { userPages: [{ id: 'p1' }], other: 1 } }])
    expect(row).toMatchObject({ kind: 'entry', payload: { group: 'library', values: { userPages: [{ id: 'p1' }] } } })
    expect(row?.kind === 'entry' && row.payload).not.toHaveProperty('values.other')
  })

  it('另起的名字不撞本机的，也不撞同一批里另起的', () => {
    expect(uniqueName('核心', new Set(['核心', '核心 (2)']), 'paren')).toBe('核心 (3)')
    expect(uniqueName('my-quotes', new Set(['my-quotes']), 'dash')).toBe('my-quotes-2')
  })
})
