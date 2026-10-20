import { randomBytes } from 'node:crypto'
import { defineConfig } from '@playwright/test'
import {
  APP_ORIGIN,
  APP_PORT,
  HANDOFF_FILE,
  LANES_HANDOFF,
  PAGE_ORIGIN,
  SERVICE_PORT,
  SERVICE_URL,
} from './e2e/local-service-support'

// 端口默认 5330；同一台机器上几个工作副本同时跑时，各设一个 E2E_PORT。不复用已有的服务器：端口上要是别的副本起的服务，
// 测到的就是别人的代码，宁可起不来报错。
const port = Number(process.env.E2E_PORT ?? 5330)

// 本机服务的交接文件：开发服务器的插件、测试起的服务进程、测试三方用同一个路径（e2e/local-service-support.ts）。
// 设在 process.env 上，测试的 worker 与 webServer 子进程都继承。
process.env.KATANA_SERVICE_HANDOFF = HANDOFF_FILE
// 测试车道的管理 token（#324）：只在这里生成一次（先到先得，测试的 worker 继承主进程的环境），服务与测试进程共用，不进仓库。
process.env.KATANA_TEST_ADMIN_TOKEN ??= randomBytes(24).toString('hex')

// 面板的浏览器测试（e2e/）：面板主体挂在测试台里（e2e/harness/panel.tsx），模拟行情的时间用 page.clock 固定，截图对比。
// 图表包自己的浏览器测试在 packages/chart（它要能单独成仓库）。基线跟图表包一样在 Playwright 官方镜像里生成与比对：
// 字体光栅化随系统库变；时区固定 UTC，时间列才不随机器变。
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}-{platform}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.001, animations: 'disabled' } },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 680, height: 360 },
    timezoneId: 'UTC',
    locale: 'zh-CN',
  },
  // 两个服务：界面的开发服务器，和本机服务的开发 / 测试入口（模拟市场 + 测试车道）。面板的测试一律经服务收行情（#324），
  // 一个服务进程跑完整个 e2e，每个用例一条车道（独立 token、独立时钟），两个缩放项目、所有 worker 共用。
  webServer: [
    {
      command: 'vp dev --config e2e/vite.config.ts',
      url: `http://127.0.0.1:${port}/panel.html`,
      reuseExistingServer: false,
    },
    {
      command: 'node --no-warnings --experimental-strip-types packages/service/src/standalone.ts',
      // 没有 token 的 /health 回 401 或 403：Playwright 认 400–403 为已经起来。
      url: `${SERVICE_URL}/health`,
      reuseExistingServer: false,
      env: {
        KATANA_SERVICE_PORT: String(SERVICE_PORT),
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_SERVICE_HANDOFF: LANES_HANDOFF,
      },
    },
    // 整个应用的开发服务器（根目录的 vite 配置）：只给要走完整界面的用例用（训练场入口，e2e/training.spec.ts）。
    {
      command: `vp dev --host 127.0.0.1 --port ${APP_PORT} --strictPort`,
      url: `${APP_ORIGIN}/`,
      reuseExistingServer: false,
    },
  ],
  // 1 倍与用户屏幕的 1.75 倍：非整数缩放下画布对不齐像素会发糊，是踩过的坑。
  // 本机服务的测试没有截图、不分缩放，而且各自起服务进程（local-service 共用一个交接文件）：只在 dpr-1 里跑一遍。
  projects: [1, 1.75].map((dpr) => ({
    name: `dpr-${dpr}`,
    use: { deviceScaleFactor: dpr },
    ...(dpr === 1
      ? {}
      : {
          testIgnore: [
            '**/local-service.spec.ts',
            '**/service-feed.spec.ts',
            '**/okx-account.spec.ts',
            '**/training.spec.ts',
            '**/multi-window.spec.ts',
          ],
        }),
  })),
})
