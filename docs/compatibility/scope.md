# Compatibility Spec · Scope

> 冻结时间：2026-09-02（deep-research 后）。本目录是 TapeDelta `kline-orderbook-chart`
> clean-room 复刻的可复查规格。**这不是对上游闭源实现的还原声明，而是本项目自己行为的冻结契约。**
> 交叉参考：`docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md`（UX 验收门）。

## 目标

把 TapeDelta `kline-orderbook-chart`（v1.6.2，2026-08-29 发布，45 个版本）的 **Web 功能面**
以 clean-room 方式重写为 KATANAview 面板。行为以公开 API 契约、文档、公开 demo 为参考；
**不读取、不反编译闭源 wasm/js 二进制**；`index.d.ts` 仅作 API 面参考。

## 四引擎 + 功能面（对应实现面板）

| 引擎（上游概念） | 实现 | 功能 |
|---|---|---|
| Chart | `@katana/ofc` + orderflow-chart 面板 | Candlestick 描边、订单簿热图、Footprint（BidAsk/Delta/Volume）、POC、imbalance、VRPOC、大单气泡、VWAP/现价、十字光标、绘图、Replay、touch/pinch |
| DOM Ladder | order-book 面板 | 价格阶梯、深度/墙、信号行、GPU 背景 |
| Tick Stream | tick-stream 面板 | 逐笔带、微盘热图、VWAP 摘要、大单标记 |
| Depth Profile | depth-profile 面板 | 累计 bid/ask 深度曲线、best 价、悬停十字标 |

扩展面板：liquidity-heatmap、liquidation-heatmap（数据绑定自有 `/api/aliquidation`）、
tpo-profile、footprint.tsx（lwc custom series）。

## Clean-room 边界（红线，恒生效）

1. **不复制/读取闭源二进制**：`kline-orderbook-chart-dist/` 下的 wasm/js 不是实现输入。
2. `index.d.ts` 只作为 **API 面参考**（setHeatmap/OrderbookBridge/startDrawing 等签名），不做实现依据。
3. **不复制 demo 里的 license token**；上游许可证禁 reverse-engineer / 分发。
4. **清算数据不前端直连 Binance WS**，必须绑定自有 API（`/api/aliquidation`）。
5. **Web only**：不碰 `crates/`。
6. **不新增 npm 依赖**。

## 轮子决策（deep-research 结论，2026-09）

| 面 | 轮子 | 裁决依据 |
|---|---|---|
| 主价格图 | lightweight-charts@5.2.0（已持） | v5 无订单流原生类型，订单流只能走 plugin/primitive —— 我们正是 adapter+primitive |
| 基础 footprint | lightweight-orderflow-charts@0.2.0（已持，MIT） | 覆盖足迹阶梯/量足迹/量分布/POC/imbalance；**不含**订单簿热图/DOM ladder/深度曲线/回放/touch/GPU |
| WebGPU 底层 | vgpu@0.3.1（已持） | 热图 GPU 加速（带强制回退，见 heatmap.md） |
| 其余（订单簿热图/GPU 足迹/深度对账/TPO/清算等） | **自研 @katana/ofc + 面板** | 外部库无覆盖，必须自研 |

## 版本快照（一律视为 2026-09 快照）

- TapeDelta `kline-orderbook-chart`：**1.6.2**（2026-08-29）；0.x 因 license 校验缺陷被 deprecate。
- lightweight-charts：**5.2.1**（npm latest；仓库持 5.2.0）。
- lightweight-orderflow-charts：**0.2.0**（2026-05-26，MIT，young：2026-04 起步、~12 stars、依赖 marked）。
- klinecharts：10.0.3（仅参考，不采用）。
