// SPDX-License-Identifier: AGPL-3.0-only
// 单测的 setupFile（vite.config.ts 的 test.setupFiles）：每个测试文件开始前切回源语言（zh-CN）。
// 只靠「导入 i18n 即激活」不够：shared project 不隔离、共用 worker，i18n 模块被缓存后不再执行，
// 上一个文件可能切过语言；没引到 i18n 的文件（只经 t`` 用 @lingui/core 的实例）在 worker 里第一个跑时还没有语言，
// t`` 抛「Attempted to call a translation function without setting a locale」（2026-11-10 main 上 14 个文件单独跑都红）。
// 不在这里引测试框架（产品代码不许依赖 dev 依赖，no-dev-deps-in-product）。
import { activateLocale } from './i18n'
import { SOURCE_LOCALE } from './locale'

await activateLocale(SOURCE_LOCALE)
