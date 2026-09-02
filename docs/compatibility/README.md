# Compatibility Specs · TapeDelta clean-room 冻结

冻结对象：参考 TapeDelta 闭源 `kline-orderbook-chart`（~1.6.x）的功能面，重写为本项目自有实现。
**不得读取/复制其编译产物**（`kline-orderbook-chart-dist/` 下 wasm/js）；`index.d.ts` 仅作 API 面参考。

## 文档顺序（建议按此读）

1. [`scope.md`](scope.md) — 四个引擎簇 + 功能面范围、clean-room 红线、轮子决策、版本快照
2. [`api-contract.md`](api-contract.md) — 引擎适配器、面板契约、命名 enum、事件面、tooltip 约定
3. [`data-contract.md`](data-contract.md) — Kline/热图矩阵/footprint 批量/L2（含 U/u/pu 对账）/tick size
4. [`footprint.md`](footprint.md) — 三种显示模式、聚合、imbalance、LOD、增量累加
5. [`heatmap.md`](heatmap.md) — ring buffer 与侧保留、GPU+回退、调度、归一化
6. [`rendering-order.md`](rendering-order.md) — 帧调度、绘制顺序、回退画法
7. [`interaction-contract.md`](interaction-contract.md) — 指针/pinch/wheel、已知偏差、状态机
8. [`themes.md`](themes.md) — Colors iron rule、主题分离、热图 LUT
9. [`status.md`](status.md) — 差距→roadmap 表、已核对无差距项、验证基线
10. [`source-discrepancies.md`](source-discrepancies.md) — 上游公开资料自身的漂移/不一致

## 更新规则

- 任何后续轮次改动若触及上述契约，先改这里再动代码。
- 本目录内容以冻结快照为锚；偏差修正必须同步改对应文档并更新 `status.md`。
