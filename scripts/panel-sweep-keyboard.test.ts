// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检 keyboard-walk 与交易安全护栏的真浏览器验证（#3739）：
// 每个子检查都带「故意弄坏会红」与「修好后转绿」两个夹具，以及「0 控件必报 not-measured、不算通过」的守卫用例。
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { analyzeWalk, runKeyboardWalk } from '../e2e/sweep/keyboard-walk'
import { prepareSweepOutputDir } from './panel-sweep.mjs'
import { isCheckEnabled, isUnsafeTradeControl, parseEnabledChecks } from '../e2e/sweep/sweep-safety'

let browser: Browser

beforeAll(async () => {
  // Windows 上单独的 headless_shell 可能在创建进程时返回 EFTYPE，沿用 TrialBar.test.tsx 的做法。
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
})

async function runOnHtml(html: string, within = '#pane') {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } })
  try {
    await page.setContent(html)
    return await runKeyboardWalk(page, { within })
  } finally {
    await page.close()
  }
}

describe('panel-sweep keyboard-walk（真浏览器坏/好夹具）', () => {
  it('缺少焦点样式：故意弄坏会红，补上可见 focus-visible 轮廓后转绿', async () => {
    const broken = await runOnHtml(`
      <style>
        button { outline: none; border: 1px solid #555; background: #222; color: #fff; padding: 6px 12px; }
        button:focus, button:focus-visible { outline: none; box-shadow: none; border-color: #555; background: #222; color: #fff; }
      </style>
      <div id="pane"><button id="btn-a">筛选</button></div>
    `)
    expect(broken.status).toBe('failed')
    expect(broken.checked).toBe(1)
    expect(broken.findings.some((f) => f.rule === 'keyboard-no-focus-indicator')).toBe(true)

    const fixed = await runOnHtml(`
      <style>
        button { outline: none; border: 1px solid #555; background: #222; color: #fff; padding: 6px 12px; }
        button:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
      </style>
      <div id="pane"><button id="btn-a">筛选</button></div>
    `)
    expect(fixed.status).toBe('ok')
    expect(fixed.checked).toBe(1)
    expect(fixed.failedCount).toBe(0)
    expect(fixed.findings).toEqual([])
  })

  it('外面的框在 :focus-within 时变亮算有指示；外框不变仍然红', async () => {
    const page = (rule: string) => `
      <style>input { outline: none; border: 0; } .box { border: 1px solid #333; padding: 4px; } ${rule}</style>
      <div id="pane"><div class="box"><input aria-label="搜索" /></div></div>`
    const rules = async (rule: string) => (await runOnHtml(page(rule))).findings.map((f) => f.rule)
    expect(await rules('.box:focus-within { border-color: #999; }')).toEqual([])
    expect(await rules('')).toContain('keyboard-no-focus-indicator')
  })

  it('图形控件里面的线条在聚焦时变亮算有指示；线条不变仍然红', async () => {
    const page = (rule: string) => `
      <style>g:focus { outline: none; } .hit { stroke: #333; } ${rule}</style>
      <div id="pane"><svg width="80" height="40"><g tabindex="0" role="button" aria-label="轴"><rect class="hit" width="60" height="30" /></g></svg></div>`
    const rules = async (rule: string) => (await runOnHtml(page(rule))).findings.map((f) => f.rule)
    expect(await rules('g:focus-visible .hit { stroke: #fff; }')).toEqual([])
    expect(await rules('')).toContain('keyboard-no-focus-indicator')
  })

  it('焦点顺序逆着阅读方向：CSS order 倒排会红，按阅读顺序排列后转绿', async () => {
    const baseStyle = `
      <style>
        #pane { display: flex; gap: 16px; }
        button { padding: 6px 12px; }
        button:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
      </style>
    `
    const broken = await runOnHtml(`
      ${baseStyle}
      <div id="pane">
        <button id="first-dom" style="order: 2">右侧按钮</button>
        <button id="second-dom" style="order: 1">左侧按钮</button>
      </div>
    `)
    expect(broken.status).toBe('failed')
    expect(broken.checked).toBe(2)
    expect(broken.findings.some((f) => f.rule === 'keyboard-order')).toBe(true)

    const columns = (order: string) =>
      runOnHtml(`
        ${baseStyle.replace('</style>', '.col{display:flex;flex-direction:column;width:90px}</style>')}
        <div id="pane"><div class="col" style="order:${order}"><button>甲一</button><button>甲二</button></div>
        <div class="col" style="order:1"><button>乙一</button><button>乙二</button></div></div>
      `)
    expect((await columns('0')).findings).toEqual([])
    expect((await columns('2')).findings.some((f) => f.rule === 'keyboard-order')).toBe(true)

    const fixed = await runOnHtml(`
      ${baseStyle}
      <div id="pane">
        <button id="first-dom">左侧按钮</button>
        <button id="second-dom">右侧按钮</button>
      </div>
    `)
    expect(fixed.status).toBe('ok')
    expect(fixed.checked).toBe(2)
    expect(fixed.failedCount).toBe(0)
  })

  it('键盘焦点陷阱：拦住 Tab 会红，放行后转绿', async () => {
    const broken = await runOnHtml(`
      <style>button:focus-visible { outline: 2px solid #38bdf8; }</style>
      <div id="pane">
        <button id="trapped">困住</button>
        <button id="after">下一个</button>
      </div>
      <script>
        document.getElementById('trapped').addEventListener('keydown', (e) => {
          if (e.key === 'Tab') e.preventDefault()
        })
      </script>
    `)
    expect(broken.status).toBe('failed')
    expect(broken.findings.some((f) => f.rule === 'keyboard-trap')).toBe(true)

    const fixed = await runOnHtml(`
      <style>button:focus-visible { outline: 2px solid #38bdf8; }</style>
      <div id="pane">
        <button id="trapped">正常一</button>
        <button id="after">正常二</button>
      </div>
    `)
    expect(fixed.status).toBe('ok')
    expect(fixed.checked).toBe(2)
    expect(fixed.failedCount).toBe(0)
  })

  it('可见控件不可达：Tab 跳过中间按钮会红，恢复顺序遍历后转绿', async () => {
    const broken = await runOnHtml(`
      <style>button:focus-visible { outline: 2px solid #38bdf8; }</style>
      <div id="pane">
        <button id="b1">一</button>
        <button id="b2">二</button>
        <button id="b3">三</button>
      </div>
      <script>
        document.getElementById('b1').addEventListener('keydown', (e) => {
          if (e.key === 'Tab') {
            e.preventDefault()
            document.getElementById('b3').focus()
          }
        })
      </script>
    `)
    expect(broken.status).toBe('failed')
    expect(broken.findings.some((f) => f.rule === 'keyboard-unreachable')).toBe(true)

    const fixed = await runOnHtml(`
      <style>button:focus-visible { outline: 2px solid #38bdf8; }</style>
      <div id="pane">
        <button id="b1">一</button>
        <button id="b2">二</button>
        <button id="b3">三</button>
      </div>
    `)
    expect(fixed.status).toBe('ok')
    expect(fixed.checked).toBe(3)
    expect(fixed.failedCount).toBe(0)
  })

  it('一个都没查到或作用域缺失：报 not-measured，不算通过', async () => {
    const empty = await runOnHtml('<div id="pane"><p>纯静态文案</p></div>')
    expect(empty.status).toBe('not-measured')
    expect(empty.checked).toBe(0)
    expect(empty.findings.some((f) => f.rule === 'keyboard-not-measured')).toBe(true)

    const noScope = await runOnHtml('<div id="other"><button>按钮</button></div>', '#pane')
    expect(noScope.status).toBe('not-measured')
    expect(noScope.checked).toBe(0)
    expect(noScope.findings.some((f) => f.rule === 'keyboard-not-measured')).toBe(true)
  })
})

describe('panel-sweep 交易安全护栏与检查开关', () => {
  it('拦住下单、平仓、撤单、急停控件，放行普通面板控件', () => {
    expect(isUnsafeTradeControl({ text: '买入开多' })).toBe(true)
    expect(isUnsafeTradeControl({ text: '市价平仓' })).toBe(true)
    expect(isUnsafeTradeControl({ text: '全部撤单' })).toBe(true)
    expect(isUnsafeTradeControl({ ariaLabel: '紧急停止' })).toBe(true)
    expect(isUnsafeTradeControl({ text: 'Submit Order' })).toBe(true)
    expect(isUnsafeTradeControl({ text: 'Cancel All' })).toBe(true)
    expect(isUnsafeTradeControl({ className: 'btn kc-ot-submit' })).toBe(true)
    expect(isUnsafeTradeControl({ className: 'kc-estop' })).toBe(true)
    expect(isUnsafeTradeControl({ tradeAction: 'buy' })).toBe(true)
    expect(isUnsafeTradeControl({ estop: 'true' })).toBe(true)

    expect(isUnsafeTradeControl({ text: '筛选' })).toBe(false)
    expect(isUnsafeTradeControl({ text: '1m' })).toBe(false)
    expect(isUnsafeTradeControl({ ariaLabel: '面板设置' })).toBe(false)
    expect(isUnsafeTradeControl({ text: 'Indicators' })).toBe(false)
  })

  it('SWEEP_CHECKS 解析与开关过滤', () => {
    expect(parseEnabledChecks('')).toBeNull()
    expect(parseEnabledChecks('all')).toBeNull()
    const onlyKb = parseEnabledChecks('keyboard-walk, measure')
    expect(isCheckEnabled(onlyKb, 'keyboard-walk')).toBe(true)
    expect(isCheckEnabled(onlyKb, 'measure')).toBe(true)
    expect(isCheckEnabled(onlyKb, 'dead-buttons')).toBe(false)
  })

  it('遍历触及上限时只统计实际测到的控件，剩余未测项报 not-measured', () => {
    const targets = Array.from({ length: 100 }, (_, index) => ({
      index,
      selector: `#btn-${index}`,
      box: { x: (index % 10) * 60, y: Math.floor(index / 10) * 40, w: 50, h: 30 },
      hidden: false,
    }))
    const stops = targets.slice(0, 80).map((t) => ({
      kind: 'element' as const,
      key: `k-${t.index}`,
      index: t.index,
      tag: 'button',
      selector: t.selector,
      indicator: 'outline',
    }))
    const res = analyzeWalk({ targets, stops, ended: 'limit', trap: null })
    expect(res.status).toBe('not-measured')
    expect(res.checked).toBe(80)
    expect(res.notMeasuredCount).toBe(20)
    expect(res.findings.some((f) => f.rule === 'keyboard-not-measured')).toBe(true)
  })

  it('--out 指向已有目录时只清理巡检结果文件，不删无关文件', () => {
    const dir = mkdtempSync(join(tmpdir(), 'panel-sweep-out-'))
    try {
      const keepFile = join(dir, 'keep.txt')
      const oldFindings = join(dir, 'findings.jsonl')
      writeFileSync(keepFile, 'preserve me')
      writeFileSync(oldFindings, '{"rule":"old"}\n')
      prepareSweepOutputDir(dir)
      expect(existsSync(keepFile)).toBe(true)
      expect(existsSync(oldFindings)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
