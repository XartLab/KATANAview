# Pine 策略怎么补「换一段再验」而不动回测引擎

- **想解决什么：** J14 第 3 步参数地图选好参数后，Pine 策略无法像内置脚本一样并排做样本外验证（#3990）
- **试了什么：** 先看复用 `OptimizeView`/`ProofView`，发现其底层强依赖后端 `research.backtest`，Pine 路径没有 `run.request`
- **前后实测：** 改走前端 `loadSpanBars` + `rerunPine` + 复用 `proof-model`/`ProofSides`/`CompareCurves`，零引擎改动即可并排验前一段历史
- **留还是弃：** 弃后端优化入口，留前端 Pine 样本外折叠区
- **下次别再：** 不要把 Pine 样本外验证硬塞进只认 `research.backtest` 的 `OptimizeView`。
