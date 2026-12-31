// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检的基本量法：每条规则一个故意弄坏会红的样例和一个修好会绿的样例，都在真浏览器里跑。
import { createRequire } from 'node:module'
import { chromium, type Browser, type Page } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { audit, bareEmpty, deadButtons, measure, measureTabs, watchShift, type Moved } from '../e2e/sweep/measure'
import { installOwner, panelInventory } from '../e2e/sweep/owner'

let browser: Browser
beforeAll(async () => {
  browser = await chromium.launch()
})
afterAll(() => browser.close())

const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js')

async function open<T>(html: string, use: (page: Page) => Promise<T>): Promise<T> {
  const page = await browser.newPage({ viewport: { width: 360, height: 300 } })
  try {
    await page.addInitScript(installOwner)
    await page.addInitScript(watchShift)
    // setContent 不会重跑页面脚本，先去一个空页。
    await page.goto('data:text/html,<html></html>')
    await page.setContent(
      `<style>body{margin:0}#pane{position:relative;width:320px;height:200px;overflow:hidden;font:14px/20px sans-serif}</style><div id="pane">${html}</div>`,
    )
    return await use(page)
  } finally {
    await page.close()
  }
}
const rules = (html: string) => open(html, async (page) => (await page.evaluate(measure)).map((f) => f.rule))

describe('measure：坏样例红，好样例绿', () => {
  it.each([
    [
      'overlap',
      '<p style="position:absolute;top:0;left:0">第一段</p><p style="position:absolute;top:4px;left:10px">第二段</p>',
      '<p>第一段</p><p>第二段</p>',
    ],
    ['off-panel', '<button style="position:absolute;left:330px">确定</button>', '<button>确定</button>'],
    [
      'cut-text',
      '<div style="width:40px;overflow:hidden;white-space:nowrap">很长很长的一段字</div>',
      '<div title="很长很长的一段字" style="width:40px;overflow:hidden;white-space:nowrap">很长很长的一段字</div>',
    ],
    ['stacked-text', '<div style="width:14px">一个字一行地竖着排</div>', '<div>一个字一行地竖着排</div>'],
    ['tiny-text', '<span style="font-size:7px">小字</span>', '<span style="font-size:12px">小字</span>'],
    ['small-target', '<button style="width:10px;height:10px;padding:0;border:0"></button>', '<button>确定</button>'],
    ['bad-value', '<span>NaN</span>', '<span>1.23</span>'],
    ['raw-key', '<span>panel.orders.title</span>', '<span>委托</span>'],
    ['wordy', `<p>${'说明'.repeat(40)}</p>`, '<p>说明</p>'],
    ['stuck-loading', '<div aria-busy="true">加载中</div>', '<div>好了</div>'],
    ['unbuilt', '<div>未实装</div>', '<div>好了</div>'],
  ])('%s', async (rule, broken, fixed) => {
    expect(await rules(broken)).toContain(rule)
    expect(await rules(fixed)).not.toContain(rule)
  })
})

describe('其余几条', () => {
  it('axe：看不清的灰字红，黑字绿；查过的条数大于 0', async () => {
    const run = (color: string) => open(`<p style="color:${color}">价格</p>`, (page) => audit(page, axe))
    const [broken, fixed] = [await run('#ddd'), await run('#111')]
    expect(broken.findings.map((f) => f.rule)).toContain('axe:color-contrast')
    expect(fixed.findings.map((f) => f.rule)).not.toContain('axe:color-contrast')
    expect(fixed.checked).toBeGreaterThan(0)
  })
  it('死按钮：点了没反应红，有反应绿，下单按钮不点', async () => {
    const run = (html: string) => open(html, deadButtons)
    expect((await run('<button>刷新</button>')).findings.map((f) => f.rule)).toEqual(['dead-button'])
    const covered = '<button>刷新</button><div style="position:absolute;inset:0"></div>'
    expect((await run(covered)).findings.map((f) => f.rule)).toEqual(['unclickable'])
    expect((await run('<button onclick="this.dataset.on=1">刷新</button>')).findings).toEqual([])
    expect(await run('<button>买入</button>')).toMatchObject({ checked: 0, skippedUnsafe: 1, findings: [] })
  })
  it('布局跳动：晚到的横幅把内容顶下去红，留好位置绿', async () => {
    const run = (slot: string) =>
      open(
        `<div id="slot" style="${slot}"></div><div style="height:120px;background:#eee">内容</div>`,
        async (page) => {
          await page.evaluate(async () => {
            const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
            await frames()
            document.querySelector('#slot')!.innerHTML = '<div style="height:60px">横幅</div>'
            await frames()
            await frames()
          })
          return page.evaluate(() => (window as unknown as { sweepShifts: Moved[] }).sweepShifts.length)
        },
      )
    expect(await run('')).toBeGreaterThan(0)
    expect(await run('height:60px')).toBe(0)
  })
  it('标签页后面的毛病：点开才露出来的压字红，没有标签页时查了 0 个', async () => {
    const page = (inner: string) => `<button role="tab" aria-selected="true">一</button>
      <button role="tab" aria-selected="false" onclick="this.setAttribute('aria-selected','true');document.querySelector('#body').innerHTML=this.dataset.html" data-html="${inner.replaceAll('"', '&quot;')}">二</button><div id="body">好</div>`
    const run = (html: string) => open(html, measureTabs)
    const broken = await run(
      page(
        '<p style="position:absolute;top:60px;left:0">第一段</p><p style="position:absolute;top:64px;left:10px">第二段</p>',
      ),
    )
    expect(broken.findings.map((f) => f.rule)).toContain('overlap')
    expect(await run(page('<p>第一段</p>'))).toEqual({ checked: 1, findings: [] })
    expect((await run('<p>没有标签页</p>')).checked).toBe(0)
  })
  it('没数据时的话：只画「—」或半句话红，说明原因绿', async () => {
    const run = (html: string) => open(html, async (page) => (await page.evaluate(bareEmpty)).map((f) => f.rule))
    expect(await run('<p>涨停 <b>—</b> 只</p>')).toEqual(['half-empty', 'bare-empty'])
    expect(await run('<p>涨停 <b>—</b></p><p>暂无数据</p>')).toEqual([])
    expect(await run('<p>暂无数据</p>')).toEqual([])
  })
  it('白屏认得出来：空的、只剩零尺寸画布的都算；有字或有画面的不算', async () => {
    const blank = (html: string) => open(html, async (page) => (await page.evaluate(panelInventory)).blank)
    expect(await blank('')).toBe(true)
    expect(await blank('<div><canvas width="0" height="0" style="width:0;height:0"></canvas></div>')).toBe(true)
    expect(await blank('<canvas width="80" height="40"></canvas>')).toBe(false)
    expect(await blank('<p>暂无数据</p>')).toBe(false)
  })
})
