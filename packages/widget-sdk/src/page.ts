// SPDX-License-Identifier: MIT
//
// 沙箱页：服务端按请求生成（带每次随机的 nonce），宿主用 iframe.src 载入；这个文件不碰 DOM，服务端与浏览器共用。
// 页面结构借自 VS Code webview 的宿主页：CSP 写在最前面、默认 `default-src 'none'`、脚本只放行我们自己算的一个来源
// （VS Code 用内联脚本的 sha256，这里用每次随机的 nonce）、样式放行内联、默认样式放进 `@layer` 让内容的样式压得过它。
// 出处：microsoft/vscode，src/vs/workbench/contrib/webview/browser/pre/index.html（MIT；提交 3ea3ca1、读取日期 2026-11-15 是主会话记的，本仓库的审阅者读不到那个提交：待核对）。
// 安全模型的取向同 VS Code webview 与 Figma 插件：沙箱保护宿主的完整性（不能下单、拿不到密钥、碰不到父页），不承诺部件读到的数据不出本机。
// Figma 的做法见 https://www.figma.com/plugin-docs/how-plugins-run/ （页面内容的读取日期：待核对）。
// 没有搬的：VS Code 的这页是 service worker 加两层 iframe 的壳，内层 iframe 给了 allow-same-origin（它的内容在独立的 vscode-webview 源下）；
// 我们的部件不给 allow-same-origin，没有那层壳（决策记录 0053）。
import { NETWORK_HOST } from './manifest.ts'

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

/** 部件页在本机服务上的路径：入口内容的哈希在路径里，内容变了地址就变，页面可以放心长缓存。 */
export const pagePath = (pack: string, widget: string, hash: string) => `/p/${pack}/${widget}/${hash}`

/**
 * 页面开头先跑的一小段脚本（决策记录 0053 第 3 条）：把浏览器里不受 `connect-src` 管、又能向外发数据的构造器删掉（WebRTC 的
 * 对等连接与数据通道）。这只是纵深防御：部件能用 srcdoc 建子框架（CSP 的 frame-src 不管 srcdoc，复审实测），子框架里的构造器是原版，所以宿主每次心跳查框架数，有子框架就拆掉这一格（检测，不是拦截）。
 * 浏览器没有关掉 WebRTC 的 CSP 或 Permissions-Policy 开关（2026-11-15 查，待核对）。
 */
export const LOCKDOWN_SCRIPT = `for(const k of ["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","RTCSessionDescription","RTCIceCandidate","RTCRtpSender","RTCRtpReceiver","RTCRtpTransceiver","RTCSctpTransport","RTCDtlsTransport","RTCIceTransport","RTCCertificate"])Object.defineProperty(window,k,{value:undefined,writable:false,configurable:false});`

/** 内联进页面的脚本文本：`</script`、`<!--` 改写成等价的转义，免得提前结束标签。哈希按这份改写后的文本算。 */
export function inlineScript(code: string): string {
  return code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
}

/** CSP 里用的哈希来源：内联脚本文本（UTF-8）的 sha256，base64。浏览器与 Node 都有 crypto.subtle / node:crypto，所以由调用方算好传进来。 */
export const hashSource = (base64: string) => `'sha256-${base64}'`

/**
 * 沙箱页的 CSP（作为响应头发）。
 * - `default-src 'none'`：什么都不放行，下面逐项开；`frame-src` / `child-src` / `worker-src` 再显式写 'none'，挡住 Worker 与带地址的嵌套页面；srcdoc 子框架挡不住，靠宿主心跳里检测框架数（见锁定脚本的说明）。
 * - `script-src 'sha256-…'`：只放行页面里那两段内联脚本（先跑的锁定脚本、部件入口本身）的哈希。不用 nonce：nonce 部件读得到，
 *   就能给任意 `<script src>` 带上它去加载外部脚本（2026-11-15 独立安全审实测）；哈希放行的是内容，外链脚本与 `import()` 都没有放行来源。
 *   不放 `'self'`、`blob:`、`'unsafe-eval'`：eval、new Function、blob 脚本都不行。所以部件入口必须是单文件的自包含脚本。
 * - `connect-src`：只放清单 permissions.network 声明的域名（https）；没声明就没有这条指令，回落到 default-src 'none'。
 *   它管 fetch、WebSocket、EventSource、sendBeacon 等；**管不到页面导航与 WebRTC**，那两条只能检测、纵深防御（见 0053「已知的剩余风险」）。
 * - `style-src 'unsafe-inline'`：部件的样式（含 React 的 style 属性）要用；样式出不了自己的 iframe。
 * - `img-src` / `font-src` 只认 data: 与 blob:（部件内部生成的），不从网络取。
 */
export function buildCsp(network: readonly string[], scriptHashes: readonly string[]): string {
  for (const host of network) {
    if (!NETWORK_HOST.test(host)) throw new Error(`invalid network host: ${host}`)
  }
  if (scriptHashes.length === 0) throw new Error('at least one script hash is required')
  const directives = [
    `default-src 'none'`,
    `script-src ${scriptHashes.map(hashSource).join(' ')}`,
    `frame-src 'none'`,
    `child-src 'none'`,
    `worker-src 'none'`,
    `style-src 'unsafe-inline'`,
    `img-src data: blob:`,
    `font-src data:`,
    `base-uri 'none'`,
    `form-action 'none'`,
  ]
  if (network.length > 0) directives.push(`connect-src ${network.map((host) => `https://${host}`).join(' ')}`)
  return directives.join('; ')
}

// 默认样式放进 @layer：部件自己的样式（不在任何 layer 里）优先级更高，压得过它（借 VS Code 的 `@layer vscode-default`）。
const DEFAULT_STYLE = `@layer katana-default{html,body{margin:0;padding:0;background:transparent;color:var(--fg-100,inherit);font-family:var(--font-sans,system-ui,sans-serif);font-size:var(--font-size-base,13px)}body{overflow-wrap:anywhere}}`

/** 部件页：一个根节点，加两段内联脚本（锁定脚本、已改写好的入口）。启动信息（宿主 origin、通道名）在 URL 的 `#` 里，不经服务。 */
export function buildWidgetPage(entryScript: string): string {
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<style>${DEFAULT_STYLE}</style>`,
    '</head>',
    '<body>',
    '<div id="root"></div>',
    `<script>${LOCKDOWN_SCRIPT}</script>`,
    `<script>${entryScript}</script>`,
    '</body>',
    '</html>',
  ].join('\n')
}
