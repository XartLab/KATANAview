// SPDX-License-Identifier: AGPL-3.0-only

/** 网页格里「在浏览器打开」的链接属性：新标签页（桌面版按 window-policy.ts 交给系统浏览器），不带 referrer、不给对方 window.opener。 */
export const EXTERNAL_LINK = { target: '_blank', rel: 'noopener noreferrer' } as const
