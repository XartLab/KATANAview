// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { Run, RunStep } from '../../connections/sources/tasks'
import { activateLocale, i18n } from '../../i18n/i18n'
import { RunLog } from './RunLog'
import { pageWait, waitedText } from './task-runs-model'

// 运行记录里每一步谁执行的（#3035，决策记录 0064）：服务执行的标「服务」，全称写按哪一刻同步的来源选择；等页面的写「等页面打开」与已等多久。
// 「功能不在就会失败」：去掉 Executor，第一条红；pageWait 不分跑没跑完，第二条红。

beforeAll(() => activateLocale('zh-CN'))

const step = (patch: Partial<RunStep>): RunStep => ({
  callId: 'c1',
  tool: 'datasets_read',
  args: { args: ['cn.indices'] },
  turn: 0,
  startedAt: Date.UTC(2026, 11, 23, 7, 30),
  ms: 12,
  isError: false,
  executedBy: 'service',
  sources: { kind: 'page', syncedAt: Date.UTC(2026, 11, 23, 7, 0) },
  ...patch,
})
const run = (steps: RunStep[], status: Run['status'] = 'running'): Run => ({
  id: 'r1',
  taskId: 't1',
  taskName: '复盘',
  via: 'manual',
  status,
  stop: null,
  startedAt: 0,
  endedAt: null,
  agent: 'fixture/fixture-1',
  caps: { maxSteps: 5, maxTokens: 1000, maxDurationSec: 60 },
  tokens: 0,
  stepCount: steps.length,
  steps,
  turns: [],
  inboxId: null,
  hasReport: false,
  pushes: [],
})
const html = (value: Run) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <RunLog run={value} />
    </I18nProvider>,
  )

describe('运行记录：每一步谁执行的', () => {
  it('服务执行的标「服务」，读屏全称写按哪一刻页面同步的来源选择；页面执行的标「页面」', () => {
    const out = html(
      run([
        step({}),
        step({ callId: 'c2', tool: 'watchlist', executedBy: 'page', sources: undefined }),
        step({ callId: 'c3', sources: { kind: 'default' } }),
      ]),
    )
    expect(out).toContain('data-by="service"')
    expect(out).toContain('本机服务执行，按 ')
    expect(out).toContain('页面同步的来源选择取数')
    expect(out).toContain('页面执行')
    expect(out).toContain('页面从没同步过来源选择，按服务默认')
  })

  it('等页面的那一步：运行还在跑写「等页面打开 · 已等」与打开后会接着跑；运行结束了写没等到', () => {
    const waiting = step({ executedBy: 'page', ms: null, isError: null, sources: undefined })
    expect(pageWait({ status: 'running' }, waiting)).toBe('waiting')
    expect(pageWait({ status: 'stopped' }, waiting)).toBe('missed')
    expect(pageWait({ status: 'running' }, step({ ms: null, isError: null }))).toBeNull()
    const out = html(run([waiting]))
    expect(out).toContain('等页面打开 · 已等')
    expect(out).toContain('打开 KATANAview 后会接着跑')
    const missed = html(run([{ ...waiting, ms: 0 }], 'stopped'))
    expect(missed).toContain('没等到页面，没执行')
    expect(missed).not.toContain('0 ms')
    expect(waitedText(65_000)).toBe('1 分 5 秒')
    expect(waitedText(3 * 3600_000 + 120_000)).toBe('3 小时 2 分')
  })
})
