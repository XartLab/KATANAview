# Productization Readiness / Fleet Pilot

Status: active
Label: wayfinder:map

## Destination

以 KATANAview 证明一条完整、可复制的产品级开发管线：Code Intel 基于已批准产品意图主动发现商业化盲点，输出非权威建议；OpenSpec 批准具体 change；Codex 与 5090 Claude Code 在隔离 worktree 中执行；Git、测试和运行证据证明完成。

## Authority

- 本目录只拥有 productization pilot 的 mutable task state。
- ATAS / TradingView 承诺 program 的任务状态仍在 `../atas-tradingview-parity/`，本 effort 不复制其产品任务。
- 产品决策在 `CONTEXT.md`、ADR 和 UX ledger；已批准 change 在 OpenSpec。
- Gitea 是 canonical code remote；GitHub、Linear 仅投影，除非以后明确迁移 authority。
- Code Intel 当前 active atomic-model worktree 已被其他工作线占用，本 effort 在其稳定前只准备 consumer contract 和 fixture。

## Decisions so far

- [01 Freeze pilot contracts](issues/01-freeze-pilot-contracts.md) — 已确定 Productization Readiness Method、CQFRM、两份 JSON Schema、舰队 dispatch/receipt 协议。
- Productization assessment 是 Advisory Atom，不进入 Hospital 核心 modality，不自动创建需求或计划。
- LLM 只生成带 provenance 的 hypothesis；事实必须来自可验证证据，产品决定必须由权威接受。
- 首个 release-blocking finding 是 TradingView mock broker 绕过主应用 RiskGate 的执行权威碰撞。
- 首个纵向产品验收是 `A-001：隔离的 Replay Account 限价单完整旅程`，对应 ATAS program issue 05。

## Frontier

- [02 Build deterministic KATANA fixture](issues/02-build-katana-fixture.md)

## Dependency graph

```text
01 contracts (resolved)
  └─ 02 KATANA deterministic fixture
       ├─ 03 Code Intel advisory atom
       │    ├─ 04 facade + recommender handoffs
       │    └─ 06 fleet readiness + dispatch context
       └─ 05 multi-model adversarial jury

04 + 05 + 06
  └─ 07 run A-001 end-to-end pilot
```

## Stop conditions

- Atom 输出可重建，provider 不可用时不误报 ready。
- hypothesis 不能变成 `proven` coverage 或 committed plan。
- KATANA fixture 稳定捕获执行绕行、状态碰撞、旅程/性能/发布/许可缺口。
- 5090 派发从固定 base SHA 到 receipt、验证和合入全链路可审计。
- A-001 通过全部机器证据、多模型反证和 domain oracle 评审。
