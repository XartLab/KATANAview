# Implement advisory.productization-review in Code Intel

Type: task
Status: open
Blocked by: 02

## Question

在 Code Intel 原子运行时稳定后，如何用现有 envelope、Snapshot Identity、Artifact Ref、Effect Boundary 和 transactional publication 实现独立 Productization Advisory Atom？

## External gate

- Code Intel A00–A05 capability runtime、contract tests 和 publication seam 已合入稳定基线。
- 当前 `codex/code-intel-atomic-model` dirty worktree 不再被并行工作线占用，或为本票创建独立 canonical worktree。

## Acceptance

- 不修改 capability envelope v1；领域字段存在独立 payload schema。
- deterministic core 不依赖 LLM，effect 仅 `repo_read + local_write`。
- 网络模型实现是独立 `external_nondeterministic + network` provider。
- 通过 coherence、golden parity、provider unavailable、no-auto-commit 和 publication tests。
- 输出 `productization-assessment.json/.md`，并保留 fact/hypothesis/decision gap 边界。

## Answer


## Comments

