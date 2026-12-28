// SPDX-License-Identifier: AGPL-3.0-only
// 单测的垫片（#2470）：@a2ui/react 0.15 在模块顶层继承 HTMLElement（catalog/react_host_element），单测是 Node 环境，没有这个全局，
// 一 import 分析组件的目录就抛「HTMLElement is not defined」。先垫一个空类，只为载入、不渲染；浏览器里本来就有，不受影响。
// 做法同 KatanaUI 的 src/a2ui/catalog.test.ts 与 scripts/a2ui-catalog.mjs（2026-11-30 读 e247d16）。
globalThis.HTMLElement ??= class {} as typeof HTMLElement
