# Domain Docs

KATANAview 使用 single-context 领域文档布局。

## Before work

开始规划或编码前按顺序读取：

1. 根目录 `CONTEXT.md`
2. 与当前改动相关的 `docs/adr/`
3. 涉及 UX 或订单流时读取 `docs/ux/README.md` 指定的资料
4. 涉及任务状态时读取 `docs/agents/issue-tracker.md`
5. 涉及现状判断时运行 Code Intel Pipeline，并读取最新 `summary.md`、`hospital.md`、`understanding.md`

使用 `CONTEXT.md` 的规范词汇。若需要的概念不存在，应记录领域缺口，不得创建同义词体系。

Code Intel artifact 是当前代码事实的证据；领域文档和 ADR 是已确认语义与决策的权威。知识库或外部看板只能作为索引与投影。
