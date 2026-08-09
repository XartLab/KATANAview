# Build deterministic KATANA productization fixture

Type: task
Status: open
Blocked by: 01

## Question

如何把 KATANA 当前产品意图、承诺、代码事实、测试和已知缺口变成稳定 golden fixture，使相同 snapshot 的 assessment 可重建并能在实现修复后准确变化？

## Acceptance

- 生成符合两个 pilot schema 的 intent 和 expected assessment fixture。
- 至少覆盖 `unmediated_execution_path`、`state_model_collision`、`schema_without_journey`、`browser_acceptance_missing`、`release_observability_missing` 和 `license_or_entitlement_unknown`。
- 证据引用到 path/symbol/test，不依赖绝对机器路径或生成时间。
- 缺少证据为 `unknown`，不能当作 pass；hypothesis 不能产生 `proven`。
- fixture 明确区分当前 working tree overlay 与 HEAD snapshot。

## Answer


## Comments

