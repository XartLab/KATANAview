// SPDX-License-Identifier: AGPL-3.0-only
// 打包好的界面怎么给窗口：自定义协议 katana://app/<路径>，从应用包里的 web 目录读文件（决策记录 0020）。
// 为什么不用 file://、也不用服务来托管：自定义协议是固定的来源（katana://app），localStorage / IndexedDB 跨启动稳定
// （服务的端口每次随机，要是用 http://127.0.0.1:端口 托管，每次启动来源都变，工作区存档就丢了）；
// 本机服务校验的 Origin 也就是这一个来源。做法照 OpenChart 的 openchart://app（platform/desktop/src/assets.ts、main.ts，
// longsurf-ai/openchart，2026-10-16 读，只照思路自己写）。
// 这个文件不碰 Electron：路径解析是纯函数，防目录穿越，单测直接测。

import { resolve, sep } from 'node:path'

export const APP_SCHEME = 'katana'
export const APP_HOST = 'app'
/** 本机服务允许的 Origin：自定义协议的来源是「协议://主机」，不带路径。 */
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`
export const APP_URL = `${APP_ORIGIN}/index.html`

/**
 * 把 katana://app/<路径> 解析成 web 目录里的文件路径；不是这个协议、不是这个主机、路径想跳出 web 目录，都是 null。
 * 目录里有没有这个文件由调用方读的时候再看。
 */
export function resolveAppFile(webRoot: string, requestUrl: string): string | null {
  let url: URL
  try {
    url = new URL(requestUrl)
  } catch {
    return null
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return null
  let path: string
  try {
    path = decodeURIComponent(url.pathname)
  } catch {
    return null
  }
  if (path === '/' || path === '') path = '/index.html'
  // 反斜杠在 Windows 上是路径分隔符，空字节会截断路径：都不要。
  if (path.includes('\0') || path.includes('\\')) return null
  const root = resolve(webRoot)
  const file = resolve(root, `.${path}`)
  return file === root || file.startsWith(root + sep) ? file : null
}

/** 这个页面的网址是不是界面本身（IPC 只信它）：打包版是 katana://app，开发时是开发服务器的来源。 */
export function isAppPage(pageUrl: string | undefined, appOrigin: string): boolean {
  if (!pageUrl) return false
  try {
    const url = new URL(pageUrl)
    return `${url.protocol}//${url.host}` === appOrigin
  } catch {
    return false
  }
}
