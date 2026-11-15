// SPDX-License-Identifier: MIT
//
// 沙箱页：服务端按请求生成（带每次随机的 nonce），宿主用 iframe.src 载入；这个文件不碰 DOM，服务端与浏览器共用。
// 页面结构借自 VS Code webview 的宿主页：CSP 写在最前面、默认 `default-src 'none'`、脚本只放行我们自己算的一个来源
// （VS Code 用内联脚本的 sha256，这里用每次随机的 nonce）、样式放行内联、默认样式放进 `@layer` 让内容的样式压得过它。
// 出处：microsoft/vscode，src/vs/workbench/contrib/webview/browser/pre/index.html（提交 3ea3ca1，MIT，2026-11-15 读）。
// 没有搬的：VS Code 的这页是 service worker 加两层 iframe 的壳，内层 iframe 给了 allow-same-origin（它的内容在独立的 vscode-webview 源下）；
// 我们的部件不给 allow-same-origin，没有那层壳（决策记录 0053）。
import { NETWORK_HOST } from './manifest'

/** 每次一个新的随机 nonce（base64）。 */
export function newNonce(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

/** 一个 realm 的子域名标签：`w-` 加 16 位十六进制。每个 realm 一个，浏览器按站点分进程（决策记录 0053 第 8 条）。 */
export const REALM_LABEL = /^w-[0-9a-f]{16}$/
/** 本机服务上收这个 Host 的请求：`w-<16 位十六进制>.localhost:<端口>`；别的 Host 都不是部件页。 */
export function isRealmHost(host: string | undefined, port: number): boolean {
  if (host === undefined) return false
  const suffix = `.localhost:${port}`
  return host.endsWith(suffix) && REALM_LABEL.test(host.slice(0, -suffix.length))
}
export function newRealmLabel(): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return `w-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** 页面与入口脚本在本机服务上的路径：哈希在路径里，内容变了地址就变，脚本可以放心长缓存。 */
export const pagePath = (pack: string, widget: string, hash: string) => `/p/${pack}/${widget}/${hash}`
export const assetPath = (pack: string, hash: string, entry: string) => `/a/${pack}/${hash}/${entry}`

/**
 * 沙箱页的 CSP（作为响应头发）。
 * - `default-src 'none'`：什么都不放行，下面逐项开。
 * - `script-src 'nonce-…'`：只有带这个 nonce 的入口脚本能跑。不放 `'self'`：部件页是不透明源，'self' 的含义靠不住；不放 `blob:`：
 *   放了部件就能自己造 blob 脚本再加载，等于重新开了 eval 的口子；没有 `'unsafe-eval'`，eval、new Function 都不行。
 * - `connect-src`：只放清单 permissions.network 声明的域名（https）；没声明就没有这条指令，回落到 default-src 'none'。
 *   本机服务的地址（HTTP、WebSocket）不在里面，所以部件连不上。
 * - `style-src 'unsafe-inline'`：部件的样式（含 React 的 style 属性）要用；样式出不了自己的 iframe。
 * - `img-src` / `font-src` 只认 data: 与 blob:（部件内部生成的），不从网络取。
 */
export function buildCsp(network: readonly string[], nonce: string): string {
  for (const host of network) {
    if (!NETWORK_HOST.test(host)) throw new Error(`invalid network host: ${host}`)
  }
  const directives = [
    `default-src 'none'`,
    `script-src 'nonce-${nonce}'`,
    `style-src 'unsafe-inline'`,
    `img-src data: blob:`,
    `font-src data:`,
    `base-uri 'none'`,
    `form-action 'none'`,
  ]
  if (network.length > 0) directives.push(`connect-src ${network.map((host) => `https://${host}`).join(' ')}`)
  return directives.join('; ')
}

const escapeAttribute = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// 默认样式放进 @layer：部件自己的样式（不在任何 layer 里）优先级更高，压得过它（借 VS Code 的 `@layer vscode-default`）。
const DEFAULT_STYLE = `@layer katana-default{html,body{margin:0;padding:0;background:transparent;color:var(--fg-100,inherit);font-family:var(--font-sans,system-ui,sans-serif);font-size:var(--font-size-base,13px)}body{overflow-wrap:anywhere}}`

/** 部件页：一个根节点，加一个带 nonce 的外链入口脚本。启动信息（宿主 origin、通道名）在 URL 的 `#` 里，不经服务。 */
export function buildWidgetPage({ nonce, script }: { nonce: string; script: string }): string {
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<style>${DEFAULT_STYLE}</style>`,
    '</head>',
    '<body>',
    '<div id="root"></div>',
    `<script nonce="${escapeAttribute(nonce)}" src="${escapeAttribute(script)}"></script>`,
    '</body>',
    '</html>',
  ].join('\n')
}
