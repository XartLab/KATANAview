// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from '@playwright/test'

// 浏览器测试（照 lightweight-charts 的 e2e 分层）：
// - sizing：画布底图等于设备像素，五档缩放都跑（非整数缩放发糊是踩过的坑）；
// - visual：图型、标注、指标、轴的画面，读画布像素断言，1 / 1.75 / 2 倍；
// - interaction / api：交互与接口行为，只在 1.75 倍（用户屏幕）跑；axis-width 断言字体晚到后价格轴宽度会重算，也只在 1.75 倍；bid-ask 按画布像素断言买一卖一的线与标签，last-price-name 断言现价那一行只写名字的标签，cursors 断言三种光标的指针与画布
//   和十字线吸附，也只在 1.75 倍；category-axis 断言类目轴（横轴写类目名、柱从零线起、悬停读数）的画布文字与像素，也只在 1.75 倍；
// - buttons：导航按钮与窗格按钮（显示方式、缩放 / 滚动 / 重置、副图上移下移折叠最大化），按真实点击和画布像素断言，只在 1.75 倍跑；
// - bars-volume-filter：K 线量过滤涂色的像素，1 倍与 1.75 倍跑；
// - heatmap：热力图 GPU 层读像素核对颜色，也只在 1.75 倍跑；
// - drawings：绘图层的按住画、双击结束、Shift 约束，按真实鼠标键盘和画布像素断言，也只在 1.75 倍跑；
// - candles-lod：密集 K 线（每根约 0.5 px）按像素列合并，读画布像素断言每列的上下沿与颜色，在 1 倍和 1.75 倍跑；
// - flat-bar：一字板（开高低收同价）至少 2 个设备像素高、同宽、涨跌色跟前收比、压在现价线上也看得见，读画布像素断言，在 1、1.75、2 倍跑；
// - bars-pattern：K 线形态涂色，按画布像素断言实体中心的颜色，在 1 倍和 1.75 倍跑。
// - series-markers：序列标记（setSeriesMarkers）的位置、悬停说明牌与命中，按画布像素断言，在 1 倍和 1.75 倍跑；
// - timescale-marks：时间轴标记（setTimescaleMarks）画在时间轴上方 18px 带里，按画布像素断言位置、环与空心、悬停说明牌与命中，在 1 倍和 1.75 倍跑；
// - vsa-wsd：VSA WSD 柱副图按画布像素断言柱高与各色，也只在 1.75 倍跑。
const DPRS = [1, 1.25, 1.5, 1.75, 2]
// 端口默认 5320，几个工作副本同时跑时各设一个 CHART_E2E_PORT；不复用已有的服务器（理由同面板的配置）。
const port = Number(process.env.CHART_E2E_PORT ?? 5320)
const VISUAL_DPRS = new Set([1, 1.75, 2])

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // CI 上另加 GitHub 报告器（失败直接变成注释，不用下载日志也能看到哪条断言挂了）和 blob 报告：
  // 每个分片写一个 blob，汇总任务用 `playwright merge-reports` 合成一份 HTML 报告（做法见 docs/contributing/ci-runner.md）。
  // blob 里的附件只在失败时才有（trace、视频、截图都没开）；成功的一片两套加起来约 0.4 MB（#383 实测），自托管 runner 出境很慢，上传要小。
  // 另写 JUnit 给自托管 runner 的 ci-pool 读；文件名带分片（工作流设 E2E_SHARD），junit-reports/ 已在 .gitignore。
  reporter: process.env.CI
    ? [
        ['list'],
        ['github'],
        ['blob'],
        ['junit', { outputFile: `junit-reports/junit-e2e-chart-${process.env.E2E_SHARD ?? 'all'}.xml` }],
      ]
    : [['list']],
  // CI 上并行数写死：Playwright 默认按核数取一半，同一份套件在不同核数的机器上负载不一样，偶发的画面不稳（等不到画完就读像素）
  // 也就跟着机器变。原来取 8（#383：8 个 worker 的机器跑得不比 16 个 worker 的慢），前提是一个分片独占一台机器。
  // 现在四个分片的 runner 在同一台机器上，一次运行就是 4 × 8 = 32 个浏览器 worker，两三个 PR 同时跑就成倍：
  // 2026-11-27 main 在只改文档的提交 c6038a4 上红，分片里成批 30 秒超时、每轮红的用例不同（#2366、#2375）。
  // 改成 4（一次运行 16 个）。依据：待定，起始值，取保守一边（慢但不超时）；同机对照的测量在 #2366。E2E_WORKERS 可覆盖，给那张票量的时候用。本地不设，按核数。
  workers: process.env.CI ? Number(process.env.E2E_WORKERS) || 4 : undefined,
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 800, height: 480 } },
  webServer: {
    command: 'vp dev --config e2e/vite.config.ts',
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
  projects: DPRS.map((dpr) => ({
    name: `dpr-${dpr}`,
    use: { deviceScaleFactor: dpr },
    testMatch: [
      /sizing\.spec\.ts/,
      ...(VISUAL_DPRS.has(dpr) ? [/visual\.spec\.ts/] : []),
      ...(dpr === 1 || dpr === 1.75 ? [/bars-pattern\.spec\.ts/] : []),
      ...(dpr === 1 || dpr === 1.75 ? [/bars-volume-filter\.spec\.ts/] : []),
      ...(dpr === 1 || dpr === 1.75 ? [/candles-lod\.spec\.ts/] : []),
      ...(dpr === 1 || dpr === 1.75 || dpr === 2 ? [/flat-bar\.spec\.ts/] : []),
      ...(dpr === 1 || dpr === 1.75 ? [/series-markers\.spec\.ts/] : []),
      ...(dpr === 1 || dpr === 1.75 ? [/timescale-marks\.spec\.ts/] : []),
      ...(dpr === 1.75
        ? [
            /interaction\.spec\.ts/,
            /api\.spec\.ts/,
            /axis-width\.spec\.ts/,
            /bid-ask\.spec\.ts/,
            /last-price-name\.spec\.ts/,
            /buttons\.spec\.ts/,
            /cursors\.spec\.ts/,
            /category-axis\.spec\.ts/,
            /heatmap\.spec\.ts/,
            /drawings\.spec\.ts/,
            /vsa-wsd\.spec\.ts/,
            /amplitude\.spec\.ts/,
            /volume-ratio-clock\.spec\.ts/,
            /axis-label-ink\.spec\.ts/,
            /label-box-ink\.spec\.ts/,
          ]
        : []),
    ],
  })),
})
