import { defineConfig } from '@playwright/test'

// 面板的浏览器测试（e2e/）：面板主体挂在测试台里（e2e/harness/panel.tsx），模拟行情的时间用 page.clock 固定，截图对比。
// 图表包自己的浏览器测试在 packages/chart（它要能单独成仓库）。基线跟图表包一样在 Playwright 官方镜像里生成与比对：
// 字体光栅化随系统库变；时区固定 UTC，时间列才不随机器变。
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}-{platform}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.001, animations: 'disabled' } },
  use: { baseURL: 'http://127.0.0.1:5330', viewport: { width: 680, height: 360 }, timezoneId: 'UTC', locale: 'zh-CN' },
  webServer: {
    command: 'vp dev --config e2e/vite.config.ts',
    url: 'http://127.0.0.1:5330/panel.html',
    reuseExistingServer: true,
  },
  // 1 倍与用户屏幕的 1.75 倍：非整数缩放下画布对不齐像素会发糊，是踩过的坑。
  projects: [1, 1.75].map((dpr) => ({ name: `dpr-${dpr}`, use: { deviceScaleFactor: dpr } })),
})
