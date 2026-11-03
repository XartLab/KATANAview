// SPDX-License-Identifier: AGPL-3.0-only
// 单测的 setupFile（vite.config.ts 的 test.setupFiles）：导入 i18n 即同步激活源语言（zh-CN），每个测试文件开始前都是中文。
// 不在这里引测试框架（产品代码不许依赖 dev 依赖，no-dev-deps-in-product）。
import './i18n'
