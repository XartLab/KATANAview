// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { defineConfig, type PlaywrightTestConfig } from '@playwright/test'
import type { PixelgateOptions } from 'pixelgate-cli/playwright'
import { APP_SPECS, HARNESS_DESCRIBE, MIXED_SPECS, toGlobs } from './e2e/app-specs'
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
// 自带对话（#1915）的浏览器测试：服务进程的环境里放一个假的 API key，页面里任何地方出现它都是泄露（e2e/builtin-chat.spec.ts 断言）。
// 测试入口用夹具模型，不读这个 key。
process.env.ANTHROPIC_API_KEY ??= 'sk-ant-e2e-sentinel-do-not-leak'

// 分组（#1171）：E2E_GROUP=panel 只跑面板组（面板测试页的 vite + 本机服务），=app 只跑整个应用组（整个应用的 vite + 本机服务），
// 不设就全跑、三个服务都起（单个 spec 的临时跑法；全量别这样，内存装不下）。分组名单在 e2e/app-specs.ts，调用见 scripts/e2e.mjs。
// =visual 是视觉回归试点（pixelgate，docs/decisions.md 2026-11-17）：服务与 =app 一样，只跑 e2e/visual/*.visual.ts，不在默认的 testMatch 里。
const group = process.env.E2E_GROUP
if (group !== undefined && group !== 'panel' && group !== 'app' && group !== 'visual')
  throw new Error(`E2E_GROUP 只认 panel、app 或 visual，收到 ${group}`)

// 默认跑打包产物（#1678）：先 scripts/e2e-build.mjs 打包（源码没变就跳过），再 vp preview 给页面；预览服务器也挂本机服务的交接中间件
// （scripts/service-handoff-plugin.ts 的 configurePreviewServer）。开发服务器一页要拉约 1500 个不打包的模块、渲染进程约 1.2 GB，同一页连开几次就 Page crashed。
// E2E_DEV=1 才连开发服务器：本地改一点跑一个 spec，不必先打包。
const dev = process.env.E2E_DEV === '1'
// 产物目录给绝对路径：测试台的 vite 根是 e2e/harness，相对路径会落到那下面（目录约定在 scripts/e2e-build.mjs）。
const outDir = (target: string) => resolve('node_modules', '.cache', 'katana-e2e', target)
// 打包要时间（2 核机器上冷打一份约半分钟），webServer 默认 60 秒的等待不够。
const BUILD_TIMEOUT = 5 * 60_000
const panelServer = {
  command: dev
    ? 'vp dev --config e2e/vite.config.ts'
    : `node scripts/e2e-build.mjs harness && vp preview --config e2e/vite.config.ts --outDir ${outDir('harness')}`,
  url: `http://127.0.0.1:${port}/panel.html`,
  reuseExistingServer: false,
  timeout: dev ? undefined : BUILD_TIMEOUT,
}
const serviceServer = {
  command: 'node --no-warnings --experimental-strip-types packages/service/src/standalone.ts',
  // 没有 token 的 /health 回 401 或 403：Playwright 认 400–403 为已经起来。
  url: `${SERVICE_URL}/health`,
  reuseExistingServer: false,
  env: {
    KATANA_SERVICE_PORT: String(SERVICE_PORT),
    // 整个应用（APP_ORIGIN）也连这个服务：无障碍回归（e2e/a11y-regression.spec.ts）要在默认工作区里看到行情。
    KATANA_SERVICE_ORIGINS: `${PAGE_ORIGIN},${APP_ORIGIN}`,
    KATANA_SERVICE_HANDOFF: LANES_HANDOFF,
    // 共用服务不连外网的币安（#325）：币安的用例自己起服务、指向本机的假币安。
    KATANA_BINANCE: 'off',
    KATANA_ASHARE: 'off',
    KATANA_ALPACA: 'off',
    KATANA_MACRO: 'off',
    // 设置 › 网络的「测试」按钮连这个地址，不连外网的 OKX（e2e/network-settings.spec.ts 起本机的「代理」应答）。
    KATANA_NETWORK_PROBE_URL: 'http://okx.test/api/v5/public/time',
  },
}
// 整个应用的开发服务器（根目录的 vite 配置）：只给要走完整界面的用例用（训练场入口，e2e/training.spec.ts）。
const appServer = {
  command: dev
    ? `vp dev --host 127.0.0.1 --port ${APP_PORT} --strictPort`
    : `node scripts/e2e-build.mjs app && vp preview --config e2e/vite.app.config.ts --outDir ${outDir('app')}`,
  url: `${APP_ORIGIN}/`,
  reuseExistingServer: false,
  timeout: dev ? undefined : BUILD_TIMEOUT,
}
// 面板的测试一律经服务收行情（#324），一个服务进程跑完整个 e2e，每个用例一条车道（独立 token、独立时钟），两个缩放项目、所有 worker 共用。
const servers =
  group === 'panel'
    ? [panelServer, serviceServer]
    : group === 'app' || group === 'visual'
      ? [serviceServer, appServer]
      : [panelServer, serviceServer, appServer]

// 本机服务的测试不分缩放，而且各自起服务进程（local-service 共用一个交接文件）：只在 dpr-1 里跑一遍。
const dpr1Only = [
  '**/local-service.spec.ts',
  '**/service-feed.spec.ts',
  '**/run-center.spec.ts',
  '**/binance.spec.ts',
  '**/directory-partial-failure.spec.ts',
  '**/ashare.spec.ts',
  '**/economic-calendar.spec.ts',
  '**/packs.spec.ts',
  '**/training.spec.ts',
  '**/multi-window.spec.ts',
  '**/a11y-regression.spec.ts',
  '**/quick-search.spec.ts',
  '**/exchange-accounts.spec.ts',
  '**/okx-trading-ui.spec.ts',
  '**/chart-derivatives.spec.ts',
  '**/order-trace.spec.ts',
  '**/journeys/**',
]
const appGlobs = toGlobs(APP_SPECS.filter((entry) => !MIXED_SPECS.includes(entry)))
const mixedGlobs = toGlobs(MIXED_SPECS)
const harnessTitle = new RegExp(HARNESS_DESCRIBE)

// E2E_DPR 选缩放（逗号分隔，如 `1`）；不设两种都跑。CI 的 PR 上只跑 1 倍（#1986）：面板组每片约 470 个用例，1 与 1.75 各跑一遍，
// 缩放减半后面板那一段省约一半；推到 main 与合并机器人的整批合并前照旧两种都跑，1.75 倍的像素问题在合并前仍会被挡住。
const DPRS = (process.env.E2E_DPR || '1,1.75').split(',').map(Number)
if (DPRS.some((dpr) => !Number.isFinite(dpr) || dpr <= 0))
  throw new Error(`E2E_DPR 只认逗号分隔的正数，收到 ${process.env.E2E_DPR}`)

// 1 倍与用户屏幕的 1.75 倍：非整数缩放下画布对不齐像素会发糊，是踩过的坑。
// 面板组：不含整个应用组的 spec，加上混合 spec 里「面板测试台」describe 的用例（另开 harness 项目）；
// 整个应用组：名单里的 spec，混合 spec 里同一个 describe 用 grepInvert 跳过（app-mixed 项目）。。
type VisualArgs = { pixelgateOptions: PixelgateOptions }
const projects = DPRS.flatMap((dpr): NonNullable<PlaywrightTestConfig<VisualArgs>['projects']> => {
  const use = { deviceScaleFactor: dpr }
  const ignore = dpr === 1 ? [] : dpr1Only
  const name = `dpr-${dpr}`
  if (group === 'panel') {
    return [
      { name, use, testIgnore: [...ignore, ...toGlobs(APP_SPECS)] },
      { name: `${name}-harness`, use, testMatch: mixedGlobs, testIgnore: ignore, grep: harnessTitle },
    ]
  }
  if (group === 'app') {
    return [
      { name, use, testMatch: appGlobs, testIgnore: ignore },
      { name: `${name}-app-mixed`, use, testMatch: mixedGlobs, testIgnore: ignore, grepInvert: harnessTitle },
    ]
  }
  return [{ name, use, testIgnore: ignore }]
})

// 视觉回归试点（#1905 之外的第二个例外，决策记录 2026-11-17）：一个项目 `visual`，基线目录是 e2e/visual/pixelgate/baseline/visual-<平台>/，
// 只提交 Linux 的（CI 容器里生成，docs/contributing/testing.md「视觉回归」）。update 写明：CI 上从不写基线，本地第一次跑才写（再由 .gitignore 挡掉 win32 的）。
const visualProjects: NonNullable<PlaywrightTestConfig<VisualArgs>['projects']> = [
  {
    name: 'visual',
    testMatch: '**/visual/*.visual.ts',
    use: {
      deviceScaleFactor: 1,
      viewport: { width: 1280, height: 800 },
      pixelgateOptions: { outDir: 'e2e/visual/pixelgate', update: process.env.CI ? 'none' : 'new' },
    },
  },
]

// 面板的浏览器测试（e2e/）：面板主体挂在测试台里（e2e/harness/panel.tsx），模拟行情的时间用 page.clock 固定，读画布像素断言（不比截图）。
// 图表包自己的浏览器测试在 packages/chart（它要能单独成仓库）。时区固定 UTC，时间列才不随机器变。
export default defineConfig<VisualArgs>({
  testDir: 'e2e',
  fullyParallel: true,
  // CI 上另加 GitHub 报告器（失败直接变成注释，不用下载日志也能看到哪条断言挂了）和 blob 报告：
  // 每个分片写一个 blob，汇总任务用 `playwright merge-reports` 合成一份 HTML 报告（做法见 docs/contributing/ci-runner.md）。
  // blob 里的附件只在失败时才有（trace、视频、截图都没开）；成功的一片两套加起来约 0.4 MB（#383 实测），自托管 runner 出境很慢，上传要小。
  // visual 组只出 pixelgate 的报告（它自己写 e2e/visual/pixelgate/report/，失败与否由它判），不写 blob：CI 的 visual.yml 不合并报告。
  reporter:
    group === 'visual'
      ? [['list'], ['pixelgate-cli/playwright-reporter']]
      : process.env.CI
        ? [['list'], ['github'], ['blob']]
        : [['list']],
  // CI 上并行数写死：Playwright 默认按核数取一半，同一份套件在不同核数的机器上负载不一样，偶发的画面不稳（等不到画完就读像素）
  // 也就跟着机器变。取 8：#383 调研里 8 个 worker 的机器跑得不比 16 个 worker 的慢（不同机器的旁证，没做同机对照）。本地不设，按核数。
  workers: process.env.CI ? 8 : undefined,
  // CI 上失败的用例重试 1 次：重试后过的会在报告里标成 flaky（不是静默变绿），仍然红的才算红。
  // 依据（2026-11-10 读 CI 日志）：main 的 run 42806567090 红 3 条（indicator-pivot-points、close-confirm、chart-context-menu，都在 dpr-1.75），
  // PR 的 run 42800919691、42800927160 各红 1 到 3 条，每次是不同的用例，没有哪条连续两次红；根因在 #1728 里逐个找，这里先不让随机的一条挡住合并。待定：#1728 清完后改回 0。
  retries: process.env.CI && group !== 'visual' ? 1 : 0,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 680, height: 360 },
    timezoneId: 'UTC',
    locale: 'zh-CN',
  },
  webServer: servers,
  projects: group === 'visual' ? visualProjects : projects,
})
