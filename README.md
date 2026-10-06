# @katanaview/chart

KATANAview 的图表引擎：无头引擎 + Canvas 渲染 + 指标 + 数据源接口。功能对齐 TradingView（工程对标开源的 lightweight-charts 与 Vela），
操作手感与动效照 OpenMarket 实测参数。KATANAview 是 OpenAlice 的交易面板，本项目是 OpenAlice 衍生项目。

设计与工程规范见 [`docs/SPEC.md`](docs/SPEC.md)。

## 能做什么

- 13 种图型：蜡烛、空心、平均 K、美国线、按量变宽蜡烛、柱状、高低柱、线、带点线、阶梯线、HLC 面积、面积、基线。
- 常规 / 对数 / 百分比价格轴，可反转；多窗格副图；19 个内置指标。
- 非整数屏幕缩放下画布按物理像素开，文字和细线清楚；K 线圆角、柔边、影线居中（照 OpenMarket）。
- 拖动惯性、缩放与价格轴缓动、触控板与滚轮分开处理、手势中价格轴不抖、时间刻度平移时不换、回到最新按钮。
- 极值标注、价格轴最高 / 最低、现价线与倒计时、动量箭头、线类图脉冲。
- 坐标与范围接口、单击 / 双击事件、可画层（往图上加任何东西的唯一入口）、价格线。
- 照 TradingView Datafeed 的数据源接口，向左自动翻页补历史。

## 上手

```ts
import { createChart, attachDatafeed } from '@katanaview/chart'

const chart = createChart(document.getElementById('chart')!, { intervalMs: 60_000, timeZone: 'local' })

// 直接给数据……
chart.setData(bars)
chart.update(latestBar)

// ……或者接一个数据源（getBars 向左翻页 + subscribeBars 实时）
const feed = attachDatafeed(chart, myDatafeed, { symbol: 'BTCUSDT', interval: '1m', onStatus: console.log })

// 指标、价格线、事件
chart.setStudies([{ id: 'ema', type: 'ema' }, { id: 'rsi', type: 'rsi' }])
const order = chart.createPriceLine({ price: 85_000, color: '#4fa3ff', title: '委托', id: 'order-1' })
chart.subscribeClick((event) => console.log(event.time, event.price, event.hovered))

// 往图上画自己的东西
chart.attachPrimitive({
  draw(scope) {
    const y = scope.y(85_200) * scope.dpr
    scope.ctx.fillStyle = 'rgba(79,163,255,.15)'
    scope.ctx.fillRect(0, y, scope.width * scope.dpr, 20 * scope.dpr)
  },
})
```

引擎以 TypeScript 源码形式导出（`exports` 指向 `src/index.ts`），由使用方的打包工具（Vite 等）编译。

## 开发

```bash
pnpm install
pnpm test          # 单元测试（Vitest）
pnpm typecheck
pnpm e2e           # 浏览器测试（Playwright）：画布尺寸、截图对比、交互、接口
pnpm e2e:update    # 有意改了外观时重生成截图基线（在 Linux 上生成，逐张看过再提交）
```

浏览器测试的数据是从币安公开接口录下的 BTCUSDT 1 分钟真实行情（`e2e/fixtures/`），只用于测试。

## 许可

AGPL-3.0-only，附第 7(b) 条署名要求，见 [`NOTICE`](NOTICE) 与 [`LICENSE`](LICENSE)。
