# Run provenance-bound multi-model adversarial jury

Type: research
Status: open
Blocked by: 02, 03

## Question

如何让 Codex、Claude Code、ChatGPT/Liner 分别从工程事实、参考产品和操作者风险做独立反证，又保证它们的输出只进入 hypothesis/review，不污染产品承诺与任务状态？

## Acceptance

- 三个 reviewer 使用相同 snapshot 和产品意图，各自保存 provider/model/config provenance。
- 输出区分 fact citation、hypothesis、decision gap 和 rejected claim。
- provider 不可用时 assessment 保持可运行且 readiness 不误升。
- 只有 domain oracle 接受的结论才能进入 ADR、UX ledger 或 OpenSpec。

## Answer


## Comments

