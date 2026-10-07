# 测试

- **先补测试再改行为。** 交付前 `pnpm test`、`pnpm typecheck`、`pnpm build` 都要过；动了图表再跑 `pnpm test:e2e`。
- **结构检查**（`pnpm lint:structure`，`pnpm test` 会先跑）：命名、组件文件与组件同名、依赖方向。规则改动要单独提交、写明理由。
- **单元测试**（Vitest，Node）：面板契约（设置、列、工具条、模板）、工作区模型、控制器、Agent 接口、市场包解析都直接测；
  组件用 `react-dom/server` 渲染成字符串测结构（例：`src/ui/Toggle.test.tsx`）。
- **图表的浏览器测试**见 [图表的测试](../../packages/chart/docs/contributing/testing.md)。
- **测试要能分辨对错**：新加的测试临时把对应功能关掉，确认它会失败。
- **测试数据**用模拟市场并固定时间（`createSimFeed` 的时钟可注入；K 线、逐笔、盘口都是时间的纯函数），不依赖网络；产品里不画任何样本数据。
  图表包自己的浏览器测试仍用它录下的 K 线（见图表的测试）。
- **真的验证过才说做完**：界面改动要在浏览器里跑一遍（`VITE_SIM_MARKET=on pnpm build` 打包，用 `vite preview` 起服务，
  连上「模拟行情」、选品种、看图），看过截图、控制台与网络没有报错、axe 没有新违规，才算完成；不能只凭单测通过就说界面没问题。

## 浏览器里验证用什么

不自己写验证脚本，用现成工具；工具缺的能力回 [design-pipeline](https://github.com/2233admin/design-pipeline) 补。

| 要确认的 | 工具 |
|---|---|
| 边改边看：打开、点、看结构、截图、跟改之前比 | [agent-browser](https://github.com/vercel-labs/agent-browser)（开发依赖） |
| 交付的证据：截图、DOM、控制台与未捕获异常、网络、axe、Web Vitals、trace，带哈希回执 | design-pipeline `evidence capture` + agent-browser 适配器 |
| 为什么慢、哪儿泄漏 | [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp)（`npx chrome-devtools`，不装进项目） |
| 图表的尺寸、交互、截图基线 | `@playwright/test`，见 [图表的测试](../../packages/chart/docs/contributing/testing.md) |

```bash
AB="node node_modules/agent-browser/bin/agent-browser.js"   # 找不到浏览器时加 --executable-path <chrome>
$AB open http://localhost:4173/
$AB set viewport 1440 900 2      # 第三个数是缩放
$AB screenshot ./.scratchpad/shot.png   # 以 . 开头的路径要写 ./，不然会被当成 CSS 选择器
$AB console                      # 未捕获异常看 errors；资源 404 只在 network requests 里
$AB network requests
$AB a11y                         # 内置 axe-core
$AB close
```

交付证据（`<design-pipeline>` 是 design-pipeline 仓库的路径；开发服务器加载慢，超时给到 120 秒）：

```bash
node <design-pipeline>/skill/scripts/designer-pipeline.cjs evidence capture --project-root . \
  --adapter-path <design-pipeline>/skill/adapters/agent-browser.cjs \
  --agent-browser node_modules/agent-browser/bin/agent-browser.js --chrome <chrome> \
  --output-root .scratchpad/evidence/<名字> --url http://localhost:4173/ --width 1440 --height 900 --timeout-ms 120000 --json
```

agent-browser 0.38.2 的 `mouse wheel` 不管鼠标在哪，总在 (0, 0) 发（落到顶栏上）。要在某个面板上滚轮，在页面里派发：
`$AB eval "document.elementFromPoint(x, y).dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: x, clientY: y, bubbles: true, cancelable: true }))"`。

云端没有显卡，浏览器的 WebGL2 是软件渲染（SwiftShader）：热力图画得对，但帧率只有每秒几帧、拖分隔条时 GPU 画面会落后文字层，
这些数字不算数。帧率与对齐要在有显卡的机器上量（au-5090）。

## 画图 Worker 的延迟

开发服务器与 `VITE_SIM_MARKET=on` 的构建里，`window.katanaPaint.stats(reset)` 返回画图 Worker 里量的毫秒数：
每种面板「标脏到画完」的延迟（`dom`、`tape`、`heatmap`）、画一次的耗时（`dom.draw` 这类）、共用 GPU 舞台画一次的耗时（`stage`）、
帧间隔（`frame`；空闲时不出帧，两帧隔得长只说明中间没东西要画）。
量主线程卡顿时的表现：先放一个市场深度和一个磁带、接上模拟行情，在页面里制造卡顿再取样本：

```js
const jank = setInterval(() => { const t = performance.now(); while (performance.now() - t < 30) {} }, 100) // 每 100ms 忙 30ms
await window.katanaPaint.stats(true) // 清空
// 等十几秒
const samples = await window.katanaPaint.stats(true) // { dom: [...], tape: [...] }
clearInterval(jank)
```

2026-10-07（#30）的数字：卡顿时市场深度 p95 3.7ms、磁带 p95 7ms，跟不卡时一样。

2026-10-07（#32）热力图，au-5090 的 Chrome，2149×1071 @1.75，模拟行情：

| 同开几个 | 每个画一次 p50 / p95 | 舞台画一次 p50 / p95 | 帧间隔 p50 / p95 |
|---:|---:|---:|---:|
| 1 | 1.5 / 2.5ms | 0.2 / 0.3ms | — |
| 4 | 0.4 / 0.8ms | 0.3 / 0.4ms | — |
| 12（一直在重画） | 0.6 / 1.0ms | 0.9 / 1.3ms | 16.7 / 17.7ms |

1 个时主线程每 100ms 忙 30ms，「标脏到画完」p95 是 5.1ms，跟不忙时一样。
