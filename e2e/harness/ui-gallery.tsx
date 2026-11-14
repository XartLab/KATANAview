// SPDX-License-Identifier: AGPL-3.0-only
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
// 组件框架的展示页（packages/ui/gallery）：测试台给它一张页面入口，浏览器测试（e2e/ui-gallery.spec.ts）量它。
// 字体同应用一样打包进来（展示页自己不依赖字体包），量尺寸才跟应用里一致。
import '../../packages/ui/gallery/main'
