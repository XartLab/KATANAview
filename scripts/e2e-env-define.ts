// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器测试跑在打包产物上（#1678），而源码里有几处按 import.meta.env.DEV / PROD 分的行为（未完成的面板与绘图工具只在开发里露出、
// 品种搜索的视图、模拟 Agent、画图 Worker 出错时抛错、window.katanaPaint，见 src/panels/registry.ts、src/connections/agents.ts 等）。
// 正式构建里 DEV 是 false；测试要验的是开发服务器下的那一套，所以测试用的两份打包（e2e/vite.config.ts、e2e/vite.app.config.ts）把它们写死成开发值。
// 只在这两份测试配置里有；根目录的 vite.config.ts（正式构建）不引这个文件，产物里的行为不变。
export const e2eEnvDefine = {
  'import.meta.env.DEV': 'true',
  'import.meta.env.PROD': 'false',
  // 默认主题已是 Graphite（#1775）；断言具体颜色的浏览器用例是在 Console 上量的，测试用的打包先钉在 Console，逐个挪过去以后删掉这一行。
  'import.meta.env.VITE_E2E_THEME': '"console"',
}
