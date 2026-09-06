'use client'

// TradingView widget 脚本加载工具（CERE-357）。
// SSR 安全：所有导出函数只在 typeof window !== 'undefined' 时才碰 DOM/发请求——
// 任务书铁律：渲染期间（含 SSR）不得有网络副作用，脚本只在客户端 effect 里挂载。

/**
 * iframe 形态：在 outerEl（React 只用一个空 ref div 占位，自己从不往里塞任何 JSX 子节点）内
 * 用纯 DOM API 搭出官方要求的结构：
 *   <div class="tradingview-widget-container">
 *     <div class="tradingview-widget-container__widget"></div>   ← TV 脚本会在这里注入 iframe
 *     <div class="tradingview-widget-copyright">...</div>
 *     <script src=... >{json}</script>
 *   </div>
 *
 * 关键坑（实测发现，不是理论推测）：TradingView 的官方 embed-widget 脚本不是把 iframe
 * append 进 `__widget` 子节点里，而是直接用 outerHTML 替换整个 `__widget` div——那个节点
 * 用完就不在了。如果这层结构是 React 通过 ref 管理的 JSX 节点，React 后续任何一次
 * reconcile/卸载都会去操作一个已经被外部脚本换掉的"幽灵节点"，触发
 * `NotFoundError: Failed to execute 'removeChild' on 'Node'`。
 * 解法：这一整棵子树都不进 JSX，只用 DOM API 构建/清理，React 侧永远只看见一个空 div。
 */
export function mountIframeWidgetScript(
  outerEl: HTMLElement,
  scriptSrc: string,
  config: Record<string, unknown>,
  copyrightLabel: string,
  onLoad: () => void,
  onError: () => void,
): () => void {
  outerEl.replaceChildren()

  const container = document.createElement('div')
  container.className = 'tradingview-widget-container'
  container.style.height = '100%'

  const widgetHost = document.createElement('div')
  widgetHost.className = 'tradingview-widget-container__widget'
  container.appendChild(widgetHost)

  // 品牌链接：纯 DOM 构建（不进 JSX/CSS Module），内联最小可读样式。
  const copyright = document.createElement('div')
  copyright.className = 'tradingview-widget-copyright'
  copyright.style.cssText = 'font-size:11px;line-height:1.4;padding:2px 4px;text-align:right;opacity:0.7;'
  const link = document.createElement('a')
  link.href = 'https://www.tradingview.com/'
  link.rel = 'noopener nofollow'
  link.target = '_blank'
  link.style.cssText = 'color:inherit;text-decoration:none;'
  const span = document.createElement('span')
  span.textContent = `${copyrightLabel} · 由 TradingView 提供`
  link.appendChild(span)
  copyright.appendChild(link)
  container.appendChild(copyright)

  // 用 addEventListener('load', ...) 只能确认「脚本文件下载并执行完毕」，TradingView 没有提供
  // "内部数据已渲染完成" 的回调（FAQ 调查证实：没有可查询/回调的数据 API）——所以 onLoad 语义
  // 是"已提交给 TradingView 加载"，UI 侧不得据此宣称数据已到达，只能标注为"外部内容"。
  const script = document.createElement('script')
  script.src = scriptSrc
  script.async = true
  script.text = JSON.stringify(config)
  script.addEventListener('load', onLoad)
  script.addEventListener('error', onError)
  container.appendChild(script)

  outerEl.appendChild(container)

  return () => {
    script.removeEventListener('load', onLoad)
    script.removeEventListener('error', onError)
    outerEl.replaceChildren()
  }
}

// Web Component 形态的模块脚本按 src 去重——同一 <tv-xxx> 自定义元素只允许 define 一次，
// 重复插入相同 <script type=module> 会触发浏览器对 customElements.define 的重复注册报错。
const wcScriptPromises = new Map<string, Promise<void>>()

/** 加载并等待某个 TradingView Web Component 自定义元素 define 完成；多个面板实例共享同一份 Promise。 */
export function ensureWebComponentDefined(tagName: string, scriptSrc: string): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('ensureWebComponentDefined called during SSR'))
  }
  if (typeof customElements !== 'undefined' && customElements.get(tagName)) {
    return Promise.resolve()
  }
  const cached = wcScriptPromises.get(scriptSrc)
  if (cached) return cached

  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.type = 'module'
    script.src = scriptSrc
    script.addEventListener('load', () => {
      customElements.whenDefined(tagName).then(
        () => resolve(),
        reject,
      )
    })
    script.addEventListener('error', () => {
      wcScriptPromises.delete(scriptSrc) // 加载失败允许下次重试（例如网络恢复后点"重试"）
      script.remove() // 失败的 script 标签本身不再有用，移除后重试才会拿到一份干净的新标签
      reject(new Error(`failed to load TradingView web component script: ${scriptSrc}`))
    })
    document.head.appendChild(script)
  })
  wcScriptPromises.set(scriptSrc, promise)
  return promise
}

/** 仅测试用：清空已加载脚本的去重缓存，避免用例之间互相污染。 */
export function __resetWebComponentScriptCacheForTests(): void {
  wcScriptPromises.clear()
}
