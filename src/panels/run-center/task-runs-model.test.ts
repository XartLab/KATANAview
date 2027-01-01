// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Run } from '../../connections/sources/tasks'
import {
  EMPTY_DRAFT,
  draftInput,
  stockReportTemplate,
  lastReportRun,
  liveRun,
  previewShape,
  pushSummary,
  stopText,
  triggerName,
} from './task-runs-model'

void activateLocale('zh-CN')

const FILLED = {
  ...EMPTY_DRAFT,
  name: '复盘',
  prompt: '写复盘',
  cron: '30 15 * * 1-5',
  maxSteps: '10',
  maxTokens: '5000',
  maxDurationSec: '60',
}

describe('任务表单', () => {
  // 「功能不在就会失败」：给上限三项补默认值，下面「空着不让存」立刻红。
  it('上限三项必填：空着或不是整数都不让存，不替用户猜', () => {
    for (const field of ['maxSteps', 'maxTokens', 'maxDurationSec'] as const) {
      expect(draftInput({ ...FILLED, [field]: '' }, [])).toEqual({ ok: false, field })
      expect(draftInput({ ...FILLED, [field]: '1.5' }, [])).toEqual({ ok: false, field })
    }
  })

  it('填全了：上限原样进任务，默认只读（没有写工具）', () => {
    const checked = draftInput(FILLED, [])
    expect(checked).toMatchObject({
      ok: true,
      input: { caps: { maxSteps: 10, maxTokens: 5000, maxDurationSec: 60 }, writes: false },
    })
  })
})

describe('说法', () => {
  it('触发方式与停下的原因', () => {
    expect(triggerName({ kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai' })).toContain('30 15 * * 1-5')
    const run = { caps: { maxSteps: 2, maxTokens: 9, maxDurationSec: 3 }, stop: { code: 'maxSteps' } } as Run
    expect(stopText(run)).toContain('超过步数上限（2 步）')
    expect(stopText({ ...run, stop: null })).toBeNull()
  })
})

describe('完成后推送（#2774）', () => {
  it('自动推至少选一个渠道；关掉时选过的渠道照样存下', () => {
    expect(draftInput({ ...FILLED, pushMode: 'auto', pushChannels: [] }, [])).toEqual({ ok: false, field: 'push' })
    expect(draftInput({ ...FILLED, pushMode: 'auto', pushChannels: ['d1'] }, [])).toMatchObject({
      ok: true,
      input: { push: { mode: 'auto', channels: ['d1'] } },
    })
    expect(draftInput({ ...FILLED, pushMode: 'off', pushChannels: ['d1'] }, [])).toMatchObject({
      ok: true,
      input: { push: { mode: 'off', channels: ['d1'] } },
    })
  })

  it('推送摘要：发出、失败、没发分开数；没推过是 null', () => {
    const at = 0
    expect(pushSummary([])).toBeNull()
    expect(
      pushSummary([
        { at, via: 'auto', destination: 'a', name: 'A', status: 'sent' },
        { at, via: 'auto', destination: 'b', name: 'B', status: 'failed', reason: 'HTTP 503' },
        { at, via: 'auto', destination: 'c', name: 'C', status: 'silenced' },
      ]),
    ).toBe('推送：发出 1 · 失败 1 · 没发 1')
  })

  it('预览：飞书拆成卡片，Discord 是纯文本，通用 JSON 原样', () => {
    const card = {
      msg_type: 'interactive',
      card: {
        header: { title: { tag: 'plain_text', content: '复盘｜A 股交易日 2026-12-04' } },
        elements: [
          { tag: 'div', text: { tag: 'lark_md', content: '正文' } },
          { tag: 'hr' },
          { tag: 'note', elements: [{ tag: 'plain_text', content: '来源：x' }] },
        ],
      },
    }
    expect(previewShape({ id: 'a', name: 'A', preset: 'feishu', body: card, truncated: null })).toEqual({
      kind: 'card',
      title: '复盘｜A 股交易日 2026-12-04',
      body: '正文',
      notes: ['来源：x'],
    })
    expect(previewShape({ id: 'b', name: 'B', preset: 'discord', body: { content: 'hi' }, truncated: null })).toEqual({
      kind: 'text',
      text: 'hi',
    })
    expect(previewShape({ id: 'c', name: 'C', preset: 'json', body: { version: 1 }, truncated: null }).kind).toBe(
      'json',
    )
  })

  it('预览与测试发送拿这个任务最近一份有报告的运行', () => {
    const runs = [
      { id: 'r3', taskId: 't1', hasReport: false },
      { id: 'r2', taskId: 't1', hasReport: true },
      { id: 'r1', taskId: 't1', hasReport: true },
    ] as Run[]
    expect(lastReportRun(runs, 't1')?.id).toBe('r2')
    expect(lastReportRun(runs, 't2')).toBeNull()
  })
})

describe('打开的运行详情跟着列表刷新（#2776 评审）', () => {
  it('运行中打开、跑完后列表有了报告与推送结果：详情跟着变，每一步留着单条读取的那一份', () => {
    const step = { callId: 'c1', tool: 'probe', args: {}, turn: 0, startedAt: 0, ms: 5, isError: false }
    const detail = {
      id: 'r1',
      status: 'running',
      hasReport: false,
      pushes: [],
      steps: [step],
      turns: [{ tokens: 9 }],
    } as unknown as Run
    const pushed = { at: 1, via: 'auto', destination: 'd1', name: '飞书群', status: 'sent' } as const
    const listed = {
      id: 'r1',
      status: 'done',
      hasReport: true,
      pushes: [pushed],
      steps: [],
      turns: [],
    } as unknown as Run
    const live = liveRun([listed], detail)
    expect(live).toMatchObject({ status: 'done', hasReport: true, pushes: [pushed] })
    expect(live.steps).toEqual([step])
    expect(live.turns).toEqual([{ tokens: 9 }])
  })
  it('列表里已经没有这次：用单条读取的那一份', () => {
    const detail = { id: 'r9', status: 'done', hasReport: true, pushes: [], steps: [], turns: [] } as unknown as Run
    expect(liveRun([], detail)).toBe(detail)
  })
})

it('个股报告按交易日读取用户选定的品种和周期，不替用户填写时间与上限', () => {
  expect(stockReportTemplate('600519', '20', '')).toBeNull()
  expect(stockReportTemplate('600519.XSHG', '0', '')).toBeNull()
  const draft = stockReportTemplate(' 600519.xshg ', '23', '引用来源')
  expect(draft).toMatchObject({ tradingDays: true, writes: false, trigger: 'cron' })
  for (const value of ['cn.dailyBars', '600519.XSHG', '23', '引用来源']) expect(draft?.prompt).toContain(value)
  expect(draft).not.toHaveProperty('cron')
  expect(draft).not.toHaveProperty('maxSteps')
})
