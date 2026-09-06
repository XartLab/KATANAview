import { defineConfig, devices } from '@playwright/test'

const port = process.env.PW_PORT ?? '3103'

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    ...devices['Desktop Chrome'],
    // 必须用系统安装的 Chrome，不能用 Playwright 自带的 chromium：
    // 后者在本机（Windows Server，headless）下 navigator.gpu 存在但 requestAdapter() 恒返回 null，
    // 试过 --use-angle=swiftshader / --use-gl=angle / --enable-features=Vulkan 等组合均无效。
    // channel: 'chrome' 下 requestAdapter() 与 requestDevice() 都正常，headless 也可以。
    // WebGPU 相关的用例（流动性热图、OFC 帧时间基准）没有真实适配器就只能跳过或量到错误的路径。
    channel: 'chrome',
    launchOptions: {
      ...(process.env.PW_EXECUTABLE_PATH ? { executablePath: process.env.PW_EXECUTABLE_PATH } : {}),
      args: ['--enable-unsafe-webgpu'],
    },
  },
  ...(process.env.PW_SKIP_SERVER ? {} : {
    webServer: {
      command: `pnpm dev --port ${port}`,
      url: `http://localhost:${port}`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
  }),
})
