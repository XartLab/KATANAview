// SPDX-License-Identifier: AGPL-3.0-only
// 产品自己的信息：版本号、构建类型、仓库地址与文档外链。主菜单的版本块与关于窗口共用。

/** 根 package.json 的 version，构建时注入（vite.config.ts 的 define）。 */
export const APP_VERSION: string = __APP_VERSION__

/** 开发服务器里是开发构建，`pnpm build` 的产物是正式构建；模拟市场只在开发 / 测试构建里（决策记录 0009）。 */
export const APP_BUILD: '开发' | '正式' = import.meta.env.DEV ? '开发' : '正式'

export const APP_COPYRIGHT = '© 2026 KATANAview contributors'

const REPO = 'https://github.com/XartLab/KatanaConsole'

// 外链都是 https：网页版在新标签里打开；桌面版的 setWindowOpenHandler 把 https 链接交给系统浏览器（packages/desktop/src/window-policy.ts，决策记录 0020）。
export const SOURCE_URL = REPO
/** 仓库里的文档，读主分支上的最新版。 */
export const docUrl = (path: string): string => `${REPO}/blob/main/${path}`
export const QUICK_START_URL = docUrl('docs/user/getting-started.md')
/** 帮助文档给用的人看：用户文档目录（docs/user），不是开发者的阅读路线 docs/index.md。 */
export const HELP_URL = `${REPO}/tree/main/docs/user`
export const CHANGELOG_URL = docUrl('CHANGELOG.md')
export const NEW_ISSUE_URL = `${REPO}/issues/new`
