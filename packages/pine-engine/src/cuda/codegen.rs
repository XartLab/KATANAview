// SPDX-License-Identifier: AGPL-3.0-only
//! 运行时 CUDA C++ 代码生成器：将 `FlatProgram` 编译为零外部头文件、纯双精度、
//! 参数外置（SoA 指针传入，改参数网格零重编）的 CUDA 核函数源码。

use std::collections::BTreeSet;
use std::fmt::Write as _;

use crate::cuda::layout::GpuBrokerCaps;
use crate::ir::{
    BinOp, BuiltinField, CastOp, FlatProgram, HistorySource, Instr, MathOp, NO_STR, SourceField,
    TaOp, UnOp, Value,
};
use katana_pine_wasm::pine::strategy::{CommissionType, QuantityType};

const KERNEL_PRELUDE: &str = include_str!("kernel-prelude.cu");

/// 生成结果：完整自包含 CUDA C++ 源码及元数据。
#[derive(Clone, Debug)]
pub struct GeneratedCudaKernel {
    pub entry_name: &'static str,
    pub source: String,
    pub broker_caps: GpuBrokerCaps,
    pub broker_stride_bytes: usize,
}

fn find_str_id(flat: &FlatProgram, needle: &str) -> u16 {
    flat.strings
        .iter()
        .position(|s| s == needle)
        .map_or(NO_STR, |i| i as u16)
}

fn fmt_f64(v: f64) -> String {
    if v.is_nan() {
        "k_nan()".to_owned()
    } else if v.is_infinite() {
        if v.is_sign_positive() {
            "k_inf()".to_owned()
        } else {
            "(-k_inf())".to_owned()
        }
    } else {
        format!("{v:.17e}")
    }
}

fn fmt_i64(v: i64) -> String {
    if v == i64::MIN {
        "K_I64_MIN".to_owned()
    } else {
        format!("{v}LL")
    }
}

fn source_code(sf: SourceField) -> u8 {
    match sf {
        SourceField::Open => 0,
        SourceField::High => 1,
        SourceField::Low => 2,
        SourceField::Close => 3,
        SourceField::Volume => 4,
        SourceField::Hl2 => 5,
        SourceField::Hlc3 => 6,
        SourceField::Ohlc4 => 7,
        SourceField::Hlcc4 => 8,
    }
}

fn unop_code(op: UnOp) -> u8 {
    match op {
        UnOp::Neg => 0,
        UnOp::Plus => 1,
        UnOp::Not => 2,
    }
}

fn binop_code(op: BinOp) -> u8 {
    match op {
        BinOp::Add => 0,
        BinOp::Sub => 1,
        BinOp::Mul => 2,
        BinOp::Div => 3,
        BinOp::Mod => 4,
        BinOp::Pow => 5,
        BinOp::Eq => 6,
        BinOp::Ne => 7,
        BinOp::Lt => 8,
        BinOp::Le => 9,
        BinOp::Gt => 10,
        BinOp::Ge => 11,
    }
}

fn castop_code(op: CastOp) -> u8 {
    match op {
        CastOp::IsNa => 0,
        CastOp::Nz => 1,
        CastOp::ToInt => 2,
        CastOp::ToFloat => 3,
        CastOp::ToBool => 4,
    }
}

fn mathop_code(op: MathOp) -> u8 {
    match op {
        MathOp::Abs => 0,
        MathOp::Sqrt => 1,
        MathOp::Ln => 2,
        MathOp::Log10 => 3,
        MathOp::Exp => 4,
        MathOp::Sin => 5,
        MathOp::Cos => 6,
        MathOp::Tan => 7,
        MathOp::Asin => 8,
        MathOp::Acos => 9,
        MathOp::Atan => 10,
        MathOp::ToDegrees => 11,
        MathOp::ToRadians => 12,
        MathOp::Floor => 13,
        MathOp::Ceil => 14,
        MathOp::Round => 15,
        MathOp::RoundToMintick => 16,
        MathOp::Sign => 17,
        MathOp::Pow => 18,
        MathOp::Max => 19,
        MathOp::Min => 20,
        MathOp::Avg => 21,
    }
}

fn taop_code(op: TaOp) -> u8 {
    match op {
        TaOp::Sma => 0,
        TaOp::Ema => 1,
        TaOp::Rma => 2,
        TaOp::Wma => 3,
        TaOp::Stdev => 4,
        TaOp::Variance => 5,
        TaOp::Highest => 6,
        TaOp::Lowest => 7,
        TaOp::Change => 8,
        TaOp::Mom => 9,
        TaOp::Roc => 10,
        TaOp::Rsi => 11,
        TaOp::Macd => 12,
        TaOp::Cross => 13,
        TaOp::Crossover => 14,
        TaOp::Crossunder => 15,
        TaOp::Sar => 16,
        TaOp::Supertrend => 17,
        TaOp::Atr => 18,
        TaOp::Bb => 19,
        TaOp::PivotHigh => 20,
        TaOp::PivotLow => 21,
        TaOp::Stoch => 22,
        TaOp::Rising => 23,
        TaOp::Falling => 24,
        TaOp::Cum => 25,
        TaOp::Fixnan => 26,
        TaOp::BarsSince => 27,
        TaOp::Linreg => 28,
        TaOp::MathSum => 29,
        TaOp::Max => 30,
        TaOp::Min => 31,
        TaOp::Range => 32,
        TaOp::TrCall => 33,
    }
}

fn emit_builtin_expr(field: BuiltinField) -> String {
    match field {
        BuiltinField::Source(sf) => format!("KVal::make_float(bar_source_field(bar, {}u))", source_code(sf)),
        BuiltinField::BarIndex => "KVal::make_int((int64_t)bar_index)".to_owned(),
        BuiltinField::Time => "KVal::make_int(bar.open_time)".to_owned(),
        BuiltinField::LastBarIndex => "KVal::make_int(last_bar_index)".to_owned(),
        BuiltinField::TaTr => "has_prev_close ? KVal::make_float(k_true_range(bar, true, prev_close)) : KVal::na()".to_owned(),
        BuiltinField::Mintick => "KVal::make_float(mintick)".to_owned(),
        BuiltinField::PointValue => "KVal::make_float(1.0)".to_owned(),
        BuiltinField::BarIsFirst => "KVal::make_bool(bar_index == 0u)".to_owned(),
        BuiltinField::BarIsLast => "KVal::make_bool((int64_t)bar_index == last_bar_index)".to_owned(),
        BuiltinField::BarIsHistory => "KVal::make_bool(true)".to_owned(),
        BuiltinField::BarIsConfirmed => "KVal::make_bool(true)".to_owned(),
        BuiltinField::StrategyPositionSize => "KVal::make_float(broker->position_size())".to_owned(),
        BuiltinField::StrategyPositionAvgPrice => {
            "(broker->position_size() == 0.0) ? KVal::na() : KVal::make_float(broker->average_price())".to_owned()
        }
        BuiltinField::StrategyEquity => "KVal::make_float(broker->equity(bar.close))".to_owned(),
        BuiltinField::StrategyNetProfit => "KVal::make_float(broker->net_profit)".to_owned(),
        BuiltinField::StrategyOpenProfit => "KVal::make_float(broker->open_profit(bar.close))".to_owned(),
        BuiltinField::StrategyInitialCapital => "KVal::make_float(STRAT_INITIAL_CAPITAL)".to_owned(),
        BuiltinField::StrategyClosedTrades => "KVal::make_int((int64_t)broker->closed_count)".to_owned(),
        BuiltinField::StrategyOpenTrades => "KVal::make_int((int64_t)broker->open_len)".to_owned(),
        BuiltinField::StrategyWinTrades => "KVal::make_int((int64_t)broker->win_count)".to_owned(),
        BuiltinField::StrategyLossTrades => "KVal::make_int((int64_t)broker->loss_count)".to_owned(),
        BuiltinField::StrategyGrossProfit => "KVal::make_float(broker->gross_profit)".to_owned(),
        BuiltinField::StrategyGrossLoss => "KVal::make_float(broker->gross_loss)".to_owned(),
        BuiltinField::StrategyMaxDrawdown => "KVal::make_float(broker->equity_extremes(bar.close).max_drawdown)".to_owned(),
        BuiltinField::StrategyMaxDrawdownPct => {
            "KVal::make_float(broker->equity_extremes(bar.close).max_drawdown_percent)".to_owned()
        }
        BuiltinField::StrategyMaxRunup => "KVal::make_float(broker->equity_extremes(bar.close).max_runup)".to_owned(),
        BuiltinField::StrategyMaxRunupPct => {
            "KVal::make_float(broker->equity_extremes(bar.close).max_runup_percent)".to_owned()
        }
    }
}

/// 将 `FlatProgram` 编译为特化 CUDA C++ 核函数源码。
/// 注意：策略输入参数值绝不写入源码，全部通过 SoA 内核参数数组传入，从而保证同一策略切换任意参数网格均命中同一 PTX 缓存。
pub fn emit_cuda_kernel(flat: &FlatProgram) -> GeneratedCudaKernel {
    let broker_caps = GpuBrokerCaps::for_program(flat);
    let broker_stride_bytes = broker_caps.broker_stride_bytes();
    let s = &flat.settings;

    let qty_type: u8 = match s.quantity_type {
        QuantityType::Fixed => 0,
        QuantityType::Cash => 1,
        QuantityType::PercentOfEquity => 2,
    };
    let comm_type: u8 = match s.commission_type {
        CommissionType::Percent => 0,
        CommissionType::CashPerContract => 1,
        CommissionType::CashPerOrder => 2,
    };

    let str_empty = find_str_id(flat, "");
    let str_long = find_str_id(flat, "strategy.long");
    let str_oca_cancel = find_str_id(flat, "strategy.oca.cancel");
    let str_oca_reduce = find_str_id(flat, "strategy.oca.reduce");
    let str_dir_long = find_str_id(flat, "strategy.direction.long");
    let str_dir_short = find_str_id(flat, "strategy.direction.short");
    let str_dir_all = find_str_id(flat, "strategy.direction.all");
    let str_risk_cash = find_str_id(flat, "strategy.cash");
    let str_risk_pct = find_str_id(flat, "strategy.percent_of_equity");

    let mut out = String::with_capacity(KERNEL_PRELUDE.len() + flat.instrs.len() * 120 + 4096);

    // 1. 策略特化常量宏（必须在 include prelude 前定义）
    let _ = writeln!(out, "#define GPU_OPEN_CAP {}u", broker_caps.open_cap);
    let _ = writeln!(out, "#define GPU_ORDER_CAP {}u", broker_caps.order_cap);
    let _ = writeln!(out, "#define GPU_BINDING_CAP {}u", broker_caps.binding_cap);
    let _ = writeln!(out, "#define GPU_BROKER_STRIDE {}ULL", broker_stride_bytes);
    let _ = writeln!(out, "#define STRAT_INITIAL_CAPITAL ({})", fmt_f64(s.initial_capital));
    let _ = writeln!(out, "#define STRAT_QTY_TYPE {}u", qty_type);
    let _ = writeln!(out, "#define STRAT_QTY_VALUE ({})", fmt_f64(s.quantity_value));
    let _ = writeln!(out, "#define STRAT_COMM_TYPE {}u", comm_type);
    let _ = writeln!(out, "#define STRAT_COMM_VALUE ({})", fmt_f64(s.commission_value));
    let _ = writeln!(out, "#define STRAT_SLIPPAGE {}u", s.slippage);
    let _ = writeln!(out, "#define STRAT_PYRAMIDING {}u", s.pyramiding.max(1));
    let _ = writeln!(out, "#define STRAT_PROCESS_ON_CLOSE {}", if s.process_orders_on_close { 1 } else { 0 });
    let _ = writeln!(out, "#define STRAT_MARGIN_LONG ({})", fmt_f64(s.margin_long));
    let _ = writeln!(out, "#define STRAT_MARGIN_SHORT ({})", fmt_f64(s.margin_short));
    let _ = writeln!(out, "static constexpr uint16_t STR_EMPTY = {}u;", str_empty);
    let _ = writeln!(out, "static constexpr uint16_t STR_STRATEGY_LONG = {}u;", str_long);
    let _ = writeln!(out, "static constexpr uint16_t STR_OCA_CANCEL = {}u;", str_oca_cancel);
    let _ = writeln!(out, "static constexpr uint16_t STR_OCA_REDUCE = {}u;", str_oca_reduce);
    let _ = writeln!(out, "static constexpr uint16_t STR_DIR_LONG = {}u;", str_dir_long);
    let _ = writeln!(out, "static constexpr uint16_t STR_DIR_SHORT = {}u;", str_dir_short);
    let _ = writeln!(out, "static constexpr uint16_t STR_DIR_ALL = {}u;", str_dir_all);
    let _ = writeln!(out, "static constexpr uint16_t STR_RISK_CASH = {}u;", str_risk_cash);
    let _ = writeln!(out, "static constexpr uint16_t STR_RISK_PCT = {}u;", str_risk_pct);
    out.push('\n');

    // 2. 内联公共 prelude + 步长静态断言
    out.push_str(KERNEL_PRELUDE);
    out.push('\n');
    let _ = writeln!(
        out,
        "static_assert(sizeof(GpuBroker) <= GPU_BROKER_STRIDE, \"GpuBroker exceeds allocated GPU_BROKER_STRIDE\");"
    );

    // 收集全部跳转目标标签
    let mut labels: BTreeSet<u32> = BTreeSet::new();
    for ins in &flat.instrs {
        match *ins {
            Instr::SkipIfVarInitialized { skip_target, .. } => {
                labels.insert(skip_target);
            }
            Instr::Jump { target }
            | Instr::JumpIfFalse { target, .. }
            | Instr::JumpIfTrue { target, .. } => {
                labels.insert(target);
            }
            _ => {}
        }
    }

    let num_regs = (flat.num_regs as usize).max(1);
    let num_vars = (flat.num_vars as usize).max(1);
    let num_ta = flat.ta_ops.len();

    // 3. 单线程执行体
    out.push_str(
        r#"
K_HD void pine_backtest_thread(
    uint32_t tid,
    uint32_t num_bars,
    uint32_t batch_len,
    uint32_t ta_ring_cap,
    uint32_t hist_cap,
    double mintick,
    const int64_t* bar_open_time,
    const int64_t* bar_close_time,
    const double* bar_open,
    const double* bar_high,
    const double* bar_low,
    const double* bar_close,
    const double* bar_volume,
    const double* param_f64,
    const int64_t* param_i64,
    const uint8_t* param_tag,
    const uint8_t* param_src,
    uint8_t* broker_arena,
    TaSlotState* ta_meta,
    double* ta_ring_a,
    double* ta_ring_b,
    double* hist_f64,
    int64_t* hist_i64,
    uint8_t* hist_tag,
    GpuSummary* out_summaries
) {
    (void)ta_ring_cap; (void)hist_cap; (void)bar_close_time;
    (void)param_f64; (void)param_i64; (void)param_tag; (void)param_src;
    (void)ta_meta; (void)ta_ring_a; (void)ta_ring_b;
    (void)hist_f64; (void)hist_i64; (void)hist_tag;

    GpuBroker* broker = reinterpret_cast<GpuBroker*>(broker_arena + (size_t)tid * (size_t)GPU_BROKER_STRIDE);
    broker->init();
    uint32_t overflowed = 0u;
    double last_bar_close = (num_bars > 0u) ? bar_close[num_bars - 1u] : 0.0;
"#,
    );

    let _ = writeln!(out, "    KVal regs[{num_regs}];");
    let _ = writeln!(out, "    KVal vars[{num_vars}];");
    let _ = writeln!(out, "    uint8_t var_init[{num_vars}];");
    let _ = writeln!(out, "    for (uint32_t i = 0; i < {num_regs}u; ++i) regs[i] = KVal::na();");
    let _ = writeln!(
        out,
        "    for (uint32_t i = 0; i < {num_vars}u; ++i) {{ vars[i] = KVal::na(); var_init[i] = 0u; }}"
    );
    if num_ta > 0 {
        let _ = writeln!(
            out,
            "    TaSlotState* my_ta = ta_meta + (size_t)tid * (size_t){num_ta}u;"
        );
        let _ = writeln!(out, "    for (uint32_t s = 0; s < {num_ta}u; ++s) {{");
        out.push_str("        for (int k = 0; k < 8; ++k) my_ta[s].d[k] = 0.0;\n");
        out.push_str("        for (int k = 0; k < 6; ++k) my_ta[s].i[k] = 0;\n");
        out.push_str("        for (int k = 0; k < 3; ++k) my_ta[s].mlen[k] = 0;\n");
        out.push_str("        my_ta[s].flags = 0u; my_ta[s].last_tag = TAG_NA; my_ta[s].st_dir = 0; my_ta[s].pad = 0u;\n");
        out.push_str("    }\n");
    }

    out.push_str(
        r#"
    int64_t last_bar_index = (int64_t)num_bars - 1LL;
    for (uint32_t bar_index = 0u; bar_index < num_bars; ++bar_index) {
        GpuBar bar;
        bar.open_time = bar_open_time[bar_index];
        bar.close_time = bar_close_time[bar_index];
        bar.open = bar_open[bar_index];
        bar.high = bar_high[bar_index];
        bar.low = bar_low[bar_index];
        bar.close = bar_close[bar_index];
        bar.volume = bar_volume[bar_index];
        bool has_prev_close = (bar_index > 0u);
        double prev_close = has_prev_close ? bar_close[bar_index - 1u] : 0.0;

        broker->process(bar, bar_index, mintick);
        if (broker->overflowed) {
            broker->write_summary(out_summaries[tid], num_bars, last_bar_close);
            return;
        }
"#,
    );

    // 4. 逐指令发射直通 CUDA C++ 语句
    for (pc, ins) in flat.instrs.iter().enumerate() {
        let pc_u32 = pc as u32;
        if labels.contains(&pc_u32) {
            let _ = writeln!(out, "        L{pc_u32}:;");
        }
        match *ins {
            Instr::LoadConst { dst, val } => {
                let expr = match val {
                    Value::Int(n) => format!("KVal::make_int({})", fmt_i64(n)),
                    Value::Float(f) => format!("KVal::make_float({})", fmt_f64(f)),
                    Value::Bool(b) => format!("KVal::make_bool({})", if b { "true" } else { "false" }),
                    Value::Str(id) => format!("KVal::make_str({id}u)"),
                    Value::Na => "KVal::na()".to_owned(),
                };
                let _ = writeln!(out, "        regs[{dst}] = {expr};");
            }
            Instr::LoadParam { dst, param_idx } => {
                let _ = writeln!(
                    out,
                    "        {{ size_t poff = (size_t){param_idx}u * (size_t)batch_len + (size_t)tid; uint8_t sc = param_src[poff]; if (sc != 0xFFu) {{ regs[{dst}] = KVal::make_float(bar_source_field(bar, sc)); }} else {{ uint8_t pt = param_tag[poff]; if (pt == TAG_FLOAT) regs[{dst}] = KVal::make_float(param_f64[poff]); else if (pt == TAG_INT) regs[{dst}] = KVal::make_int(param_i64[poff]); else if (pt == TAG_BOOL) regs[{dst}] = KVal::make_bool(param_i64[poff] != 0); else if (pt == TAG_STR) regs[{dst}] = KVal::make_str((uint16_t)param_i64[poff]); else regs[{dst}] = KVal::na(); }} }}"
                );
            }
            Instr::LoadBuiltin { dst, field } => {
                let expr = emit_builtin_expr(field);
                let _ = writeln!(out, "        regs[{dst}] = ({expr});");
            }
            Instr::LoadVar { dst, var_slot } => {
                let _ = writeln!(out, "        regs[{dst}] = vars[{var_slot}];");
            }
            Instr::StoreVar { var_slot, src } => {
                let _ = writeln!(out, "        vars[{var_slot}] = regs[{src}];");
            }
            Instr::SkipIfVarInitialized {
                var_slot,
                skip_target,
            } => {
                let _ = writeln!(out, "        if (var_init[{var_slot}]) goto L{skip_target};");
            }
            Instr::MarkVarInitialized { var_slot } => {
                let _ = writeln!(out, "        var_init[{var_slot}] = 1u;");
            }
            Instr::LoadBarHistory { dst, field, offset } => {
                let sc = source_code(field);
                let _ = writeln!(
                    out,
                    "        {{ uint32_t ho = 0u; int hr = k_parse_history_offset(regs[{offset}], ho); if (hr < 0) {{ overflowed = 1u; }} else if (hr == 0) {{ regs[{dst}] = KVal::na(); }} else if (ho == 0u) {{ regs[{dst}] = KVal::make_float(bar_source_field(bar, {sc}u)); }} else if (ho <= bar_index) {{ regs[{dst}] = KVal::make_float(bar_source_field_at(bar_open, bar_high, bar_low, bar_close, bar_volume, bar_index - ho, {sc}u)); }} else {{ regs[{dst}] = KVal::na(); }} }}"
                );
            }
            Instr::LoadVarHistory {
                dst,
                var_slot,
                hist_slot,
                offset,
            } => {
                let _ = writeln!(
                    out,
                    "        {{ uint32_t ho = 0u; int hr = k_parse_history_offset(regs[{offset}], ho); if (hr < 0) {{ overflowed = 1u; }} else if (hr == 0) {{ regs[{dst}] = KVal::na(); }} else if (ho == 0u) {{ regs[{dst}] = vars[{var_slot}]; }} else if (ho > bar_index) {{ regs[{dst}] = KVal::na(); }} else if (ho > hist_cap) {{ overflowed = 1u; }} else {{ size_t hi = ((size_t){hist_slot}u * (size_t)hist_cap + (size_t)((bar_index - ho) % hist_cap)) * (size_t)batch_len + (size_t)tid; KVal hv; hv.tag = hist_tag[hi]; if (hv.tag == TAG_FLOAT) hv.u.f = hist_f64[hi]; else hv.u.i = hist_i64[hi]; regs[{dst}] = hv; }} }}"
                );
            }
            Instr::LoadBuiltinHistory {
                dst,
                field,
                hist_slot,
                offset,
            } => {
                let be = emit_builtin_expr(field);
                let _ = writeln!(
                    out,
                    "        {{ uint32_t ho = 0u; int hr = k_parse_history_offset(regs[{offset}], ho); if (hr < 0) {{ overflowed = 1u; }} else if (hr == 0) {{ regs[{dst}] = KVal::na(); }} else if (ho == 0u) {{ regs[{dst}] = ({be}); }} else if (ho > bar_index) {{ regs[{dst}] = KVal::na(); }} else if (ho > hist_cap) {{ overflowed = 1u; }} else {{ size_t hi = ((size_t){hist_slot}u * (size_t)hist_cap + (size_t)((bar_index - ho) % hist_cap)) * (size_t)batch_len + (size_t)tid; KVal hv; hv.tag = hist_tag[hi]; if (hv.tag == TAG_FLOAT) hv.u.f = hist_f64[hi]; else hv.u.i = hist_i64[hi]; regs[{dst}] = hv; }} }}"
                );
            }
            Instr::Unary { dst, op, src } => {
                let _ = writeln!(
                    out,
                    "        regs[{dst}] = k_unary({}u, regs[{src}]);",
                    unop_code(op)
                );
            }
            Instr::Binary { dst, op, lhs, rhs } => {
                let _ = writeln!(
                    out,
                    "        regs[{dst}] = k_binary({}u, regs[{lhs}], regs[{rhs}], overflowed);",
                    binop_code(op)
                );
            }
            Instr::Cast { dst, op, src, alt } => {
                let (has_alt, alt_expr) = match alt {
                    Some(r) => ("true", format!("regs[{r}]")),
                    None => ("false", "KVal::na()".to_owned()),
                };
                let _ = writeln!(
                    out,
                    "        regs[{dst}] = k_cast({}u, regs[{src}], {has_alt}, {alt_expr});",
                    castop_code(op)
                );
            }
            Instr::Math {
                dst,
                op,
                args,
                argc,
            } => {
                let a0 = args[0].map_or_else(|| "KVal::na()".to_owned(), |r| format!("regs[{r}]"));
                let a1 = args[1].map_or_else(|| "KVal::na()".to_owned(), |r| format!("regs[{r}]"));
                let a2 = args[2].map_or_else(|| "KVal::na()".to_owned(), |r| format!("regs[{r}]"));
                let a3 = args[3].map_or_else(|| "KVal::na()".to_owned(), |r| format!("regs[{r}]"));
                let _ = writeln!(
                    out,
                    "        {{ KVal mv[4] = {{ {a0}, {a1}, {a2}, {a3} }}; regs[{dst}] = k_math({}u, mv, {argc}u, mintick); }}",
                    mathop_code(op)
                );
            }
            Instr::TaEval {
                dst,
                ta_slot,
                op,
                args,
            } => {
                let a0 = args[0].map_or_else(|| "KVal::na()".to_owned(), |r| format!("regs[{r}]"));
                let a1 = args[1].map_or_else(|| "KVal::na()".to_owned(), |r| format!("regs[{r}]"));
                let a2 = args[2].map_or_else(|| "KVal::na()".to_owned(), |r| format!("regs[{r}]"));
                let a3 = args[3].map_or_else(|| "KVal::na()".to_owned(), |r| format!("regs[{r}]"));
                let code = taop_code(op);
                let _ = write!(
                    out,
                    "        {{ KVal ta_in[4] = {{ {a0}, {a1}, {a2}, {a3} }}; KVal ta_out[3]; ta_eval({code}u, my_ta[{ta_slot}], ta_ring_a, ta_ring_b, {ta_slot}u, ta_ring_cap, batch_len, tid, ta_in, bar, has_prev_close, prev_close, ta_out, overflowed); regs[{dst}] = ta_out[0];"
                );
                match op {
                    TaOp::Supertrend => {
                        let _ = write!(out, " regs[{}] = ta_out[1];", dst + 1);
                    }
                    TaOp::Macd | TaOp::Bb => {
                        let _ = write!(out, " regs[{}] = ta_out[1]; regs[{}] = ta_out[2];", dst + 1, dst + 2);
                    }
                    _ => {}
                }
                out.push_str(" }\n");
            }
            Instr::Jump { target } => {
                let _ = writeln!(out, "        goto L{target};");
            }
            Instr::JumpIfFalse { cond, target } => {
                let _ = writeln!(out, "        if (!regs[{cond}].truth()) goto L{target};");
            }
            Instr::JumpIfTrue { cond, target } => {
                let _ = writeln!(out, "        if (regs[{cond}].truth()) goto L{target};");
            }
            Instr::StrategyEntry {
                is_order,
                id,
                direction,
                qty,
                limit,
                stop,
                oca_name,
                oca_type,
                comment: _,
            } => {
                let kind = if is_order { "OK_ORDER" } else { "OK_ENTRY" };
                let _ = writeln!(out, "        {{ uint16_t id_s = NO_STR, dir_s = NO_STR; if (regs[{id}].str_id(id_s) && regs[{direction}].str_id(dir_s)) {{");
                out.push_str("            GpuOrder ord; ord.kind = ");
                out.push_str(kind);
                out.push_str("; ord.id = id_s; ord.is_long = (dir_s == STR_STRATEGY_LONG) ? 1u : 0u; ord.oca_kind = OCA_NONE; ord.flags = 0u; ord.from_entry = NO_STR; ord.oca_name = NO_STR; ord.binding_len = 0u; ord.sequence = 0u; ord.entry_key = 0u; ord.pad = 0u; ord.quantity = 0.0; ord.quantity_percent = 0.0; ord.limit = 0.0; ord.stop = 0.0; ord.profit_ticks = 0.0; ord.loss_ticks = 0.0;\n");
                if let Some(r) = qty {
                    let _ = writeln!(out, "            if (regs[{r}].positive(ord.quantity)) ord.flags |= ORD_HAS_QTY;");
                }
                if let Some(r) = limit {
                    let _ = writeln!(out, "            if (regs[{r}].has_raw_number()) {{ ord.limit = regs[{r}].raw_number(); ord.flags |= ORD_HAS_LIMIT; }}");
                }
                if let Some(r) = stop {
                    let _ = writeln!(out, "            if (regs[{r}].has_raw_number()) {{ ord.stop = regs[{r}].raw_number(); ord.flags |= ORD_HAS_STOP; }}");
                }
                if let (Some(on_r), Some(ot_r)) = (oca_name, oca_type) {
                    let _ = writeln!(
                        out,
                        "            uint16_t on_id = NO_STR, ot_id = NO_STR; if (regs[{on_r}].str_id(on_id) && regs[{ot_r}].str_id(ot_id) && on_id != STR_EMPTY) {{ if (ot_id == STR_OCA_CANCEL) {{ ord.oca_name = on_id; ord.oca_kind = OCA_CANCEL; }} else if (ot_id == STR_OCA_REDUCE) {{ ord.oca_name = on_id; ord.oca_kind = OCA_REDUCE; }} }}"
                    );
                }
                out.push_str("            broker->place(ord);\n        } }\n");
            }
            Instr::StrategyExit {
                id,
                from_entry,
                qty,
                qty_percent,
                profit,
                limit,
                loss,
                stop,
                comment: _,
                comment_profit: _,
                comment_loss: _,
            } => {
                let _ = writeln!(out, "        {{ uint16_t id_s = NO_STR; if (regs[{id}].str_id(id_s)) {{");
                out.push_str("            GpuOrder ord; ord.kind = OK_EXIT; ord.id = id_s; ord.is_long = 0u; ord.oca_kind = OCA_NONE; ord.flags = 0u; ord.from_entry = NO_STR; ord.oca_name = NO_STR; ord.binding_len = 0u; ord.sequence = 0u; ord.entry_key = 0u; ord.pad = 0u; ord.quantity = 0.0; ord.quantity_percent = 0.0; ord.limit = 0.0; ord.stop = 0.0; ord.profit_ticks = 0.0; ord.loss_ticks = 0.0;\n");
                if let Some(r) = from_entry {
                    let _ = writeln!(out, "            uint16_t fe = NO_STR; if (regs[{r}].str_id(fe) && fe != STR_EMPTY) ord.from_entry = fe;");
                }
                if let Some(r) = qty {
                    let _ = writeln!(out, "            if (regs[{r}].positive(ord.quantity)) ord.flags |= ORD_HAS_QTY;");
                }
                if let Some(r) = qty_percent {
                    let _ = writeln!(out, "            if (regs[{r}].positive(ord.quantity_percent)) ord.flags |= ORD_HAS_QTY_PCT;");
                }
                if let Some(r) = limit {
                    let _ = writeln!(out, "            if (regs[{r}].has_raw_number()) {{ ord.limit = regs[{r}].raw_number(); ord.flags |= ORD_HAS_LIMIT; }}");
                }
                if let Some(r) = stop {
                    let _ = writeln!(out, "            if (regs[{r}].has_raw_number()) {{ ord.stop = regs[{r}].raw_number(); ord.flags |= ORD_HAS_STOP; }}");
                }
                if let Some(r) = profit {
                    let _ = writeln!(out, "            if (regs[{r}].positive(ord.profit_ticks)) ord.flags |= ORD_HAS_PROFIT_TICKS;");
                }
                if let Some(r) = loss {
                    let _ = writeln!(out, "            if (regs[{r}].positive(ord.loss_ticks)) ord.flags |= ORD_HAS_LOSS_TICKS;");
                }
                out.push_str("            broker->place(ord);\n        } }\n");
            }
            Instr::StrategyClose {
                id,
                qty,
                qty_percent,
                comment: _,
            } => {
                let _ = writeln!(out, "        {{ uint16_t id_s = NO_STR; if (regs[{id}].str_id(id_s)) {{");
                out.push_str("            GpuOrder ord; ord.kind = OK_CLOSE; ord.id = id_s; ord.is_long = 0u; ord.oca_kind = OCA_NONE; ord.flags = 0u; ord.from_entry = NO_STR; ord.oca_name = NO_STR; ord.binding_len = 0u; ord.sequence = 0u; ord.entry_key = 0u; ord.pad = 0u; ord.quantity = 0.0; ord.quantity_percent = 0.0; ord.limit = 0.0; ord.stop = 0.0; ord.profit_ticks = 0.0; ord.loss_ticks = 0.0;\n");
                if let Some(r) = qty {
                    let _ = writeln!(out, "            if (regs[{r}].positive(ord.quantity)) ord.flags |= ORD_HAS_QTY;");
                }
                if let Some(r) = qty_percent {
                    let _ = writeln!(out, "            if (regs[{r}].positive(ord.quantity_percent)) ord.flags |= ORD_HAS_QTY_PCT;");
                }
                out.push_str("            broker->place(ord);\n        } }\n");
            }
            Instr::StrategyCloseAll { comment: _ } => {
                out.push_str("        { GpuOrder ord; ord.kind = OK_CLOSE_ALL; ord.id = NO_STR; ord.is_long = 0u; ord.oca_kind = OCA_NONE; ord.flags = 0u; ord.from_entry = NO_STR; ord.oca_name = NO_STR; ord.binding_len = 0u; ord.sequence = 0u; ord.entry_key = 0u; ord.pad = 0u; ord.quantity = 0.0; ord.quantity_percent = 0.0; ord.limit = 0.0; ord.stop = 0.0; ord.profit_ticks = 0.0; ord.loss_ticks = 0.0; broker->place(ord); }\n");
            }
            Instr::StrategyCancel { id } => {
                let _ = writeln!(
                    out,
                    "        {{ uint16_t id_s = NO_STR; if (regs[{id}].str_id(id_s)) broker->cancel(id_s); }}"
                );
            }
            Instr::StrategyCancelAll => {
                out.push_str("        broker->cancel_all();\n");
            }
            Instr::StrategyDefaultEntryQty { dst, price } => {
                let _ = writeln!(
                    out,
                    "        regs[{dst}] = regs[{price}].has_raw_number() ? KVal::make_float(broker->default_quantity(regs[{price}].raw_number())) : KVal::na();"
                );
            }
            Instr::StrategyRiskAllowEntryIn { direction } => {
                let _ = writeln!(
                    out,
                    "        {{ uint16_t d = NO_STR; if (regs[{direction}].str_id(d)) {{ if (d == STR_DIR_LONG) broker->risk_allowed_dir = 1; else if (d == STR_DIR_SHORT) broker->risk_allowed_dir = 0; else if (d == STR_DIR_ALL) broker->risk_allowed_dir = -1; }} }}"
                );
            }
            Instr::StrategyRiskMaxPositionSize { contracts } => {
                let _ = writeln!(
                    out,
                    "        {{ double c = 0.0; if (regs[{contracts}].positive(c)) {{ broker->risk_has_max_pos = 1u; broker->risk_max_pos = c; }} }}"
                );
            }
            Instr::StrategyRiskMaxDrawdown { value, kind } => {
                let _ = writeln!(
                    out,
                    "        {{ uint16_t kd = NO_STR; if (regs[{value}].has_raw_number() && regs[{kind}].str_id(kd)) {{ double rv = regs[{value}].raw_number(); if (k_isfinite(rv) && rv >= 0.0) {{ if (kd == STR_RISK_CASH) {{ broker->risk_dd_kind = RISK_CASH; broker->risk_dd_val = rv; }} else if (kd == STR_RISK_PCT && rv <= 100.0) {{ broker->risk_dd_kind = RISK_PCT; broker->risk_dd_val = rv; }} }} }} }}"
                );
            }
            Instr::StrategyRiskMaxIntradayLoss { value, kind } => {
                let _ = writeln!(
                    out,
                    "        {{ uint16_t kd = NO_STR; if (regs[{value}].has_raw_number() && regs[{kind}].str_id(kd)) {{ double rv = regs[{value}].raw_number(); if (k_isfinite(rv) && rv >= 0.0) {{ if (kd == STR_RISK_CASH) {{ broker->risk_intraday_loss_kind = RISK_CASH; broker->risk_intraday_loss_val = rv; }} else if (kd == STR_RISK_PCT && rv <= 100.0) {{ broker->risk_intraday_loss_kind = RISK_PCT; broker->risk_intraday_loss_val = rv; }} }} }} }}"
                );
            }
            Instr::StrategyRiskMaxIntradayFilledOrders { count } => {
                let _ = writeln!(
                    out,
                    "        {{ int64_t c = 0; if (regs[{count}].int_value(c) && c >= 0) {{ broker->risk_has_max_intraday_fills = 1u; broker->risk_max_intraday_fills = (uint32_t)c; }} }}"
                );
            }
            Instr::StrategyRiskMaxConsLossDays { count } => {
                let _ = writeln!(
                    out,
                    "        {{ int64_t c = 0; if (regs[{count}].int_value(c) && c >= 0) {{ broker->risk_has_max_cons_loss_days = 1u; broker->risk_max_cons_loss_days = (uint32_t)c; }} }}"
                );
            }
        }
    }

    let end_pc = flat.instrs.len() as u32;
    if labels.contains(&end_pc) {
        let _ = writeln!(out, "        L{end_pc}:;");
    }

    // 5. 根尾：收盘撮合（若启用）+ 权益记录与风控 + 历史槽提交 + 溢出检查
    out.push_str(
        r#"
        if (overflowed || broker->overflowed) {
            broker->overflowed = 1u;
            broker->write_summary(out_summaries[tid], num_bars, last_bar_close);
            return;
        }
#if STRAT_PROCESS_ON_CLOSE
        broker->fill_orders_at_close(bar, bar_index, mintick);
#endif
        broker->finish_bar(bar, bar_index, mintick);
        if (broker->overflowed) {
            broker->write_summary(out_summaries[tid], num_bars, last_bar_close);
            return;
        }
"#,
    );

    if !flat.history_sources.is_empty() {
        out.push_str("        { uint32_t hpos = bar_index % hist_cap;\n");
        for (h_idx, src) in flat.history_sources.iter().enumerate() {
            let val_expr = match *src {
                HistorySource::Var(slot) => format!("vars[{slot}]"),
                HistorySource::Builtin(field) => format!("({})", emit_builtin_expr(field)),
            };
            let _ = writeln!(
                out,
                "          {{ KVal hv = {val_expr}; size_t hi = ((size_t){h_idx}u * (size_t)hist_cap + (size_t)hpos) * (size_t)batch_len + (size_t)tid; hist_tag[hi] = hv.tag; if (hv.tag == TAG_FLOAT) {{ hist_f64[hi] = hv.u.f; hist_i64[hi] = 0LL; }} else {{ hist_f64[hi] = 0.0; hist_i64[hi] = hv.u.i; }} }}"
            );
        }
        out.push_str("        }\n");
    }

    out.push_str(
        r#"    }
    broker->write_summary(out_summaries[tid], num_bars, last_bar_close);
}

K_GLOBAL void pine_backtest_kernel(
    uint32_t num_bars,
    uint32_t batch_len,
    uint32_t ta_ring_cap,
    uint32_t hist_cap,
    double mintick,
    const int64_t* bar_open_time,
    const int64_t* bar_close_time,
    const double* bar_open,
    const double* bar_high,
    const double* bar_low,
    const double* bar_close,
    const double* bar_volume,
    const double* param_f64,
    const int64_t* param_i64,
    const uint8_t* param_tag,
    const uint8_t* param_src,
    uint8_t* broker_arena,
    TaSlotState* ta_meta,
    double* ta_ring_a,
    double* ta_ring_b,
    double* hist_f64,
    int64_t* hist_i64,
    uint8_t* hist_tag,
    GpuSummary* out_summaries
) {
#ifdef __CUDACC__
    uint32_t tid = blockIdx.x * blockDim.x + threadIdx.x;
    if (tid >= batch_len) return;
    pine_backtest_thread(
        tid, num_bars, batch_len, ta_ring_cap, hist_cap, mintick,
        bar_open_time, bar_close_time, bar_open, bar_high, bar_low, bar_close, bar_volume,
        param_f64, param_i64, param_tag, param_src,
        broker_arena, ta_meta, ta_ring_a, ta_ring_b, hist_f64, hist_i64, hist_tag, out_summaries
    );
#else
    for (uint32_t tid = 0u; tid < batch_len; ++tid) {
        pine_backtest_thread(
            tid, num_bars, batch_len, ta_ring_cap, hist_cap, mintick,
            bar_open_time, bar_close_time, bar_open, bar_high, bar_low, bar_close, bar_volume,
            param_f64, param_i64, param_tag, param_src,
            broker_arena, ta_meta, ta_ring_a, ta_ring_b, hist_f64, hist_i64, hist_tag, out_summaries
        );
    }
#endif
}
"#,
    );

    GeneratedCudaKernel {
        entry_name: "pine_backtest_kernel",
        source: out,
        broker_caps,
        broker_stride_bytes,
    }
}
