// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检 a11y-tree（控件可访问名称与角色一致性）的真浏览器验证（#3739）：
// 每条子规则都带「故意弄坏会红」与「修好后转绿」夹具，以及「0 控件/空作用域必报 not-measured、不算通过」守卫用例。
import { chromium, type Browser } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { runA11yTree } from '../e2e/sweep/a11y-tree'

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
})

async function runOnHtml(html: string, within = '#pane') {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } })
  try {
    await page.setContent(html)
    return await runA11yTree(page, { within })
  } finally {
    await page.close()
  }
}

describe('panel-sweep a11y-tree（真浏览器坏/好夹具）', () => {
  it('图标按钮缺可访问名称：故意弄坏会红，补上 aria-label 后转绿', async () => {
    const broken = await runOnHtml(`
      <div id="pane">
        <button id="icon-btn"><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" /></svg></button>
      </div>
    `)
    expect(broken.accessibleName.status).toBe('failed')
    expect(broken.accessibleName.checked).toBe(1)
    expect(broken.accessibleName.findings.some((f) => f.rule === 'a11y-accessible-name')).toBe(true)

    const fixed = await runOnHtml(`
      <div id="pane">
        <button id="icon-btn" aria-label="刷新数据"><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" /></svg></button>
      </div>
    `)
    expect(fixed.accessibleName.status).toBe('ok')
    expect(fixed.accessibleName.checked).toBe(1)
    expect(fixed.accessibleName.failedCount).toBe(0)
  })

  it('可点击 div 缺少控件角色：故意弄坏会红，改用原生 button 后转绿', async () => {
    const broken = await runOnHtml(`
      <div id="pane">
        <div id="fake-btn" style="cursor: pointer">切换视图</div>
      </div>
      <script>
        document.getElementById('fake-btn').addEventListener('click', () => {})
      </script>
    `)
    expect(broken.roleMatch.status).toBe('failed')
    expect(broken.roleMatch.findings.some((f) => f.rule === 'a11y-role-generic')).toBe(true)

    const fixed = await runOnHtml(`
      <div id="pane">
        <button id="real-btn" style="cursor: pointer">切换视图</button>
      </div>
    `)
    expect(fixed.accessibleName.status).toBe('ok')
    expect(fixed.roleMatch.status).toBe('ok')
    expect(fixed.roleMatch.failedCount).toBe(0)
  })

  it('声明了 role="button" 但无法键盘聚焦：故意弄坏会红，补上 tabindex="0" 后转绿', async () => {
    const broken = await runOnHtml(`
      <div id="pane">
        <div id="unfocusable-role" role="button">展开详情</div>
      </div>
    `)
    expect(broken.roleMatch.status).toBe('failed')
    expect(broken.roleMatch.findings.some((f) => f.rule === 'a11y-role-focusable')).toBe(true)

    const fixed = await runOnHtml(`
      <div id="pane">
        <div id="focusable-role" role="button" tabindex="0">展开详情</div>
      </div>
    `)
    expect(fixed.accessibleName.status).toBe('ok')
    expect(fixed.roleMatch.status).toBe('ok')
    expect(fixed.roleMatch.failedCount).toBe(0)
  })

  it('ARIA 状态挂在不支持的角色上：故意弄坏会红，改挂到 button 后转绿', async () => {
    const broken = await runOnHtml(`
      <div id="pane">
        <div id="bad-state" aria-expanded="true">折叠区</div>
      </div>
    `)
    expect(broken.roleMatch.status).toBe('failed')
    expect(broken.roleMatch.findings.some((f) => f.rule === 'a11y-role-state')).toBe(true)

    const fixed = await runOnHtml(`
      <div id="pane">
        <button id="good-state" aria-expanded="true">折叠区</button>
      </div>
    `)
    expect(fixed.accessibleName.status).toBe('ok')
    expect(fixed.roleMatch.status).toBe('ok')
    expect(fixed.roleMatch.failedCount).toBe(0)
  })

  it('一个都没查到或作用域缺失：报 not-measured，不算通过', async () => {
    const empty = await runOnHtml('<div id="pane"><p>纯静态文案</p></div>')
    expect(empty.accessibleName.status).toBe('not-measured')
    expect(empty.accessibleName.checked).toBe(0)
    expect(empty.roleMatch.status).toBe('not-measured')
    expect(empty.roleMatch.checked).toBe(0)
    expect(empty.findings.some((f) => f.rule === 'a11y-not-measured')).toBe(true)

    const noScope = await runOnHtml('<div id="other"><button>按钮</button></div>', '#pane')
    expect(noScope.accessibleName.status).toBe('not-measured')
    expect(noScope.roleMatch.status).toBe('not-measured')
    expect(noScope.findings.some((f) => f.rule === 'a11y-not-measured')).toBe(true)
  })
})
