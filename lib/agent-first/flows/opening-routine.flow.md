---
{
  "title": "开盘例程",
  "status": "todo",
  "priority": "high"
}
---

# 开盘例程

本文件的 frontmatter 使用 JSON（YAML 1.2 子集），由 `declaration.ts` 的
`issueFrontmatterSchema` 校验。没有 `when`：只支持显式 CLI 运行，不启动调度器。

```sh
node scripts/agent-first/run-flow.mjs opening-routine --symbol 600519.SS
```

## 状态与后置断言

1. CLI 使用 `buildL0Snapshot` 建立锁定交易的 `FIXTURE PLAYBACK` 初始工作区，补入
   `feedConnection.lanes.dom.status = FIXTURE`，PUT `/api/workspace/state`。
   `state.bootstrap` 是 CLI 引导，不是 L1 动词；其 revision 和来源写入运行证据步骤的 `ref`。
2. `workspace.create({ name, templateId })`：选择 orderflow 家族中同时含 orderbook/tape 的模板。
   新工作区出现在 `workspace.list`，面板类型多重集等于模板清单。
3. `workspace.switch(W)`：`activeWorkspaceId === W`。
4. `group.setSymbol(W, A, instrument)`：A 组为规范代码；组内实例共享该组品种真源。
5. `panel.open(W, c, orderbook)`，再 `panel.open(W, c, tape)`：
   每次新实例加入容器末尾并激活。
6. 两次 `panel.setGroup(instanceId, A)`：两个新实例的 `linkGroup === A`。
7. 轮询 `state.snapshot(W)`，只有 DOM lane 为 `LIVE` 或 `FIXTURE` 才继续；超时进入 `failed`。
8. `evidence.capture(W, snapshot)`：返回服务端会话签名，`ref` 含捕获前快照 SHA-256、
   工作区 id 与证据提交 revision；重新读取快照验证已追加记录，然后进入 `done`。

每步前后都读 `state.snapshot`；状态机仅保留寻址 id 和运行回执，不以 context 代替 L0 真源。
工具错误与后置断言失败直接进入 `failed`，不重试、不捕获成功证据。

## 证据与运行边界

成功时写入 `data/evidence/<runId>.json`，结构由 `flowRunEvidenceSchema` 校验：
`evidence` 复用 L0 的运行证据 schema，另含捕获前完整快照及逐步回执以便独立重算哈希。
`signedBy` 是可信服务端会话归属，不是密码学签名。此处只证明 fixture 控制链，不证明实盘行情可用。

默认地址为 `http://127.0.0.1:3000`，`--base-url` 仅接受本机 HTTP 地址。
引导会替换目标服务的工作区状态，只应指向专用验证服务或空的演示状态库。
可用 `KATANA_WORKSPACE_DB` 为 Next 进程指定隔离 sqlite 文件。
`--lane-status EMPTY --lane-timeout-ms 100` 验证失败路径；失败不生成证据文件。
CLI 使用仓内 TypeScript 编译器，需要支持 `registerHooks` 的 Node（本单验证 Node 26）。
