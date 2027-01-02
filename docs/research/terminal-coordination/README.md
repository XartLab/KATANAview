# KATANAview 终端分布式一致性与最小统一联动内核研究

本目录包含面向 `XartLab/KATANAview`（冻结快照 `origin/main` `5767b37d2`）五条跨面板联动线（L1–L5）的论文级实证研究、预注册协议、严格同构的 TLA+ 形式化规格、可复现实验脚本、原始数据与矢量/光栅图表。本目录仅包含研究文档与脚本，**不修改任何产品源码**。

## 目录索引

- [`preregistration.md`](preregistration.md)：研究问题（RQ1–RQ5）、可证伪假设（H1–H5）、七条不变量（I1–I7）、对比基线与蒙特卡洛判定标准的锁定预注册文件。
- [`paper.md`](paper.md)：完整研究论文（摘要、预注册与偏离披露、源码因果拓扑、解耦形式化模型与反例锚定、FINOS FDC3 3.0 / ATAS X / TradingView 对照、最小统一联动内核 MUCK 与留一法消融、30 文件碎片化盘点与 3×3 联合敏感性、局限性、按预期收益排序的「产品要怎么改」路线图，以及附录 C 独立对抗性审稿意见与逐条答复）。
- `models/`：与显式状态检查器严格 1:1 同构的 PascalCase TLA+ 规格及配置文件：
  - [`models/AsIsTerminal.tla`](models/AsIsTerminal.tla) / [`models/AsIsTerminal.cfg`](models/AsIsTerminal.cfg)
  - [`models/UnifiedKernel.tla`](models/UnifiedKernel.tla) / [`models/UnifiedKernel.cfg`](models/UnifiedKernel.cfg)
- `scripts/`：可复现实验脚本（全部含 `AGPL-3.0-only` SPDX 头）：
  - [`scripts/extract_coordination_census.py`](scripts/extract_coordination_census.py)：全仓联动原语扫描、30 文件统一 SLOC 盘点、3×3 联合敏感性矩阵与 P0–P5 非重叠预算。
  - [`scripts/model_checker.py`](scripts/model_checker.py)：环境-协议解耦的显式状态 BFS 检查器（与 `.tla` 1:1 同构）。
  - [`scripts/run_ablations.py`](scripts/run_ablations.py)：真实 FIFO 乱序与统一网络重复投递的双套件（`L=40` 预注册 + `L=10` 非饱和探索）蒙特卡洛留一法消融。
  - [`scripts/generate_figures.py`](scripts/generate_figures.py)：三组论文图表生成器（PNG + SVG）。
- `data/`：实验固化 JSON 输出（`census-results.json`、`model-check-results.json`、`ablation-results.json`）。
- `assets/`：论文配图（`causal-topology.{png,svg}`、`ablation-violation-rates.{png,svg}`、`fragmentation-consolidation.{png,svg}`）。

## 一键复现

```bash
python3 docs/research/terminal-coordination/scripts/extract_coordination_census.py
python3 docs/research/terminal-coordination/scripts/model_checker.py
python3 docs/research/terminal-coordination/scripts/run_ablations.py
python3 docs/research/terminal-coordination/scripts/generate_figures.py
```
