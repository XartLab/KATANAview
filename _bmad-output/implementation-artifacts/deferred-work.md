- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 明确 kline-orderbook-chart npm 包与本地 dist 的唯一权威来源、许可证和可复现构建流程。
  evidence: 根依赖与 `kline-orderbook-chart-dist/` 同时存在；dist 头部引用未随目录提供的 LICENSE，且压缩产物没有同目录源码或构建说明。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 忽略并清理仓库中的 Python `__pycache__` 与字节码生成物。
  evidence: `.agents/skills/*/scripts/__pycache__` 和 `migration/baseline/__pycache__` 出现在工作树，属于解释器相关生成文件。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 为 Advanced Elicitation catalog 和 CLI 增加完整输入校验与失败契约。
  evidence: `pick_methods.py` 当前接受缺字段、空名称、重复名称/编号、负随机数以及部分 show 命中，可能产生歧义或静默不完整输出。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 消除 Advanced Elicitation 菜单序号与 catalog ID 歧义并持久跟踪 reshuffle 排除集合。
  evidence: 菜单显示 1–5，但 `show` 同时接受 catalog 持久编号；重复 reshuffle 没有会话级已展示集合契约。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 将公开逐步思维链的方法文案改为可披露的简洁依据、假设与结论。
  evidence: `methods.csv` 的 Chain-of-Thought Scaffolding 和 Explain Reasoning 要求暴露逐步内部推理，不适合作为通用代理方法契约。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 增加原生 Golden Slice 五个面板真实挂载的 Shell 级测试。
  evidence: 现有测试覆盖注册表和 fixture，但未构造 Shell 并断言 Dock 中精确挂载 Watchlist、Chart、Order Book、Tape、Footprint。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 增加 Shell 关闭时 Workspace 持久化的生命周期测试。
  evidence: 现有 round-trip 测试直接调用 store.save/load，没有覆盖 `Drop for Shell` 保存当前工作区状态的真实边界。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 把原生 GO surface 实现为可输入任意 bare symbol 的真实控件并覆盖端到端路由。
  evidence: 当前 `shell-go` 点击路径固定提交 AAPL，领域 helper 测试无法证明用户能够输入 MSFT 等任意标的。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 为 kline demo WebSocket 帧到图表桥接增加可执行协议测试。
  evidence: server 发送 history/kline/trade/heatmap/oi，客户端直接分派到图表，但 demo 无测试脚本或协议契约测试。
- source_spec: `_bmad-output/implementation-artifacts/spec-nextjs-tanstack-react-suite.md`
  summary: 为 BMad 多层 customization 结构合并增加边界测试。
  evidence: `config_utils.py` 实现数组追加、按 code/id 替换与递归合并，但缺少覆盖 default/team/user 组合的调用边界测试。
