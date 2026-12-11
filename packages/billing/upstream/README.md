# katana-billing

大模型调用的计量与预算内核。调用之前问它「能不能调」，调完把实际用量交给它结算。钱用整数微美元（µUSD），全程不用浮点。

它只管算账和判门：不碰网络、不读写文件、不读时钟。时间由宿主传入；每次状态变化交回事件，宿主存下来，重启时 `Engine::replay` 重放恢复。

## 不做

积分、套餐、支付、账号。钱就是美元。

## 规矩：先占后结

- `begin`：先找出管到这次调用的预算（`*` 或同名调用方）。模型不在价目表、或缺输入/输出单价（没价）：有预算管到就拒（`UnknownModel` / `Unpriced`）；没有预算管到就放行，价为空、占用 0。有价时按快照单价算占用上界（输入上界 × 输入侧最高单价 + min(max_output, 模型 max_output) × 输出单价），对每个管到的预算检查「已结算 + 在途 + 本次 ≤ 上限」，拒绝时写明哪个预算、差多少。同一个调用键再 `begin` 返回原记录，不重复占。
- `settle`：按快照单价算实际费用，计入已结算，释放占用。实际费用超过占用时照实记并追加 overrun 事件，不截断。重复 `settle` 不重复记。没有价的调用记 token、不记费用，状态是 `settled_unpriced`（不是 0 元），账单行的 `unpriced` 计这样的次数，没价的调用被 `abandon` 或 `reconcile` 记成 unknown 时也计（账单写「未定价」，不写 $0）；预算是后来设的，之前的未定价调用不回溯，之后再定价，已发生的调用仍按发生时的快照。
- `release`：上游明确拒绝、没产生用量，释放占用，费用 0。
- `abandon(key, now)`：宿主知道调用已经结束却拿不到最终用量（流中断、用户点停止），立刻按占用额记成已花费并标 unknown，不等 `reconcile`。
- `reconcile(now, ttl)`：超过 ttl 还没结算的在途调用，按占用额记成已花费并标 unknown。宁可多算，不让账漏掉；之后晚到的 `settle` 不再改账。
- `budget_status(now)`（wasm 出口 `kb_budget_status`，另给所有在途占用合计 `in_flight_total`）：每个预算在 now 所在窗口里的已结算与在途。
- 预算周期（日、月）按宿主给的时区偏移切；一次调用归属它开始时所在的窗口。

用量归一成五个互斥的桶：input、output、cache_read、cache_write（5 分钟）、cache_write_1h。`Usage::from_value` 认 TanStack AI `TokenUsage`（主要形状）、Anthropic Messages、OpenAI Chat Completions、OpenAI Responses、Ollama，认不出或数据自相矛盾（例如缓存读超过总输入）返回错误，不猜不夹。

价目表每个模型五个单价（每百万 token 的 µUSD）加 `max_output`。输入、输出单价必须给，缺一个就算没价。缓存单价缺了按各家都不会超过的上界补：缓存读取取输入价；5 分钟写取 1.25 倍输入价；1 小时写取 1.6 倍 5 分钟写（Anthropic 1 小时写 2 倍、5 分钟写 1.25 倍输入价，别家没有写入加价）。

## 事件账本的版本

账本第一条是 `{"type":"ledger","version":1}`（`FORMAT_VERSION`）。`replay` 先看版本：不认识报 `unsupported_version`；缺头、内容坏了或事件对不上报 `corrupt`；参数不对是 `invalid`。wasm 出口失败时 JSON 里带 `kind`，宿主据此走恢复流程，不要把坏账本当空账。空账本重放得到空引擎，`replay` 的结果带内核当前的 `version`，宿主用它写新账本的头。

## 性质

- 只要每次结算的用量不超过 begin 给的上界，任何预算的已结算 + 在途永不超过上限，也不会出现 overrun。
- 每次调用：占用 = 结算费用 + 释放额（unknown 时结算费用 = 占用）。
- 在途占用总和 = 所有未结算调用的占用之和。
- `begin`、`settle`、`release` 重复调用幂等。
- `replay(全部事件)` 得到的状态与逐条执行完全相同。
- 没有预算管到时，没价的模型照常放行：占用 0、不计费；有预算管到时必拒，且不留下占用。有价时的占用与判门与没价这条无关。
- 没价的调用不论怎么收尾（结算、abandon、reconcile），账单行都计入 `unpriced`，费用不计；`release` 的不进账单。
- `abandon` 后在途为 0、已结算增加整份占用，重放得到同样的状态。
- 费用对 token 数和单价单调，越界返回错误而不是 panic。

## 构建

```
cargo test
cargo clippy --all-targets -- -D warnings
cargo build --target wasm32-unknown-unknown --profile wasm
bun tests/smoke.js
```

WebAssembly 出口（`kb_*`，JSON 进 JSON 出，指针加长度）见 `src/wasm.rs`。

MIT 许可。
