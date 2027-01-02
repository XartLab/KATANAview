# 一页大白话说明（先读这一页）

- **做了什么**：用离线形式化检查工具（AnTT，不进入产品构建和依赖）给 Pine 回测引擎的撮合规则、记账守恒、无未来函数、参数隔离和指令翻译写了机器可复核的证明，并导出一份 6 组核心撮合用例（`vectors.json`），让 Rust 引擎测试能直接逐条对照。
- **得出哪几条结论**：
  1. 现有撮合核心的 6 条关键底线（空值处理、距离与时间优先、4 倍强平、破产封顶、权益守恒、只读历史不看未来）在精确整数模型下全部证毕且零假设漏洞。
  2. 形式化模型覆盖整数规则，浮点舍入与真实设备执行仍由 Rust 逐笔差分测试和运行时 CPU 重算兜底。
- **哪些证明真正约束到现在已写的代码，哪些对应还没合入的代码**：
  - **已约束现有代码（对应 `packages/pine-wasm` 与 PR #3963 的 `packages/pine-engine`）**：
    - `P1`（`src/Ir.antt`）：约束 `packages/pine-engine/src/ir.rs`、`cpu.rs` 与上游 `operators.rs`。
    - `P2`（`src/Broker.antt`）与 `P3`（`src/Accounting.antt`）：约束 `packages/pine-engine/src/broker.rs` 与上游 `broker.rs`。
    - `P4`（`src/Causality.antt`）：约束 `packages/pine-engine/src/cpu.rs` 与上游 `running.rs`、`expressions.rs`。
    - `P5` 中的 CPU 多参数隔离定理（`src/Batch.antt` 的 `batch_param_independence`、`batch_replace_other_unchanged`）：约束 `packages/pine-engine/src/cpu.rs` 的多线程批量执行。
    - 可执行交叉验证向量（`src/Vectors.antt` 与 `vectors.json`）：已直接接入 `packages/pine-engine/tests/vectors_parity.rs` 双边校验。
  - **对应尚未合入主干的显卡代码（提前起草，待后续显卡小 PR 落地后才真正约束代码）**：
    - `P5` 中的显存下标不串写定理（`src/Batch.antt` 的 `soa_index_injective`）：对应尚未合入的 `packages/pine-engine/src/cuda/layout.rs`。
    - `P6` 指令翻译正确性（`src/Codegen.antt`）：对应尚未合入的 `packages/pine-engine/src/cuda/codegen.rs`。
- **产品采纳与不采纳**：
  - 采纳：把 `vectors.json` 作为现有 Rust 回测引擎的回归用例，保留已约束现有代码的证明模块作为离线校验参考。
  - **产品不采纳**：不把形式化工具链接入生产构建或 CI 必选依赖，不拿尚未落地代码的证明替代真实机器上的逐笔对账，也不再新增新一轮纯理论或论文式证明。

---

# Pine CUDA 回测引擎形式化证明（AnTT）

本目录是 [issue #3957](https://github.com/XartLab/KATANAview/issues/3957) 阶段 P 的独立形式化证明包，使用 [anthropics/rattle](https://github.com/anthropics/rattle)（Apache-2.0，验证提交 `3237c1496`）中的 AnTT 类型检查器验证撮合小核心、Flat IR 单步语义、记账守恒、无前视因果性、多参数 SoA 布局隔离以及 IR → CUDA 翻译正确性。

本目录仅作为研究与验证资产独立存在，**不进入任何产品构建、不增加前端或 Rust 生产依赖**。架构设计见 [PR #3960](https://github.com/XartLab/KATANAview/pull/3960)（`docs/research/pine-cuda-backtest-design.md`）。

## 证明总览（6 条性质 + 6 组可执行交叉向量）

| 性质 | 模块 | 定理数 | 核心定理 | 对应上游 / 目标 Rust 函数 |
| --- | --- | ---: | --- | --- |
| P1 IR 单步语义 | [src/Ir.antt](src/Ir.antt) | 30 | `ir_div_zero_is_na`、`ir_add_na_left`、`ir_add_na_right`、`ir_nz_na`、`ir_nz_val`、`ir_select_na_takes_else`、`ir_step_pc_bounded` | `packages/pine-engine/src/ir.rs`（`step_op`、`run_bar`）与 [operators.rs](../../../packages/pine-wasm/upstream/src/pine/runtime/operators.rs) |
| P2 撮合单步语义 | [src/Broker.antt](src/Broker.antt) | 37 | `consider_smaller_distance`、`consider_tie_older_wins`、`margin_call_bounded`、`close_all_empties`、`step_open_ruined_noop`、`step_open_unaffordable_noop`、`step_reversal_replaces_position` | `packages/pine-engine/src/broker.rs` 与 [broker.rs](../../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs)（`can_afford`、`enforce_margin`、`go_broke`、`settle`、`price_path`） |
| P3 记账守恒与破产兜底 | [src/Accounting.antt](src/Accounting.antt) | 10 | `open_trade_zero_pnl_at_entry`、`open_preserves_realized`、`open_equity_conservation`、`close_head_preserves_realized`、`close_head_equity_conservation`、`go_broke_ruin_invariants`、`go_broke_equity_nonneg` | `packages/pine-engine/src/broker.rs` 与 [broker.rs](../../../packages/pine-wasm/upstream/src/pine/strategy/broker.rs)（`open_profit`、`equity`、`settle`、`go_broke`） |
| P4 无前视 / 因果性 | [src/Causality.antt](src/Causality.antt) | 4 | `history_lookup_causal`、`no_lookahead` | `packages/pine-engine/src/cpu.rs`（`eval_bar`）与 [running.rs](../../../packages/pine-wasm/upstream/src/pine/runtime/session/running.rs)、[expressions.rs](../../../packages/pine-wasm/upstream/src/pine/runtime/session/expressions.rs) |
| P5 参数间独立（已约束 CPU）与 SoA 不串写（对应未合入显卡代码） | [src/Batch.antt](src/Batch.antt) | 6 | `soa_index_injective`、`batch_param_independence`、`batch_replace_other_unchanged` | `packages/pine-engine/src/cpu.rs`（`run_batch`）与 `packages/pine-engine/src/cuda/layout.rs`（`soa_index`） |
| P6 IR → CUDA 翻译正确性（对应尚未合入的显卡代码） | [src/Codegen.antt](src/Codegen.antt) | 14 | `codegen_op_sound`、`nth_compile_cuda`、`codegen_step_sound`、`codegen_program_sound` | `packages/pine-engine/src/cuda/codegen.rs`（`emit_op`、`emit_program`） |
| 可执行交叉验证向量 | [src/Vectors.antt](src/Vectors.antt) | 7 | `vec1_long_roundtrip` … `vec6_ruin_clamp`（全部由内核归约 `refl` 证毕） | [vectors.json](vectors.json)（供 `packages/pine-engine` 测试与上游 `pine-wasm` 双边核对） |

合计 **8 个模块、108 条声明全部通过内核检验，0 拒绝，0 洞（holes），0 自定义公理（axioms）**。

## 信任边界（Trust Boundary）

1. **算术模型边界**：AnTT 证明基于精确整数（`native.Int` 的 `ℤ` 与 `Prim.Native.Nat` 的 `ℕ`），在 [antt-project.json](antt-project.json) 中仅启用了 `native-extensions: ["nat"]`（AnTT 内置大整数自然数原生归约；0 条自定义 `axiom`）。IEEE-754 `f64` 舍入、`NaN` 位模式、NVRTC（`--fmad=false`）代码生成与 GPU 驱动/硬件执行不在类型检查器信任内核内，由阶段 A 的 Rust 差分测试（19 套内置 TV 策略 + 1,000 随机策略 × 100 组参数）和阶段 B 的 Praxis CPU 仲裁抽检（抽样全量重算 + 失败即整批作废）在运行时兜底。
2. **Rust 实现对应边界**：AnTT 检查的是独立形式化模型，不直接解析 Rust 源码。模型与 Rust 实现的语义一致性通过 [vectors.json](vectors.json) 的可执行向量双边测试（AnTT `refl` ↔ Rust `pine-engine` ↔ 上游 `pine-wasm`）持续对齐。

## 复现命令

```bash
# 1. 拉取并编译 anthropics/rattle 中的 antt（Apache-2.0，验证基线 3237c1496）
git clone https://github.com/anthropics/rattle.git /tmp/rattle
(cd /tmp/rattle/antt && git checkout 3237c1496 && cargo build -p antt)

# 2. 在本目录挂接标准库路径并关闭缓存全量检验
cd docs/research/pine-cuda-proofs
ln -sfn /tmp/rattle .rattle
/tmp/rattle/antt/target/debug/antt check --no-cache src
/tmp/rattle/antt/target/debug/antt report --no-cache src
```

## 验证记录（实跑原样输出）

基线：`anthropics/rattle` @ `3237c1496`，`rustc 1.99.0-nightly`（`nightly-2026-08-15`）。

### `antt check --no-cache src`

```text
src/Broker.antt: 37 declaration(s) admitted, 0 rejected, 0 with holes
src/Accounting.antt: 10 declaration(s) admitted, 0 rejected, 0 with holes
src/Ir.antt: 30 declaration(s) admitted, 0 rejected, 0 with holes
src/Causality.antt: 4 declaration(s) admitted, 0 rejected, 0 with holes
src/Batch.antt: 6 declaration(s) admitted, 0 rejected, 0 with holes
src/Codegen.antt: 14 declaration(s) admitted, 0 rejected, 0 with holes
src/Lib.antt: 0 declaration(s) admitted, 0 rejected, 0 with holes
src/Vectors.antt: 7 declaration(s) admitted, 0 rejected, 0 with holes
antt-project.json: library `pine_cuda_proofs`: 8 module(s), 108 declaration(s) admitted, 0 not, with 65 module(s) of its dependencies (65 elaborated); native code enabled (nat: "native-extensions" in the project file): it answered in the checks of 827 kernel item(s) of this library or of what it reaches
antt-project.json: 1 library checked together: 8 module(s), 108 declaration(s) admitted, 0 not, in 1.79 s
```

### `antt report --no-cache src` 摘要

```json
{
  "verdict": "accepted",
  "exit_status": 0,
  "antt": {
    "kernel_build": "src-c6f1a3de3baeaebf3e19d107af0b7b66187cbd9522d9b14eeb413c2c3dafeaa4.bid-30779b184b7e10f00bba71a97d9203ec34650805",
    "version": "0.0.0"
  },
  "library_sums": {
    "admitted": 108,
    "admitted_by_signature": 0,
    "dependencies": {
      "loaded": 0,
      "modules": 65,
      "not_admitted_in_full": 0,
      "with_holes": 0
    },
    "installed_declarations": 0,
    "installed_in_modules": 0,
    "kernel_items_on_trust": 0,
    "kernel_items_unopened": 0,
    "modules": 8,
    "modules_at_a_limit": 0,
    "modules_loaded": 0,
    "modules_only_waiting": 0,
    "modules_stopped_early": 0,
    "modules_unopened": 0,
    "modules_with_errors": 0,
    "modules_with_holes": 0,
    "modules_with_only_internal_errors": 0,
    "not_admitted": 0
  },
  "own_modules": [
    {
      "name": "pine_cuda_proofs.Broker",
      "verdict": "accepted",
      "admitted": 37,
      "rejected": 0,
      "axioms": 0,
      "holes": {
        "declarations": 0,
        "goals": 0
      }
    },
    {
      "name": "pine_cuda_proofs.Accounting",
      "verdict": "accepted",
      "admitted": 10,
      "rejected": 0,
      "axioms": 0,
      "holes": {
        "declarations": 0,
        "goals": 0
      }
    },
    {
      "name": "pine_cuda_proofs.Ir",
      "verdict": "accepted",
      "admitted": 30,
      "rejected": 0,
      "axioms": 0,
      "holes": {
        "declarations": 0,
        "goals": 0
      }
    },
    {
      "name": "pine_cuda_proofs.Causality",
      "verdict": "accepted",
      "admitted": 4,
      "rejected": 0,
      "axioms": 0,
      "holes": {
        "declarations": 0,
        "goals": 0
      }
    },
    {
      "name": "pine_cuda_proofs.Batch",
      "verdict": "accepted",
      "admitted": 6,
      "rejected": 0,
      "axioms": 0,
      "holes": {
        "declarations": 0,
        "goals": 0
      }
    },
    {
      "name": "pine_cuda_proofs.Codegen",
      "verdict": "accepted",
      "admitted": 14,
      "rejected": 0,
      "axioms": 0,
      "holes": {
        "declarations": 0,
        "goals": 0
      }
    },
    {
      "name": "pine_cuda_proofs",
      "verdict": "accepted",
      "admitted": 0,
      "rejected": 0,
      "axioms": 0,
      "holes": {
        "declarations": 0,
        "goals": 0
      }
    },
    {
      "name": "pine_cuda_proofs.Vectors",
      "verdict": "accepted",
      "admitted": 7,
      "rejected": 0,
      "axioms": 0,
      "holes": {
        "declarations": 0,
        "goals": 0
      }
    }
  ],
  "trust": {
    "native_extensions": [
      "nat"
    ],
    "on_trust_by_module": [],
    "native_warnings": []
  }
}
```
