# @katanaview/billing

大模型调用的计量与预算内核，编成 WebAssembly，加一个类型化的加载器。调用之前问它「能不能调」，调完把实际用量交给它结算。钱用整数微美元，全程不用浮点。
它不碰网络、文件、时钟；每次状态变化交回事件，宿主存下来、重启时重放。规矩（先占后结、失败即关、超时对账）与性质见 [upstream/README.md](upstream/README.md)；
KATANA 怎么用它见决策记录 [0062](../../docs/architecture/adr/0062-ai-call-metering-and-budgets.md) 与 `packages/service/src/billing/`。

## 来历与许可证

内核是我们自己的 Rust 库 katana-billing（XartLab，MIT），取自提交 `68fe55d`（2026-12-11）。`upstream/` 是它的源码原样（`src/`、`tests/`、`Cargo.toml`、`Cargo.lock`、`README.md`、`LICENSE`），
只少了 `tests/smoke.js`（bun 的冒烟脚本；同样的往返由 `src/index.test.ts` 用 vitest 跑）。这个包按 MIT 分发（[LICENSE](LICENSE)）。编进 wasm 的 Rust 依赖见仓库根目录的 `THIRD_PARTY_NOTICES.md`。

## 用

```ts
import { createBilling } from '@katanaview/billing'

const kernel = createBilling() // 不给字节就用内嵌的那份
kernel.loadCatalog({ revision: 1, models: { 'anthropic/claude-sonnet-5-5': { input: 2_000_000, output: 10_000_000, max_output: 128_000 } } })
const begun = kernel.begin({ key: 'k1', principal: 'ui', model: 'anthropic/claude-sonnet-5-5', input_bound: 20_000, max_output: 4096, now: Date.now() })
if (begun.value.status === 'granted') kernel.settle({ key: 'k1', raw_usage: tokenUsage, now: Date.now() })
// 每一步的 events 原样存下来；重启时 kernel.replay(全部事件)
```

出口（`upstream/src/wasm.rs`）：`kb_alloc`、`kb_free`、`kb_engine_new`、`kb_engine_drop`、`kb_load_catalog`、`kb_set_budgets`、`kb_replay`、`kb_begin`、`kb_settle`、`kb_release`、`kb_abandon`、`kb_budget_status`、`kb_reconcile`、`kb_statement`、`kb_out_ptr`、`kb_out_len`；
JSON 进 JSON 出，返回 0 成功、1 失败（失败时出参是 `{"error": ..., "kind": ...}`，加载器抛带 `kind` 的 `BillingError`）。加载器不碰 DOM 与 Node 内置，浏览器与服务加载同一份。

## 重编

```
sh scripts/build-wasm.sh
```

要 Rust 1.95 以上与 `wasm32-unknown-unknown` 目标。它在 `upstream/` 里 `cargo build --locked --target wasm32-unknown-unknown --profile wasm`，把源码路径换成与机器无关的前缀，
产物拷到 `wasm/katana_billing.wasm`，再生成 `src/wasm-inline.ts`（同一份字节的 base64）。2026-12-11 用 rustc 1.97.0 编，sha256 `6ca36129…37d60f`；同一个 rustc 重编出同样的字节。
跟内核仓库里直接 `cargo build` 出的那份不是同一串字节（那边没换路径前缀），逻辑相同。

**为什么还内嵌一份 base64：** 本机服务会打成单个 CommonJS 文件（网页版的 Node SEA、桌面版的 `service.cjs`），那里没有按路径读 `.wasm` 的地方；内嵌后开发、网页版、桌面版读同一份。
`src/index.test.ts` 核对内嵌的与 `wasm/` 里的逐字节相同。

## 升级

在内核仓库改完、过了它自己的 `cargo test` 与 `cargo clippy`，把 `src/`、`tests/`、`Cargo.toml`、`Cargo.lock` 拷进 `upstream/`，改上面的提交号，跑 `scripts/build-wasm.sh`，提交三样：`upstream/`、`wasm/`、`src/wasm-inline.ts`。
内核的逻辑不在这里改；缺接口去内核仓库加。
