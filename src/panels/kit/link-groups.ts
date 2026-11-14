// SPDX-License-Identifier: AGPL-3.0-only
import type { LinkGroup } from '@katana-ui/react'

// 联动组的字母表。包（@katana-ui/react）里也有一份 LINK_GROUPS，这里自己留一份、只拿包的类型：
// Playwright 在 Node 里加载 e2e 用到的应用模块（如 workspace/model），而 node_modules 里的 .ts 源码 Node 不转译，
// 经应用模块碰到包的运行时代码就整个加载失败。两份的一致由 link-groups.test.ts 守着。
export const LINK_GROUPS = ['A', 'B', 'C', 'D'] as const satisfies readonly LinkGroup[]
export type { LinkGroup }
