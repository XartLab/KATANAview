import { defineConfig } from '@playwright/test'

// 浏览器测试（照 lightweight-charts 的 e2e 分层）：
// - sizing：画布底图等于设备像素，五档缩放都跑（非整数缩放发糊是踩过的坑）；
// - visual：截图对比，1 / 1.75 / 2 倍；基线在 Playwright 官方镜像里生成与比对（跟 CI 一样，字体光栅化随系统库变）；
// - interaction / api：交互与接口行为，只在 1.75 倍（用户屏幕）跑；axis-width 断言字体晚到后价格轴宽度会重算，也只在 1.75 倍；bid-ask 按画布像素断言买一卖一的线与标签，last-price-name 断言现价那一行只写名字的标签，cursors 断言三种光标的指针与画布
//   和十字线吸附，也只在 1.75 倍；
// - buttons：导航按钮与窗格按钮（显示方式、缩放 / 滚动 / 重置、副图上移下移折叠最大化），按真实点击和画布像素断言，只在 1.75 倍跑；
// - heatmap：热力图 GPU 层读像素核对颜色，也只在 1.75 倍跑。
const DPRS = [1, 1.25, 1.5, 1.75, 2]
// 端口默认 5320，几个工作副本同时跑时各设一个 CHART_E2E_PORT；不复用已有的服务器（理由同面板的配置）。
const port = Number(process.env.CHART_E2E_PORT ?? 5320)
const VISUAL_DPRS = new Set([1, 1.75, 2])

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // CI 上另加 GitHub 报告器：失败直接变成注释，不用下载日志也能看到哪张图差了多少。
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}-{platform}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.001, animations: 'disabled' } },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 800, height: 480 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'vp dev --config e2e/vite.config.ts',
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    stdout: 'pipe',
  },
  projects: DPRS.map((dpr) => ({
    name: `dpr-${dpr}`,
    use: { deviceScaleFactor: dpr },
    testMatch: [
      /sizing\.spec\.ts/,
      ...(VISUAL_DPRS.has(dpr) ? [/visual\.spec\.ts/] : []),
      ...(dpr === 1.75
        ? [
            /interaction\.spec\.ts/,
            /api\.spec\.ts/,
            /axis-width\.spec\.ts/,
            /bid-ask\.spec\.ts/,
            /last-price-name\.spec\.ts/,
            /buttons\.spec\.ts/,
            /cursors\.spec\.ts/,
            /heatmap\.spec\.ts/,
          ]
        : []),
    ],
  })),
})
