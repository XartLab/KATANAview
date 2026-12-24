# 量化研究与策略运行

[#3082](https://github.com/XartLab/KATANAview/issues/3082) 的结构设计。按 [工作区](../../product/ard/01-workspace.md)、[研究](../../product/ard/04-research.md)、[执行](../../product/ard/05-execution.md) 和 [复盘](../../product/ard/07-review.md) 四份 ARD 验收。

## 实施顺序

1. 研究区保留脚本编辑器，主图下方显示真实历史数据的回测结果。记录品种、周期、策略版本与成本假设。
2. 交接只携带参数草稿。目标工作区核对引擎支持的合约、策略与模拟账户，交易员确认后才创建实例。研究工作区不提交委托。
3. 运行区用同一套停靠引擎。图表与实例联动，账户和系统日志保留独立视角。持仓、订单、成交和审计按实例归属过滤。无原始价格时不估算滑点。
4. 在本机用 UTA 行情和隔离模拟引擎验证一笔完整交易，核对订单号、成交、平仓和停止后的状态。已有实例和工作区保持原样。

## 结构来源

[需求](requirements.md) 和 [LikeC4 模型](structure/workspaces.c4) 按 [SSoT](https://github.com/mouriya-s-lab/SSoT) 管理。浏览器中的四个组件表达功能边界，复用现有面板与台账。箭头表示请求发起方。行情、模拟撮合与回测结果分别有自己的来源，回测与实时模拟的成交不共用账本。

从仓库根目录运行以下命令可重建三张图。

```sh
ssot gen docs/architecture/quant
ssot check docs/architecture/quant --scope index
ssot render docs/architecture/quant
```
