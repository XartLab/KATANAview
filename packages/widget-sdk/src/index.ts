// SPDX-License-Identifier: MIT
// 根出口只放纯的东西（协议类型、清单 schema、沙箱页的 CSP 与 HTML）：不碰 DOM，本机服务也从这里引。宿主与部件各有自己的子出口（host、client）。
export * from './protocol.ts'
export * from './manifest.ts'
export * from './page.ts'
