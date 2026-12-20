// SPDX-License-Identifier: AGPL-3.0-only
// 许可全文与第三方声明：构建时把仓库根的两个文件打成单独的块，点开才取（不进首屏），界面里读到的就是仓库里的原文，不另抄一份。
export const loadLicense = (): Promise<string> => import('../../../LICENSE?raw').then((module) => module.default)

export const loadNotices = (): Promise<string> =>
  import('../../../THIRD_PARTY_NOTICES.md?raw').then((module) => module.default)
