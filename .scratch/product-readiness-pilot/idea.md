# Idea File
> Status: DRAFT
> Created: 2026-07-13
> Source: KATANAview consumer pilot for Code Intel Pipeline

## Abstract

把“这是商业级产品，还缺哪些我们没有想到的问题”变成 Code Intel Pipeline 的可验证 Productization Readiness Advisory，而不是一次性的提示词、聊天结论或新任务系统。KATANAview 作为首个 fixture，验证承诺、关键旅程、状态权威、安全、失败恢复、性能、发布、许可和舰队协作是否形成完整证据闭环。

## Core Insight

代码健康不等于产品就绪；LLM 的想象也不等于产品事实。只有把已批准产品意图与 Engineering Evidence Set 显式连接，并严格分离 fact、hypothesis、decision gap 和 committed plan，才能既主动发现盲点，又不让模型擅自创造需求。

## Target Repo

- Path: `C:\Users\Administrator\Documents\Codex\2026-07-13\https-git-xart-top-claudeqwq-katanaview`
- Branch: current KATANAview working branch; implementation branch to be created per ticket
- Current state: KATANA consumer pilot is writable; `D:\projects\_tools\code-intel-pipeline` 的 `codex/code-intel-atomic-model` dirty worktree 正被其他工作线实时修改，本 effort 不写其核心文件

## Success Criteria

- [x] Doctor passes for KATANAview and current Code Intel environment.
- [x] Pipeline emits `summary.md`, `report.json`, and `understanding.md` for KATANAview.
- [x] Failure categories and current hospital evidence are explained.
- [x] A human can identify the first product blocker and next frontier action.
- [x] Product intent、assessment、fleet dispatch 和 receipt contract 已版本化。
- [ ] `advisory.productization-review` 以 Capability Atom 运行并通过 contract/parity tests。
- [ ] KATANA golden fixture 能稳定识别 Execution Gateway 绕行、状态碰撞和缺失浏览器/发布证据。
- [ ] `A-001` 纵向旅程通过并形成可复制的商业级 acceptance template。
- [ ] 5090 Claude Code 完成一次受限、隔离、可审计的 fleet dispatch 闭环。

## Constraints

- Do not add dependencies without explicit approval.
- Do not rewrite unrelated code.
- Keep generated artifacts out of source control unless intentionally promoted.
- 不修改 Code Intel 正在占用的 dirty worktree；Atom 实现等待 A00–A05 原子运行时稳定。
- 不把 Hospital health score 与产品就绪建议混为同一 verdict。
- 不自动写 Linear、GitHub Workspace/Project 或 OpenSpec。
- `.scratch/` 继续是 KATANA mutable task authority。

## Open Questions

1. Code Intel atomic runtime 何时提供稳定的多 capability dispatch 和 Artifact Ref publication seam？
2. KATANA 的商业发布政策由哪些明确阈值把 advisory finding 提升为 release blocker？
3. GitHub 私有镜像与 Gitea canonical remote 的单向同步由谁、在什么 gate 后维护？

## Implementation Notes

- 方法与当前 finding 见 `docs/PRODUCTIZATION_READINESS.md`。
- 舰队控制面见 `docs/FLEET_COLLABORATION.md`。
- 先完成 issue 02 的 deterministic KATANA fixture；不要在 Code Intel monolithic PowerShell runner 中追加第二套算法。
- Code Intel 基础稳定后新增独立 schema、method card、fixtures 和 contract tests，再注册 `advisory.productization-review`。
- 推荐顺序：doctor → lite → normal → summary/hospital/understanding → productization assessment → approved handoff → OpenSpec → isolated fleet dispatch → verification。
