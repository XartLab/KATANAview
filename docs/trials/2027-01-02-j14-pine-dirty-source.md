# 交易定位到代码行时拿哪份源码判「脚本已改」

- **想解决什么：** 点最亏的一笔定位到下单行后，提示用户编辑器源码是否已偏离回测快照（#3990、#4004）
- **试了什么：** 先把编辑器文本直接跟 `report.pineScript.source` 比，实测每份带成本覆盖的策略都误报「脚本已改，行号仅供参考」
- **前后实测：** 改比 `layer.script` 后，真实 6 步走查（#4004）误报从 100% 降到 0%，真改源码立刻亮提示、撤销即消失
- **留还是弃：** 弃 `report.pineScript.source`，留 `layer.script`（#4004）
- **下次别再：** `backtestPine` 会用 `withPineCosts` 改写 `report.pineScript.source`，不能拿它当用户输入原稿。
