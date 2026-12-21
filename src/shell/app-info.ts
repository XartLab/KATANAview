// SPDX-License-Identifier: AGPL-3.0-only
// 产品自己的信息：版本号、构建类型、仓库地址与文档外链。主菜单的版本块与「设置 › 关于」共用。
import { msg } from '@lingui/core/macro'

/** 根 package.json 的 version，构建时注入（vite.config.ts 的 define）。 */
export const APP_VERSION: string = __APP_VERSION__

/** 开发服务器里是开发构建，`pnpm build` 的产物是正式构建；模拟市场只在开发 / 测试构建里（决策记录 0009）。 */
export const APP_BUILD = import.meta.env.DEV ? msg`开发` : msg`正式`

export const APP_COPYRIGHT = '© 2026 KATANAview contributors'

/** 仓库现在的名字（GitHub 仓库页 2026-12-20 读）；检查更新读它的 Releases（settings/update-check.ts）。 */
export const REPO_SLUG = 'XartLab/KATANAview'
const REPO = `https://github.com/${REPO_SLUG}`

// 外链都是 https：网页版在新标签里打开；桌面版的 setWindowOpenHandler 把 https 链接交给系统浏览器（packages/desktop/src/window-policy.ts，决策记录 0020）。
export const SOURCE_URL = REPO
/** 仓库里的文档，读主分支上的最新版。 */
export const docUrl = (path: string): string => `${REPO}/blob/main/${path}`
// 快速上手与帮助文档不在这里：用户文档随应用打包，在应用里的帮助面板看（#1462，panels/help）。
export const CHANGELOG_URL = docUrl('CHANGELOG.md')
export const NEW_ISSUE_URL = `${REPO}/issues/new`
