// SPDX-License-Identifier: AGPL-3.0-only
import { chromium } from '@playwright/test'
import { expect, it } from 'vite-plus/test'

it('连接概览和六维详情换行后，末行单卡也用满容器', async () => {
  const browser = await chromium.launch(
    process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {},
  )
  try {
    const page = await browser.newPage()
    await page.setContent(`<style>* { box-sizing: border-box }</style>
      <main class="kc-monitor-overview" style="width:562px">
        <div class="k-sysmon-linklist" style="display:flex;flex-wrap:wrap;gap:6px">
          ${'<div class="k-sysmon-link"><div style="width:220px">模拟行情</div></div>'.repeat(3)}
        </div>
        <div class="kc-mon-strip">${'<div class="kc-mon-block">模拟行情</div>'.repeat(3)}</div>
      </main>`)
    await page.addStyleTag({ path: 'src/panels/run-center/monitor.css' })
    await page.addStyleTag({ path: 'src/styles/run-center.css' })
    for (const row of await page.locator('main > div').all()) {
      const first = await row.locator(':scope > div').first().boundingBox()
      const last = await row.locator(':scope > div').last().boundingBox()
      expect(last!.y).toBeGreaterThan(first!.y)
      expect(last!.width).toBe((await row.boundingBox())!.width)
    }
  } finally {
    await browser.close()
  }
})
