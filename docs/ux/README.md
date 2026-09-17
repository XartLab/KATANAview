# docs/ux — 手感工程基建（issue #10 P0.5）

Operator-in-the-loop 的 UX 工程系统："采样→规格→token/preset→测试→锁定"。用户是
domain oracle，只给稀疏裁判输入，不是全职 QA。

## 文件清单

| 文件 | 用途 |
|---|---|
| `ATAS_CAPTURE_PROTOCOL.md` | 每 widget 采样模板 + 禁止行为规则（不问细节，走四选一回路） |
| `UX_DECISION_LEDGER.md` | 用户裁定台账——**裁过的事不再问**，唯一权威记录 |
| `TRADING_ROUTINE_LOG.md` | 用户每日盯盘摩擦原始记录（未必都是决策，但都值得留痕） |
| `ORDERFLOW_ACCEPTANCE_GATES.md` | 五道验收门（功能/视觉/交互/性能/用户锁定） |
| `ATAS_COMPATIBILITY_MATRIX.md` | 对标矩阵——一眼查某功能做/不做/预留 |
| `RENDERING_DOCTRINE.md` | 渲染分层守则（有轮子不自研，三层 + 统一渲染器接口） |
| `INTERACTION_MOTION_BASELINE.md` | **交互与动效基线（引用式）**——A 层图表手势取 lightweight-charts 源码常量 + 目标页实测，B 层壳层动效取 Material 3 档位；每个数字带出处，无出处不收（D-011） |
| `atas-capture/` | ATAS 官方文档抓取的逐面板参数表（原 `docs/atas-reference/`，已归并） |
| `tv-capture/`                   | TradingView 图表页 UX **公开文档基线**（顶栏/绘图栏/图表区/右侧栏 + 网站 vs Charting Library 矩阵 + KATANAview 差距矩阵 + 任务旅程视图）；未实机验证，Gaps/[secondary]/[INFERENCE] 均为未闭合项 |
| `TV_CAPTURE_PROTOCOL.md`        | TradingView 实机采集协议（按任务旅程、登录态附着、个人布局专项、输出位置）                                                                                                                      |

## 新会话/新 agent 开工前的检索顺序

1. 先查 `UX_DECISION_LEDGER.md`——这个问题是不是已经有人问过用户、用户已经裁定过
2. 手势/动效的数字先查 `INTERACTION_MOTION_BASELINE.md`——开源库源码或实测里已经有的，不要再设计一遍
3. 再查 `tv-capture/<surface>.md`（TradingView 是 D-010 的对齐基准）与 `atas-capture/<panel>.md`（订单流面板）——官方文档有没有给出参数/交互细节
4. 都没有才向用户要素材：TV 相关走 `TV_CAPTURE_PROTOCOL.md`，订单流面板走 `ATAS_CAPTURE_PROTOCOL.md`
5. 实现完，过 `ORDERFLOW_ACCEPTANCE_GATES.md` 五道门再报"done"
