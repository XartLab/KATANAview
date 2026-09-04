- source_spec: `_bmad-output/implementation-artifacts/spec-deepen-panel-shell-tape.md`
  summary: 补充 PanelContainer Base UI 菜单的真实消费者路径测试并统一 disabled/键盘/portal 行为
  evidence: 相关菜单迁移来自当前规格基线之前的提交；本轮仅深化 PanelShell 与 Tape，未修改 PanelContainer，但审查发现 dashboard 级 add/move/split/keyboard/focus 路径仍缺测试，Base UI 的 data-disabled 样式也未覆盖。
- source_spec: `_bmad-output/implementation-artifacts/spec-deepen-panel-shell-tape.md`
  summary: 统一实时成交 eventTime 去重、ID、混合精度汇总和 L2 stale 数据语义
  evidence: 这些问题位于既有 orderflow-live/orderflow-data/use-binance-l2 路径，属于实时适配器与数据模型范围；本轮 Tape 只消费既有状态，未修改这些路径。
- source_spec: `_bmad-output/implementation-artifacts/spec-deepen-panel-shell-tape.md`
  summary: 建立 PanelContainer 与 Tape 的浏览器视觉回归和长时 soak 门禁
  evidence: 当前仓库缺少可提交的真实截图/30 分钟 soak 证据；本轮已完成 DOM 烟测与确定性组件测试，但未扩展全局视觉基建。
- source_spec: `_bmad-output/implementation-artifacts/spec-adopt-turborepo.md`
  summary: 补充面板发现、保存视图、绘图、回放、DOM 信号和深度更新路径的行为测试
  evidence: 本次 Turborepo 接入审查发现这些功能改动来自既有工作区变更，不属于本规格的任务编排范围；相关行为覆盖应由各自功能规格处理。
