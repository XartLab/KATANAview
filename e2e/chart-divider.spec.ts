// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, test } from './journeys/app'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1746, height: 866 } })

for (const axis of ['row', 'column']) {
  const horizontal = axis === 'row'
  const direction = horizontal ? '左右' : '上下'
  test('双图' + direction + '拖动分隔线：停顿和折返不反复分配画布或重测工具栏', async ({ page, lane: _lane }) => {
    const archive = JSON.parse(readFileSync(new URL('./fixtures/trading-desk-archive.json', import.meta.url), 'utf8'))
    const layout = archive.workspaces[0].layout
    const [first, second] = layout.panes

    second.widgets = [{ ...first.widgets[0], id: second.widgets[0].id }]
    layout.panes = [first, second]
    layout.tree = {
      kind: 'split',
      axis,
      ratio: 0.5,
      defaultRatio: 0.5,
      children: layout.panes.map(({ id }: { id: string }) => ({ kind: 'pane', instanceId: id })),
    }
    await page.addInitScript(
      (data) => localStorage.setItem('katana.console.workspace.v1', data),
      JSON.stringify(archive),
    )
    await openApp(page, '/', { firstScreen: true })
    await page.getByRole('button', { name: '连接模拟行情' }).first().click({ timeout: 5000 })
    const charts = page.locator('.kv-chart')
    await expect(charts).toHaveCount(2)
    const splitter = page.getByRole('separator', { name: '调整' + direction + '分割线' })
    const box = (await splitter.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const move = (delta: number) =>
      page.mouse.move(x + (horizontal ? delta : 0), y + (horizontal ? 0 : delta), { steps: 12 })
    const size = () =>
      charts.evaluateAll((nodes, row) => nodes.map((n) => (row ? n.clientWidth : n.clientHeight)), horizontal)
    await splitter.hover()
    const before = await size()
    await page.mouse.down()
    const probe = await page.evaluateHandle(async () => {
      const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
      await frame()
      await frame()
      const canvases = [...document.querySelectorAll<HTMLCanvasElement>('.kv-chart > canvas')]
      let writes = 0
      let tight = 0
      const observer = new MutationObserver((records) => {
        for (const r of records) {
          if (r.attributeName === 'data-tight') tight++
          else writes++
        }
      })
      for (const c of canvases) observer.observe(c, { attributes: true, attributeFilter: ['width', 'height'] })
      const bars = [...document.querySelectorAll('.kc-toolbar')]
      for (const bar of bars) observer.observe(bar, { attributes: true, attributeFilter: ['data-tight'] })
      const times: number[] = []
      let running = true
      function tick(t: number) {
        times.push(t)
        if (running) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      return async () => {
        await frame()
        await frame()
        running = false
        observer.disconnect()
        const intervals = times
          .slice(1)
          .map((v, i) => v - times[i])
          .sort((a, b) => a - b)
        return {
          writes,
          tight,
          bars: bars.length,
          layers: canvases.filter((c) => c.isConnected).length,
          p95: intervals[Math.floor(intervals.length * 0.95)],
        }
      }
    })
    await move(-96)
    const changed = await size()
    await page.evaluate(async () => {
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame)
    })
    await move(0)
    const result = await probe.evaluate((stop) => stop())
    await page.mouse.up()
    console.log(direction, result)
    expect(changed[0]).toBeLessThan(before[0])
    expect(changed[1]).toBeGreaterThan(before[1])
    expect(result.layers).toBe(4)
    expect(result.bars).toBeGreaterThanOrEqual(2)
    // 第二张图扩容一次，每层写一次。往返时每个工具栏最多跨过紧凑布局边界两次。
    expect(result.writes).toBeLessThanOrEqual(2)
    expect(result.tight).toBeLessThanOrEqual(result.bars * 2)
    await expect.poll(size).toEqual(before)
    await expect
      .poll(() =>
        charts.evaluateAll((nodes) =>
          nodes.every((n) =>
            [...n.querySelectorAll('canvas')].every(
              (c) =>
                Math.abs(c.width - n.getBoundingClientRect().width * devicePixelRatio) <= 1 &&
                Math.abs(c.height - n.getBoundingClientRect().height * devicePixelRatio) <= 1,
            ),
          ),
        ),
      )
      .toBe(true)
  })
}
