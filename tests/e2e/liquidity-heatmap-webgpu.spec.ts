import { expect, test } from '@playwright/test'

function liveInitScript(): void {
  localStorage.clear()
}

function readColumnCount(text: string | null): number {
  return Number.parseInt(text?.match(/列 (\d+)/)?.[1] ?? '0', 10)
}

test.describe('Liquidity heatmap WebGPU live Binance', () => {
  test('streams a real Binance liquidity symbol before rendering GPU output and telemetry', async ({ page }) => {
    await page.addInitScript(liveInitScript)
    const websocketUrls: string[] = []
    page.on('websocket', (socket) => websocketUrls.push(socket.url()))
    await page.goto('/')

    const hasWebGPU = await page.evaluate(() => 'gpu' in navigator)
    test.skip(!hasWebGPU, 'WebGPU unavailable in this browser; GPU renderer validation is capability-gated.')
    const commandBar = page.locator('[aria-label="命令行"]')
    await expect(commandBar).toBeVisible()
    await commandBar.fill('BTC-USDT')
    await page.keyboard.press('Enter')

    const heatmap = page.locator('section.panel').filter({ has: page.locator('.lhm-wrap') }).first()
    await expect(heatmap).toBeVisible()
    const liveStatus = heatmap.locator('.live-badge')
    await expect.poll(
      async () => ({
        status: (await liveStatus.textContent())?.trim() ?? '',
        hasBinanceSocket: websocketUrls.some((url) => url.includes('fstream.binance.com/ws/btcusdt@depth20@100ms')),
      }),
      {
        timeout: 30_000,
        message: 'Binance live liquidity did not become LIVE; external Binance WebSocket/API access is required and fixture fallback is not allowed.',
      },
    ).toEqual({ status: 'LIVE', hasBinanceSocket: true })
    await expect(heatmap).toContainText('BINANCE USDS-M')
    await expect(heatmap).toContainText('REAL L2')
    await expect(heatmap).not.toContainText('SIM · FIXTURE')
    await expect(heatmap.locator('.lhm-ring-debug')).toContainText(/列 [1-9]\d*\//)

    const initialLiveColumns = readColumnCount(await heatmap.locator('.lhm-ring-debug').textContent())
    await expect.poll(
      async () => readColumnCount(await heatmap.locator('.lhm-ring-debug').textContent()),
      {
        timeout: 10_000,
        message: 'LIVE Binance liquidity did not append a new heatmap column; fixture data is not an acceptable fallback.',
      },
    ).toBeGreaterThan(initialLiveColumns)

    const gpuCanvas = heatmap.locator('canvas[aria-label="流动性热力图 WebGPU 画布"]')
    await expect(gpuCanvas).toHaveClass(/is-ready/, { timeout: 15_000 })
    const box = await gpuCanvas.boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(0)
    expect(box?.height ?? 0).toBeGreaterThan(0)
    const gpuOutput = await gpuCanvas.screenshot({ type: 'png' })
    expect(gpuOutput.length).toBeGreaterThan(100)

    await commandBar.click()
    await page.keyboard.type('DEBUG')
    await page.keyboard.press('Enter')
    const renderer = page.locator('.kd-debug-renderer').filter({ hasText: 'liquidityheatmap' })
    await expect(renderer).toBeVisible()
    await expect.poll(
      async () => renderer.evaluate((el) => {
        const rows = [...el.querySelectorAll('.kd-evidence-row')]
        const read = (label: string) => {
          const row = rows.find((candidate) => candidate.textContent?.includes(label))
          return Number.parseFloat(row?.querySelector('.kd-evidence-value')?.textContent ?? 'NaN')
        }
        return {
          fps: read('FPS'),
          drawTime: read('draw time'),
          objectCount: read('object count'),
        }
      }),
      {
        timeout: 10_000,
        message: 'GPU telemetry did not report numeric FPS/draw-time/object-count values after live data progressed.',
      },
    ).toEqual(expect.objectContaining({
      fps: expect.any(Number),
      drawTime: expect.any(Number),
      objectCount: expect.any(Number),
    }))
  })
})

