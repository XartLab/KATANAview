// SPDX-License-Identifier: MIT
//
// 沙箱页的 CSP 与 srcdoc。结构借自 VS Code webview 的宿主页：`<meta http-equiv="Content-Security-Policy">` 写在 head 最前面、
// 默认 `default-src 'none'`、脚本只放行我们自己算的一个来源（VS Code 用内联脚本的 sha256，这里用每次随机的 nonce）、样式放行内联、
// 默认样式放进 `@layer` 让内容的样式压得过它。
// 出处：microsoft/vscode，src/vs/workbench/contrib/webview/browser/pre/index.html（提交 3ea3ca1，MIT，2026-11-15 读）。
// 没有搬的：VS Code 的这页是 service worker 加两层 iframe 的壳，内层 iframe 给了 allow-same-origin（它的内容在独立的 vscode-webview 源下）；
// 我们的部件不给 allow-same-origin，没有那层壳（决策记录 0053）。
import { BOOTSTRAP_META, type WidgetBootstrap } from '../protocol'
import { NETWORK_HOST } from '../manifest'

/** 每次一个新的随机 nonce（base64）。 */
export function newNonce(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

/**
 * 沙箱页的 CSP。
 * - `default-src 'none'`：什么都不放行，下面逐项开。
 * - `script-src 'nonce-…'`：只有宿主塞进来的那一段入口脚本能跑。不放 `'self'`：不透明源下 'self' 什么也匹配不到；不放 `blob:`：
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

const CSS_NAME = /^--[a-zA-Z0-9_-]{1,64}$/
// 值里不许出现能跳出声明的字符；token 值是颜色、长度、字体名，用不上它们。
const CSS_VALUE = /^[^{};<>\\]{0,400}$/

/** 主题 token 写成 `:root{…}`；名字或值不合规的丢掉。 */
export function tokensCss(tokens: Readonly<Record<string, string>>): string {
  const lines: string[] = []
  for (const [name, value] of Object.entries(tokens)) {
    if (CSS_NAME.test(name) && CSS_VALUE.test(value)) lines.push(`${name}:${value}`)
  }
  return `:root{${lines.join(';')}}`
}

const escapeAttribute = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** 入口脚本放进 `<script>` 里：`</script`、`<!--` 都改写成等价的转义，免得提前结束标签。 */
export function inlineScript(code: string): string {
  return code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
}

export type SrcdocOptions = {
  code: string
  network: readonly string[]
  nonce: string
  bootstrap: WidgetBootstrap
  tokens: Readonly<Record<string, string>>
}

// 默认样式放进 @layer：部件自己的样式（不在任何 layer 里）优先级更高，压得过它（借 VS Code 的 `@layer vscode-default`）。
const DEFAULT_STYLE = `@layer katana-default{html,body{margin:0;padding:0;background:transparent;color:var(--fg-100,inherit);font-family:var(--font-sans,system-ui,sans-serif);font-size:var(--font-size-base,13px)}body{overflow-wrap:anywhere}}`

export function buildSrcdoc({ code, network, nonce, bootstrap, tokens }: SrcdocOptions): string {
  const csp = buildCsp(network, nonce)
  const info = escapeAttribute(JSON.stringify(bootstrap))
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}">`,
    `<meta name="${BOOTSTRAP_META}" content="${info}">`,
    `<style>${DEFAULT_STYLE}${tokensCss(tokens)}</style>`,
    '</head>',
    '<body>',
    '<div id="root"></div>',
    `<script nonce="${nonce}">${inlineScript(code)}</script>`,
    '</body>',
    '</html>',
  ].join('\n')
}
