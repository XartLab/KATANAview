// SPDX-License-Identifier: AGPL-3.0-only
// @a2ui/react 0.15 在引入时就 `extends HTMLElement`（react_host_element.ts），Node 环境的单测里没有这个全局，
// 引入 A2UI 目录的测试会报 ReferenceError。测试用 react-dom/server 渲染成字符串，不挂真实的自定义元素，给个空类就够。
// 2026-11-09 升到 0.15.0 时发现。
if (typeof globalThis.HTMLElement === 'undefined') {
  Object.defineProperty(globalThis, 'HTMLElement', { value: class HTMLElement {}, configurable: true })
}
