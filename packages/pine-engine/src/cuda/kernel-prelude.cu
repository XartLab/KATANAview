// SPDX-License-Identifier: AGPL-3.0-only
// 阶段 B 运行时 CUDA C++ 内核公共前缀（kernel-prelude.cu）：
// - `__CUDACC__` 下零外部 `#include`（适配无主机头文件的 NVRTC 环境）；
// - `#ifndef __CUDACC__` 下兼容 `g++ -O2 -ffp-contract=off`，供 CI / 无卡环境逐行编译运行完全相同的生成核函数并验证与 CPU / 上游零误差一致；
// - 全部浮点运算使用双精度 `double`（`--fmad=false`），严禁 FMA 融合与单精度降级。

#ifdef __CUDACC__
typedef signed char int8_t;
typedef unsigned char uint8_t;
typedef short int16_t;
typedef unsigned short uint16_t;
typedef int int32_t;
typedef unsigned int uint32_t;
typedef long long int64_t;
typedef unsigned long long uint64_t;
typedef unsigned long long size_t;
#define K_HD __device__ __forceinline__
#define K_GLOBAL extern "C" __global__
#else
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#define K_HD inline
#define K_GLOBAL extern "C"
#endif

static constexpr uint8_t TAG_NA = 0;
static constexpr uint8_t TAG_INT = 1;
static constexpr uint8_t TAG_FLOAT = 2;
static constexpr uint8_t TAG_BOOL = 3;
static constexpr uint8_t TAG_STR = 4;

static constexpr uint16_t NO_STR = 0xFFFFu;
static constexpr double K_EPSILON = 1e-12;
static constexpr double K_DEFAULT_QUANTITY_STEP = 1e-8;
static constexpr double K_MARGIN_CALL_MULTIPLE = 4.0;
static constexpr double K_RUIN_SHARE = 1e-9;
static constexpr double K_PI = 3.14159265358979323846;
static constexpr double K_F64_EPSILON = 2.220446049250313080847263336181640625e-16;
static constexpr int64_t K_I64_MIN = (-9223372036854775807LL - 1LL);
static constexpr int64_t K_I64_MAX = 9223372036854775807LL;

K_HD double k_nan() {
#ifdef __CUDACC__
    return __longlong_as_double(0x7ff8000000000000ULL);
#else
    return std::numeric_limits<double>::quiet_NaN();
#endif
}

K_HD double k_inf() {
#ifdef __CUDACC__
    return __longlong_as_double(0x7ff0000000000000ULL);
#else
    return std::numeric_limits<double>::infinity();
#endif
}

K_HD bool k_isnan(double x) {
#ifdef __CUDACC__
    return ::isnan(x);
#else
    return std::isnan(x);
#endif
}

K_HD bool k_isfinite(double x) {
#ifdef __CUDACC__
    return ::isfinite(x);
#else
    return std::isfinite(x);
#endif
}

K_HD double k_fabs(double x) { return fabs(x); }
K_HD double k_sqrt(double x) { return sqrt(x); }
K_HD double k_ln(double x) { return log(x); }
K_HD double k_log10(double x) { return log10(x); }
K_HD double k_exp(double x) { return exp(x); }
K_HD double k_sin(double x) { return sin(x); }
K_HD double k_cos(double x) { return cos(x); }
K_HD double k_tan(double x) { return tan(x); }
K_HD double k_asin(double x) { return asin(x); }
K_HD double k_acos(double x) { return acos(x); }
K_HD double k_atan(double x) { return atan(x); }
K_HD double k_floor(double x) { return floor(x); }
K_HD double k_ceil(double x) { return ceil(x); }
K_HD double k_round(double x) { return round(x); }
K_HD double k_trunc(double x) { return trunc(x); }
K_HD double k_pow(double a, double b) { return pow(a, b); }
K_HD double k_fmod(double a, double b) { return fmod(a, b); }
K_HD double k_fmax(double a, double b) { return fmax(a, b); }
K_HD double k_fmin(double a, double b) { return fmin(a, b); }

K_HD int64_t k_div_euclid(int64_t a, int64_t b) {
    int64_t q = a / b;
    int64_t r = a % b;
    if (r < 0) {
        q += (b > 0 ? -1LL : 1LL);
    }
    return q;
}

// --- 标量值（与 Rust `ir::Value` 逐方法一致） ---
struct KVal {
    union {
        double f;
        int64_t i;
    } u;
    uint8_t tag;

    K_HD static KVal na() {
        KVal v;
        v.u.i = 0;
        v.tag = TAG_NA;
        return v;
    }
    K_HD static KVal make_int(int64_t x) {
        KVal v;
        v.u.i = x;
        v.tag = TAG_INT;
        return v;
    }
    K_HD static KVal make_float(double x) {
        KVal v;
        v.u.f = x;
        v.tag = TAG_FLOAT;
        return v;
    }
    K_HD static KVal make_bool(bool b) {
        KVal v;
        v.u.i = b ? 1LL : 0LL;
        v.tag = TAG_BOOL;
        return v;
    }
    K_HD static KVal make_str(uint16_t id) {
        KVal v;
        v.u.i = (int64_t)id;
        v.tag = TAG_STR;
        return v;
    }

    K_HD bool is_na() const {
        return tag == TAG_NA || (tag == TAG_FLOAT && k_isnan(u.f));
    }
    K_HD bool has_raw_number() const {
        return tag == TAG_INT || tag == TAG_FLOAT;
    }
    K_HD double raw_number() const {
        return tag == TAG_INT ? (double)u.i : u.f;
    }
    K_HD bool int_value(int64_t& out) const {
        if (tag == TAG_INT) {
            out = u.i;
            return true;
        }
        if (tag == TAG_FLOAT) {
            double n = u.f;
            if (k_isfinite(n) && k_trunc(n) == n && n >= -9223372036854775808.0 && n < 9223372036854775808.0) {
                out = (int64_t)n;
                return true;
            }
        }
        return false;
    }
    K_HD static KVal integral(double v) {
        if (k_isfinite(v) && k_trunc(v) == v && v >= -9223372036854775808.0 && v < 9223372036854775808.0) {
            return make_int((int64_t)v);
        }
        return make_float(v);
    }
    K_HD bool positive(double& out) const {
        if (!has_raw_number()) return false;
        double n = raw_number();
        if (k_isfinite(n) && n > 0.0) {
            out = n;
            return true;
        }
        return false;
    }
    K_HD bool as_bool(bool& out) const {
        if (tag == TAG_BOOL) {
            out = (u.i != 0);
            return true;
        }
        return false;
    }
    K_HD bool truth() const {
        return tag == TAG_BOOL && u.i != 0;
    }
    K_HD bool str_id(uint16_t& out) const {
        if (tag == TAG_STR && (uint16_t)u.i != NO_STR) {
            out = (uint16_t)u.i;
            return true;
        }
        return false;
    }
};

// --- 与 Rust `#[repr(C)] struct GpuSummary` 逐字节对齐（128 字节） ---
struct GpuSummary {
    double initial_capital;
    double net_profit;
    double open_profit;
    double final_equity;
    double max_drawdown;
    double max_drawdown_percent;
    double closed_trade_drawdown;
    double max_runup;
    double max_runup_percent;
    double gross_profit;
    double gross_loss;
    double ruin_short;
    int64_t ruin_time;
    int32_t ruin_bar;
    uint32_t closed_trades_count;
    uint32_t open_trades_count;
    uint32_t win_trades;
    uint32_t loss_trades;
    uint32_t overflowed;
};
static_assert(sizeof(GpuSummary) == 128, "GpuSummary ABI size mismatch");

// --- K 线辅助 ---
struct GpuBar {
    int64_t open_time;
    int64_t close_time;
    double open;
    double high;
    double low;
    double close;
    double volume;
};

K_HD double bar_source_field(const GpuBar& b, uint8_t code) {
    switch (code) {
        case 0: return b.open;
        case 1: return b.high;
        case 2: return b.low;
        case 3: return b.close;
        case 4: return b.volume;
        case 5: return (b.high + b.low) / 2.0;
        case 6: return (b.high + b.low + b.close) / 3.0;
        case 7: return (b.open + b.high + b.low + b.close) / 4.0;
        case 8: return (b.high + b.low + 2.0 * b.close) / 4.0;
        default: return b.close;
    }
}

K_HD double bar_source_field_at(
    const double* bar_open,
    const double* bar_high,
    const double* bar_low,
    const double* bar_close,
    const double* bar_volume,
    uint32_t idx,
    uint8_t code
) {
    switch (code) {
        case 0: return bar_open[idx];
        case 1: return bar_high[idx];
        case 2: return bar_low[idx];
        case 3: return bar_close[idx];
        case 4: return bar_volume[idx];
        case 5: return (bar_high[idx] + bar_low[idx]) / 2.0;
        case 6: return (bar_high[idx] + bar_low[idx] + bar_close[idx]) / 3.0;
        case 7: return (bar_open[idx] + bar_high[idx] + bar_low[idx] + bar_close[idx]) / 4.0;
        case 8: return (bar_high[idx] + bar_low[idx] + 2.0 * bar_close[idx]) / 4.0;
        default: return bar_close[idx];
    }
}

K_HD double k_true_range(const GpuBar& b, bool has_prev, double prev_close) {
    double a = b.high - b.low;
    double c1 = has_prev ? k_fabs(b.high - prev_close) : 0.0;
    double c2 = has_prev ? k_fabs(b.low - prev_close) : 0.0;
    return k_fmax(k_fmax(a, c1), c2);
}

// --- PriceTick（逐行对齐 `broker.rs::PriceTick`） ---
struct GpuPriceTick {
    double size;
    double scale;
    double units;

    K_HD static GpuPriceTick make_empty() {
        GpuPriceTick t;
        t.size = 0.0;
        t.scale = 0.0;
        t.units = 0.0;
        return t;
    }

    K_HD static GpuPriceTick create(double sz) {
        double scale = 1.0;
        while (sz > 0.0 && k_isfinite(scale)) {
            double units = k_round(sz * scale);
            if (units / scale == sz) {
                GpuPriceTick t;
                t.size = sz;
                t.scale = scale;
                t.units = units;
                return t;
            }
            scale *= 10.0;
        }
        return make_empty();
    }

    K_HD double snap(double price) const {
        if (units == 0.0) return price;
        double quotient = price * scale / units;
        double whole = k_floor(quotient);
        double tolerance = k_fmax(1e-6, k_fabs(quotient) * (4.0 * K_F64_EPSILON));
        double threshold = (tolerance < 0.05) ? (0.5 - tolerance) : 0.5;
        double ticks = (quotient - whole >= threshold) ? (whole + 1.0) : whole;
        return ticks * units / scale;
    }
};

// --- EquityExtremes（逐行对齐上游 `strategy::EquityExtremes`） ---
struct GpuEquityExtremes {
    double peak_val;
    double trough_val;
    double max_drawdown;
    double max_drawdown_percent;
    double max_runup;
    double max_runup_percent;

    K_HD static GpuEquityExtremes starting_at(double init_cap) {
        GpuEquityExtremes e;
        e.peak_val = init_cap;
        e.trough_val = init_cap;
        e.max_drawdown = 0.0;
        e.max_drawdown_percent = 0.0;
        e.max_runup = 0.0;
        e.max_runup_percent = 0.0;
        return e;
    }

    K_HD void include(double eq) {
        peak_val = k_fmax(peak_val, eq);
        trough_val = k_fmin(trough_val, eq);
        double dd = peak_val - eq;
        double ru = eq - trough_val;
        max_drawdown = k_fmax(max_drawdown, dd);
        max_runup = k_fmax(max_runup, ru);
        if (peak_val > 0.0) {
            max_drawdown_percent = k_fmax(max_drawdown_percent, dd / peak_val * 100.0);
        }
        if (trough_val > 0.0) {
            max_runup_percent = k_fmax(max_runup_percent, ru / trough_val * 100.0);
        }
    }
};

// --- 标量运算（逐行对齐 `cpu.rs`） ---
K_HD KVal k_unary(uint8_t op, KVal v) {
    if (op == 0) { // Neg
        if (v.tag == TAG_INT) return KVal::make_int((int64_t)(0ULL - (uint64_t)v.u.i));
        if (v.has_raw_number()) return KVal::make_float(-v.raw_number());
        return KVal::na();
    }
    if (op == 1) { // Plus
        return v;
    }
    // Not
    return KVal::make_bool(!v.truth());
}

K_HD KVal k_binary(uint8_t op, KVal a, KVal b, uint32_t& overflowed) {
    switch (op) {
        case 0: { // Add
            if (a.tag == TAG_STR && b.tag == TAG_STR) {
                overflowed = 1;
                return KVal::na();
            }
            if (a.tag == TAG_INT && b.tag == TAG_INT) {
                return KVal::make_int((int64_t)((uint64_t)a.u.i + (uint64_t)b.u.i));
            }
            if (a.has_raw_number() && b.has_raw_number()) {
                return KVal::make_float(a.raw_number() + b.raw_number());
            }
            return KVal::na();
        }
        case 1: { // Sub
            if (a.tag == TAG_INT && b.tag == TAG_INT) {
                return KVal::make_int((int64_t)((uint64_t)a.u.i - (uint64_t)b.u.i));
            }
            if (a.has_raw_number() && b.has_raw_number()) {
                return KVal::make_float(a.raw_number() - b.raw_number());
            }
            return KVal::na();
        }
        case 2: { // Mul
            if (a.tag == TAG_INT && b.tag == TAG_INT) {
                return KVal::make_int((int64_t)((uint64_t)a.u.i * (uint64_t)b.u.i));
            }
            if (a.has_raw_number() && b.has_raw_number()) {
                return KVal::make_float(a.raw_number() * b.raw_number());
            }
            return KVal::na();
        }
        case 3: { // Div
            if (a.has_raw_number() && b.has_raw_number()) {
                double y = b.raw_number();
                if (y == 0.0) return KVal::na();
                return KVal::make_float(a.raw_number() / y);
            }
            return KVal::na();
        }
        case 4: { // Mod
            if (a.tag == TAG_INT && b.tag == TAG_INT) {
                if (b.u.i == 0 || (a.u.i == K_I64_MIN && b.u.i == -1LL)) return KVal::na();
                return KVal::make_int(a.u.i % b.u.i);
            }
            if (a.has_raw_number() && b.has_raw_number()) {
                double y = b.raw_number();
                if (y == 0.0) return KVal::na();
                return KVal::make_float(k_fmod(a.raw_number(), y));
            }
            return KVal::na();
        }
        case 5: { // Pow
            if (a.has_raw_number() && b.has_raw_number()) {
                return KVal::make_float(k_pow(a.raw_number(), b.raw_number()));
            }
            return KVal::na();
        }
        default: { // Eq(6), Ne(7), Lt(8), Le(9), Gt(10), Ge(11)
            if (a.is_na() || b.is_na()) return KVal::make_bool(false);
            if (a.has_raw_number() && b.has_raw_number()) {
                double x = a.raw_number();
                double y = b.raw_number();
                switch (op) {
                    case 6: return KVal::make_bool(x == y);
                    case 7: return KVal::make_bool(x != y);
                    case 8: return KVal::make_bool(x < y);
                    case 9: return KVal::make_bool(x <= y);
                    case 10: return KVal::make_bool(x > y);
                    case 11: return KVal::make_bool(x >= y);
                    default: return KVal::make_bool(false);
                }
            }
            bool eq = (a.tag == b.tag) && (a.tag == TAG_FLOAT ? (a.u.f == b.u.f) : (a.u.i == b.u.i));
            return KVal::make_bool(op == 6 ? eq : !eq);
        }
    }
}

K_HD KVal k_cast(uint8_t op, KVal v, bool has_alt, KVal alt) {
    switch (op) {
        case 0: // IsNa
            return KVal::make_bool(v.is_na());
        case 1: // Nz
            if (!v.is_na()) return v;
            if (has_alt && !alt.is_na()) return alt;
            return KVal::make_float(0.0);
        case 2: // ToInt
            if (v.has_raw_number()) {
                double n = v.raw_number();
                if (k_isfinite(n)) return KVal::make_int((int64_t)k_trunc(n));
            }
            return KVal::na();
        case 3: // ToFloat
            return v.has_raw_number() ? KVal::make_float(v.raw_number()) : KVal::na();
        case 4: // ToBool
            if (v.tag == TAG_BOOL) return v;
            return KVal::make_bool(v.has_raw_number() && v.raw_number() != 0.0);
        default:
            return KVal::na();
    }
}

K_HD KVal k_math(uint8_t op, const KVal* vals, uint8_t argc, double mintick) {
    KVal first = (argc > 0) ? vals[0] : KVal::na();
    switch (op) {
        case 0: { // Abs
            if (first.tag == TAG_INT) {
                int64_t x = first.u.i;
                return KVal::make_int(x == K_I64_MIN ? K_I64_MAX : (x < 0 ? -x : x));
            }
            return first.has_raw_number() ? KVal::make_float(k_fabs(first.raw_number())) : KVal::na();
        }
        case 1: return first.has_raw_number() ? KVal::make_float(k_sqrt(first.raw_number())) : KVal::na();
        case 2: return first.has_raw_number() ? KVal::make_float(k_ln(first.raw_number())) : KVal::na();
        case 3: return first.has_raw_number() ? KVal::make_float(k_log10(first.raw_number())) : KVal::na();
        case 4: return first.has_raw_number() ? KVal::make_float(k_exp(first.raw_number())) : KVal::na();
        case 5: return first.has_raw_number() ? KVal::make_float(k_sin(first.raw_number())) : KVal::na();
        case 6: return first.has_raw_number() ? KVal::make_float(k_cos(first.raw_number())) : KVal::na();
        case 7: return first.has_raw_number() ? KVal::make_float(k_tan(first.raw_number())) : KVal::na();
        case 8: return first.has_raw_number() ? KVal::make_float(k_asin(first.raw_number())) : KVal::na();
        case 9: return first.has_raw_number() ? KVal::make_float(k_acos(first.raw_number())) : KVal::na();
        case 10: return first.has_raw_number() ? KVal::make_float(k_atan(first.raw_number())) : KVal::na();
        case 11: return first.has_raw_number() ? KVal::make_float(first.raw_number() * 180.0 / K_PI) : KVal::na();
        case 12: return first.has_raw_number() ? KVal::make_float(first.raw_number() * K_PI / 180.0) : KVal::na();
        case 13: { // Floor
            if (first.has_raw_number() && k_isfinite(first.raw_number())) return KVal::integral(k_floor(first.raw_number()));
            return KVal::na();
        }
        case 14: { // Ceil
            if (first.has_raw_number() && k_isfinite(first.raw_number())) return KVal::integral(k_ceil(first.raw_number()));
            return KVal::na();
        }
        case 15: { // Round
            if (!first.has_raw_number() || !k_isfinite(first.raw_number())) return KVal::na();
            double x = first.raw_number();
            if (argc >= 2 && vals[1].has_raw_number()) {
                double scale = k_pow(10.0, k_round(vals[1].raw_number()));
                return KVal::make_float(k_round(x * scale) / scale);
            }
            return KVal::integral(k_round(x));
        }
        case 16: { // RoundToMintick
            if (first.has_raw_number() && k_isfinite(first.raw_number()) && mintick > 0.0) {
                return KVal::make_float(GpuPriceTick::create(mintick).snap(first.raw_number()));
            }
            return KVal::na();
        }
        case 17: { // Sign
            if (!first.has_raw_number()) return KVal::na();
            double x = first.raw_number();
            return KVal::make_float(x > 0.0 ? 1.0 : (x < 0.0 ? -1.0 : 0.0));
        }
        case 18: { // Pow
            if (argc >= 2 && first.has_raw_number() && vals[1].has_raw_number()) {
                return KVal::make_float(k_pow(first.raw_number(), vals[1].raw_number()));
            }
            return KVal::na();
        }
        case 19: // Max
        case 20: { // Min
            if (argc == 0) return KVal::na();
            bool all_int = true;
            for (uint8_t k = 0; k < argc; ++k) {
                if (!vals[k].has_raw_number()) return KVal::na();
                if (vals[k].tag != TAG_INT) all_int = false;
            }
            bool is_max = (op == 19);
            if (all_int) {
                int64_t best = vals[0].u.i;
                for (uint8_t k = 1; k < argc; ++k) {
                    best = is_max ? (vals[k].u.i > best ? vals[k].u.i : best)
                                  : (vals[k].u.i < best ? vals[k].u.i : best);
                }
                return KVal::make_int(best);
            }
            double best = vals[0].raw_number();
            for (uint8_t k = 1; k < argc; ++k) {
                double n = vals[k].raw_number();
                best = is_max ? k_fmax(best, n) : k_fmin(best, n);
            }
            return KVal::make_float(best);
        }
        case 21: { // Avg
            if (argc == 0) return KVal::na();
            double s = 0.0;
            for (uint8_t k = 0; k < argc; ++k) {
                if (!vals[k].has_raw_number()) return KVal::na();
                s += vals[k].raw_number();
            }
            return KVal::make_float(s / (double)argc);
        }
        default:
            return KVal::na();
    }
}

// 历史偏移解析：返回 0=Na, 1=Index(out), -1=Negative（触发 fail-closed）
K_HD int k_parse_history_offset(KVal v, uint32_t& out) {
    if (!v.has_raw_number()) return 0;
    double n = v.raw_number();
    if (!k_isfinite(n)) return 0;
    KVal iv = KVal::integral(n);
    int64_t idx = 0;
    if (!iv.int_value(idx)) {
        return (n < 0.0) ? -1 : 0;
    }
    if (idx < 0) return -1;
    out = (uint32_t)idx;
    return 1;
}

// --- 有状态 `ta.*` 算子（128 字节固定槽状态 + SoA 合并访存环形缓冲） ---
struct TaSlotState {
    double d[8];
    int64_t i[6];
    int32_t mlen[3];
    uint8_t flags;
    uint8_t last_tag;
    int8_t st_dir;
    uint8_t pad;
};
static_assert(sizeof(TaSlotState) == 128, "TaSlotState size mismatch");

K_HD KVal ta_get_last(const TaSlotState& st) {
    KVal v;
    v.tag = st.last_tag;
    if (v.tag == TAG_FLOAT) {
        v.u.f = st.d[7];
    } else {
        v.u.i = st.i[5];
    }
    return v;
}

K_HD void ta_set_last(TaSlotState& st, KVal v) {
    st.last_tag = v.tag;
    if (v.tag == TAG_FLOAT) {
        st.d[7] = v.u.f;
    } else {
        st.i[5] = v.u.i;
    }
}

K_HD size_t ta_ring_idx(uint32_t slot, uint32_t pos, uint32_t ta_ring_cap, uint32_t batch_len, uint32_t tid) {
    return ((size_t)slot * (size_t)ta_ring_cap + (size_t)pos) * (size_t)batch_len + (size_t)tid;
}

K_HD void ta_push_input(
    TaSlotState& st,
    double* ring_a,
    double* ring_b,
    uint32_t slot,
    uint32_t ta_ring_cap,
    uint32_t batch_len,
    uint32_t tid,
    KVal x
) {
    uint32_t c = (uint32_t)st.i[0];
    uint32_t pos = c % ta_ring_cap;
    size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
    if (x.has_raw_number()) {
        ring_a[idx] = x.raw_number();
        ring_b[idx] = 1.0;
    } else {
        ring_a[idx] = 0.0;
        ring_b[idx] = 0.0;
    }
    st.i[0] = (int64_t)(c + 1);
}

// 按从旧到新顺序求最近 `length` 个非 `na` 值之和（与 `ta.rs::sma` 逐位一致）
K_HD KVal ta_sma_from_ring(
    const TaSlotState& st,
    const double* ring_a,
    const double* ring_b,
    uint32_t slot,
    uint32_t ta_ring_cap,
    uint32_t batch_len,
    uint32_t tid,
    uint32_t length,
    uint32_t& overflowed
) {
    uint32_t total = (uint32_t)st.i[0];
    if (length == 0 || length > total) return KVal::na();
    if (length > ta_ring_cap) {
        overflowed = 1;
        return KVal::na();
    }
    uint32_t avail = total < ta_ring_cap ? total : ta_ring_cap;
    uint32_t found = 0;
    uint32_t start_back = 0;
    for (uint32_t back = 0; back < avail; ++back) {
        uint32_t pos = (total - 1 - back) % ta_ring_cap;
        size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
        if (ring_b[idx] != 0.0) {
            found += 1;
            if (found == length) {
                start_back = back;
                break;
            }
        }
    }
    if (found < length) {
        if (total > ta_ring_cap) {
            overflowed = 1;
        }
        return KVal::na();
    }
    double sum = 0.0;
    for (int64_t back = (int64_t)start_back; back >= 0; --back) {
        uint32_t pos = (total - 1 - (uint32_t)back) % ta_ring_cap;
        size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
        if (ring_b[idx] != 0.0) {
            sum += ring_a[idx];
        }
    }
    return KVal::make_float(sum / (double)length);
}

K_HD KVal ta_extremum_from_ring(
    const TaSlotState& st,
    const double* ring_a,
    const double* ring_b,
    uint32_t slot,
    uint32_t ta_ring_cap,
    uint32_t batch_len,
    uint32_t tid,
    uint32_t length,
    bool is_max,
    uint32_t& overflowed
) {
    uint32_t total = (uint32_t)st.i[0];
    if (length == 0 || length > total) return KVal::na();
    if (length > ta_ring_cap) {
        overflowed = 1;
        return KVal::na();
    }
    uint32_t avail = total < ta_ring_cap ? total : ta_ring_cap;
    uint32_t found = 0;
    uint32_t start_back = 0;
    for (uint32_t back = 0; back < avail; ++back) {
        uint32_t pos = (total - 1 - back) % ta_ring_cap;
        size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
        if (ring_b[idx] != 0.0) {
            found += 1;
            if (found == length) {
                start_back = back;
                break;
            }
        }
    }
    if (found < length) {
        if (total > ta_ring_cap) {
            overflowed = 1;
        }
        return KVal::na();
    }
    bool has_acc = false;
    double acc = 0.0;
    for (int64_t back = (int64_t)start_back; back >= 0; --back) {
        uint32_t pos = (total - 1 - (uint32_t)back) % ta_ring_cap;
        size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
        if (ring_b[idx] != 0.0) {
            double v = ring_a[idx];
            if (!has_acc) {
                acc = v;
                has_acc = true;
            } else {
                acc = is_max ? k_fmax(acc, v) : k_fmin(acc, v);
            }
        }
    }
    return has_acc ? KVal::make_float(acc) : KVal::na();
}

K_HD bool ta_variance_from_ring(
    const TaSlotState& st,
    const double* ring_a,
    const double* ring_b,
    uint32_t slot,
    uint32_t ta_ring_cap,
    uint32_t batch_len,
    uint32_t tid,
    uint32_t length,
    bool biased,
    double& out,
    uint32_t& overflowed
) {
    uint32_t total = (uint32_t)st.i[0];
    if (length == 0 || length > total || (!biased && length <= 1)) return false;
    if (length > ta_ring_cap) {
        overflowed = 1;
        return false;
    }
    double sum = 0.0;
    for (uint32_t k = 0; k < length; ++k) {
        uint32_t pos = (total - length + k) % ta_ring_cap;
        size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
        if (ring_b[idx] == 0.0) return false;
        sum += ring_a[idx];
    }
    double mean = sum / (double)length;
    double sq = 0.0;
    for (uint32_t k = 0; k < length; ++k) {
        uint32_t pos = (total - length + k) % ta_ring_cap;
        size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
        double d = ring_a[idx] - mean;
        sq += d * d;
    }
    double div = biased ? (double)length : (double)(length - 1);
    out = sq / div;
    return true;
}

K_HD bool seeded_ema_advance(int64_t& seen, double& val, bool has_sample, double sample, int64_t length, double& out) {
    if (length <= 0) return false;
    if (has_sample) {
        if (seen < length) {
            val += sample;
            seen += 1;
            if (seen == length) {
                val /= (double)length;
            }
        } else {
            double n = (double)length;
            val = (2.0 * sample + (n - 1.0) * val) / (n + 1.0);
        }
    }
    if (seen == length) {
        out = val;
        return true;
    }
    return false;
}

K_HD void advance_sar_device(
    double& sar,
    double& extreme,
    double& accel,
    bool& below,
    const GpuBar& bar,
    double start,
    double inc,
    double max_af,
    double last_high,
    double last_low,
    bool has_older,
    double older_high,
    double older_low,
    uint32_t index
) {
    bool first_trend_bar = (index == 1);
    sar += accel * (extreme - sar);
    if (below && sar > bar.low) {
        first_trend_bar = true;
        below = false;
        sar = k_fmax(bar.high, extreme);
        extreme = bar.low;
        accel = start;
    } else if (!below && sar < bar.high) {
        first_trend_bar = true;
        below = true;
        sar = k_fmin(bar.low, extreme);
        extreme = bar.high;
        accel = start;
    }
    if (!first_trend_bar) {
        if (below && bar.high > extreme) {
            extreme = bar.high;
            accel = k_fmin(accel + inc, max_af);
        } else if (!below && bar.low < extreme) {
            extreme = bar.low;
            accel = k_fmin(accel + inc, max_af);
        }
    }
    if (below) {
        sar = k_fmin(sar, last_low);
        if (index > 1 && has_older) {
            sar = k_fmin(sar, older_low);
        }
    } else {
        sar = k_fmax(sar, last_high);
        if (index > 1 && has_older) {
            sar = k_fmax(sar, older_high);
        }
    }
}

// 统一 `ta.*` 分派函数（op 编号与 `codegen.rs` 一一对应）
K_HD void ta_eval(
    uint8_t op,
    TaSlotState& st,
    double* ring_a,
    double* ring_b,
    uint32_t slot,
    uint32_t ta_ring_cap,
    uint32_t batch_len,
    uint32_t tid,
    const KVal args[4],
    const GpuBar& bar,
    bool has_prev_close,
    double prev_close,
    KVal out[3],
    uint32_t& overflowed
) {
    out[0] = KVal::na();
    out[1] = KVal::na();
    out[2] = KVal::na();

    switch (op) {
        case 0: { // Sma
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            KVal r = ta_sma_from_ring(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, len, overflowed);
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 1: // Ema
        case 2: { // Rma
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            KVal last = ta_get_last(st);
            KVal r = KVal::na();
            if (len == 0) {
                r = KVal::na();
            } else if (last.has_raw_number()) {
                if (args[0].has_raw_number()) {
                    double alpha = (op == 1) ? (2.0 / ((double)len + 1.0)) : (1.0 / (double)len);
                    r = KVal::make_float(alpha * args[0].raw_number() + (1.0 - alpha) * last.raw_number());
                } else {
                    r = KVal::na();
                }
            } else {
                r = ta_sma_from_ring(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, len, overflowed);
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 3: { // Wma
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            uint32_t total = (uint32_t)st.i[0];
            KVal r = KVal::na();
            if (len > 0 && len <= total) {
                if (len > ta_ring_cap) {
                    overflowed = 1;
                } else {
                    double weighted = 0.0;
                    bool ok = true;
                    for (uint32_t k = 0; k < len; ++k) {
                        uint32_t pos = (total - len + k) % ta_ring_cap;
                        size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
                        if (ring_b[idx] == 0.0) { ok = false; break; }
                        weighted += (double)(k + 1) * ring_a[idx];
                    }
                    if (ok) {
                        double denom = (double)((uint64_t)len * (uint64_t)(len + 1) / 2ULL);
                        r = KVal::make_float(weighted / denom);
                    }
                }
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 4: // Stdev
        case 5: { // Variance
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            bool biased = true;
            args[2].as_bool(biased);
            double var = 0.0;
            KVal r = KVal::na();
            if (ta_variance_from_ring(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, len, biased, var, overflowed)) {
                r = KVal::make_float(op == 4 ? k_sqrt(var) : var);
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 6: // Highest
        case 7: { // Lowest
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            KVal r = ta_extremum_from_ring(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, len, op == 6, overflowed);
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 8: { // Change
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t count = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            uint32_t offset = count > 0 ? count : 1u;
            uint32_t total = (uint32_t)st.i[0];
            KVal r = KVal::na();
            if (total > offset) {
                if (offset + 1 > ta_ring_cap) {
                    overflowed = 1;
                } else {
                    size_t i_cur = ta_ring_idx(slot, (total - 1) % ta_ring_cap, ta_ring_cap, batch_len, tid);
                    size_t i_prev = ta_ring_idx(slot, (total - 1 - offset) % ta_ring_cap, ta_ring_cap, batch_len, tid);
                    if (ring_b[i_cur] != 0.0 && ring_b[i_prev] != 0.0) {
                        r = KVal::make_float(ring_a[i_cur] - ring_a[i_prev]);
                    }
                }
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 9: // Mom
        case 10: { // Roc
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            uint32_t total = (uint32_t)st.i[0];
            KVal r = KVal::na();
            if (len > 0 && total > len) {
                if (len + 1 > ta_ring_cap) {
                    overflowed = 1;
                } else {
                    size_t i_cur = ta_ring_idx(slot, (total - 1) % ta_ring_cap, ta_ring_cap, batch_len, tid);
                    size_t i_prev = ta_ring_idx(slot, (total - 1 - len) % ta_ring_cap, ta_ring_cap, batch_len, tid);
                    if (ring_b[i_cur] != 0.0 && ring_b[i_prev] != 0.0) {
                        double cur = ring_a[i_cur];
                        double prev = ring_a[i_prev];
                        if (op == 9) {
                            r = KVal::make_float(cur - prev);
                        } else if (prev != 0.0) {
                            r = KVal::make_float(100.0 * (cur - prev) / prev);
                        }
                    }
                }
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 11: { // Rsi
            // d[0]=prev_valid, d[1]=gain_last, d[2]=loss_last, i[0]=rma_count, flags: 1=has_prev, 2=has_gain, 4=has_loss
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            if (!args[0].has_raw_number()) {
                out[0] = ta_get_last(st);
                return;
            }
            double now = args[0].raw_number();
            if ((st.flags & 1u) == 0u) {
                st.d[0] = now;
                st.flags |= 1u;
                ta_set_last(st, KVal::na());
                out[0] = KVal::na();
                return;
            }
            double before = st.d[0];
            st.d[0] = now;
            double chg = now - before;
            double g_in = k_fmax(chg, 0.0);
            double l_in = k_fmax(-chg, 0.0);
            uint32_t cnt = (uint32_t)st.i[0];
            if (len > ta_ring_cap) {
                overflowed = 1;
                return;
            }
            uint32_t pos = cnt % ta_ring_cap;
            size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
            ring_a[idx] = g_in;
            ring_b[idx] = l_in;
            cnt += 1;
            st.i[0] = (int64_t)cnt;

            bool has_g = false, has_l = false;
            double g_val = 0.0, l_val = 0.0;
            if (len > 0) {
                if (st.flags & 2u) {
                    double alpha = 1.0 / (double)len;
                    g_val = alpha * g_in + (1.0 - alpha) * st.d[1];
                    has_g = true;
                } else if (cnt >= len) {
                    double s = 0.0;
                    for (uint32_t k = 0; k < len; ++k) {
                        uint32_t p = (cnt - len + k) % ta_ring_cap;
                        s += ring_a[ta_ring_idx(slot, p, ta_ring_cap, batch_len, tid)];
                    }
                    g_val = s / (double)len;
                    has_g = true;
                }
                if (has_g) { st.d[1] = g_val; st.flags |= 2u; }

                if (st.flags & 4u) {
                    double alpha = 1.0 / (double)len;
                    l_val = alpha * l_in + (1.0 - alpha) * st.d[2];
                    has_l = true;
                } else if (cnt >= len) {
                    double s = 0.0;
                    for (uint32_t k = 0; k < len; ++k) {
                        uint32_t p = (cnt - len + k) % ta_ring_cap;
                        s += ring_b[ta_ring_idx(slot, p, ta_ring_cap, batch_len, tid)];
                    }
                    l_val = s / (double)len;
                    has_l = true;
                }
                if (has_l) { st.d[2] = l_val; st.flags |= 4u; }
            }
            KVal r = KVal::na();
            if (has_g && has_l) {
                if (l_val == 0.0) {
                    r = KVal::make_float(100.0);
                } else {
                    r = KVal::make_float(100.0 - 100.0 / (1.0 + g_val / l_val));
                }
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 12: { // Macd
            int64_t fast = 0, slow = 0, sig = 0;
            args[1].int_value(fast);
            args[2].int_value(slow);
            args[3].int_value(sig);
            if ((st.flags & 1u) == 0u) {
                st.mlen[0] = (int32_t)fast;
                st.mlen[1] = (int32_t)slow;
                st.mlen[2] = (int32_t)sig;
                st.flags |= 1u;
            } else if (st.mlen[0] != (int32_t)fast || st.mlen[1] != (int32_t)slow || st.mlen[2] != (int32_t)sig) {
                overflowed = 1;
                return;
            }
            bool has_s = args[0].has_raw_number();
            double sample = has_s ? args[0].raw_number() : 0.0;
            double f_v = 0.0, s_v = 0.0, sig_v = 0.0;
            bool has_f = seeded_ema_advance(st.i[0], st.d[0], has_s, sample, fast, f_v);
            bool has_sl = seeded_ema_advance(st.i[1], st.d[1], has_s, sample, slow, s_v);
            bool has_line = has_f && has_sl;
            double line_v = has_line ? (f_v - s_v) : 0.0;
            bool has_sig = seeded_ema_advance(st.i[2], st.d[2], has_s && has_line, line_v, sig, sig_v);
            if (has_line) out[0] = KVal::make_float(line_v);
            if (has_sig) out[1] = KVal::make_float(sig_v);
            if (has_line && has_sig) out[2] = KVal::make_float(line_v - sig_v);
            return;
        }
        case 13: // Cross
        case 14: // Crossover
        case 15: { // Crossunder
            bool crossed = false;
            if ((st.flags & 4u) != 0u) {
                bool has_pa = (st.flags & 1u) != 0u;
                bool has_pb = (st.flags & 2u) != 0u;
                if (has_pa && has_pb && args[0].has_raw_number() && args[1].has_raw_number()) {
                    double a = args[0].raw_number();
                    double b = args[1].raw_number();
                    double pa = st.d[0];
                    double pb = st.d[1];
                    bool over = (a > b) && (pa <= pb);
                    bool under = (a < b) && (pa >= pb);
                    if (op == 14) crossed = over;
                    else if (op == 15) crossed = under;
                    else crossed = over || under;
                }
            }
            st.flags = 4u;
            if (args[0].has_raw_number()) { st.d[0] = args[0].raw_number(); st.flags |= 1u; }
            if (args[1].has_raw_number()) { st.d[1] = args[1].raw_number(); st.flags |= 2u; }
            out[0] = KVal::make_bool(crossed);
            return;
        }
        case 16: { // Sar
            double start = args[0].has_raw_number() ? args[0].raw_number() : 0.02;
            double inc = args[1].has_raw_number() ? args[1].raw_number() : 0.02;
            double max_af = args[2].has_raw_number() ? args[2].raw_number() : 0.2;
            uint32_t index = (uint32_t)st.i[0];
            double last_h = st.d[3];
            double last_l = st.d[4];
            double last_c = st.d[5];
            bool has_older = (index >= 2);
            double older_h = st.d[6];
            double older_l = st.d[7];
            double val = k_nan();
            if (index == 1) {
                bool below = bar.close > last_c;
                double sar = below ? last_l : last_h;
                double extreme = below ? bar.high : bar.low;
                double accel = start;
                advance_sar_device(sar, extreme, accel, below, bar, start, inc, max_af, last_h, last_l, has_older, older_h, older_l, index);
                st.d[0] = sar;
                st.d[1] = extreme;
                st.d[2] = accel;
                st.flags = (uint8_t)(1u | (below ? 2u : 0u));
                val = sar;
            } else if ((st.flags & 1u) != 0u) {
                double sar = st.d[0];
                double extreme = st.d[1];
                double accel = st.d[2];
                bool below = (st.flags & 2u) != 0u;
                advance_sar_device(sar, extreme, accel, below, bar, start, inc, max_af, last_h, last_l, has_older, older_h, older_l, index);
                st.d[0] = sar;
                st.d[1] = extreme;
                st.d[2] = accel;
                st.flags = (uint8_t)(1u | (below ? 2u : 0u));
                val = sar;
            }
            if (index >= 1) {
                st.d[6] = last_h;
                st.d[7] = last_l;
            }
            st.d[3] = bar.high;
            st.d[4] = bar.low;
            st.d[5] = bar.close;
            st.i[0] = (int64_t)(index + 1);
            out[0] = k_isfinite(val) ? KVal::make_float(val) : KVal::na();
            return;
        }
        case 17: { // Supertrend
            double factor = args[0].has_raw_number() ? args[0].raw_number() : 3.0;
            double period = args[1].has_raw_number() ? args[1].raw_number() : 10.0;
            uint32_t seen = (uint32_t)st.i[0];
            double tr = k_true_range(bar, seen > 0, st.d[3]);
            uint32_t len = (uint32_t)k_fmax(period, 1.0);
            double prev_c = st.d[3];
            st.d[3] = bar.close;
            seen += 1;
            st.i[0] = (int64_t)seen;
            if (seen <= len) {
                st.d[2] += tr;
                if (seen < len) {
                    out[0] = KVal::na();
                    out[1] = KVal::make_float(1.0);
                    return;
                }
                st.d[2] /= (double)len;
            } else {
                st.d[2] = (st.d[2] * ((double)len - 1.0) + tr) / (double)len;
            }
            double mid = (bar.high + bar.low) / 2.0;
            double upper = mid + factor * st.d[2];
            double lower = mid - factor * st.d[2];
            if (seen == len || upper < st.d[0] || prev_c > st.d[0]) {
                st.d[0] = upper;
            }
            if (seen == len || lower > st.d[1] || prev_c < st.d[1]) {
                st.d[1] = lower;
            }
            if (st.st_dir == 1 && bar.close > st.d[0]) {
                st.st_dir = -1;
            } else if (st.st_dir == -1 && bar.close >= st.d[1]) {
                st.st_dir = -1;
            } else {
                st.st_dir = 1;
            }
            double line = (st.st_dir == -1) ? st.d[1] : st.d[0];
            out[0] = KVal::make_float(line);
            out[1] = KVal::make_float((double)st.st_dir);
            return;
        }
        case 18: { // Atr
            int64_t ln = 14;
            args[0].int_value(ln);
            uint32_t len = (ln > 0) ? (uint32_t)ln : 0u;
            uint32_t cnt = (uint32_t)st.i[0];
            double range = k_true_range(bar, cnt > 0, st.d[0]);
            st.d[0] = bar.close;
            cnt += 1;
            st.i[0] = (int64_t)cnt;
            st.d[1] += range;
            KVal r = KVal::na();
            if (len == 0 || cnt < len) {
                st.flags &= ~1u;
            } else if (cnt == len) {
                double v = st.d[1] / (double)len;
                st.d[2] = v;
                st.flags |= 1u;
                r = KVal::make_float(v);
            } else if (st.flags & 1u) {
                double v = (st.d[2] * ((double)len - 1.0) + range) / (double)len;
                st.d[2] = v;
                r = KVal::make_float(v);
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 19: { // Bb
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            double mult = args[2].has_raw_number() ? args[2].raw_number() : 2.0;
            KVal basis_v = ta_sma_from_ring(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, len, overflowed);
            double var = 0.0;
            bool has_var = ta_variance_from_ring(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, len, true, var, overflowed);
            out[0] = basis_v;
            if (basis_v.has_raw_number() && has_var) {
                double b = basis_v.raw_number();
                double d = k_sqrt(var);
                out[1] = KVal::make_float(b + mult * d);
                out[2] = KVal::make_float(b - mult * d);
            }
            return;
        }
        case 20: // PivotHigh
        case 21: { // PivotLow
            bool high = (op == 20);
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t l_in = 0, r_in = 0;
            uint32_t left = (args[1].int_value(l_in) && l_in >= 0) ? (uint32_t)l_in : 0u;
            uint32_t right = (args[2].int_value(r_in) && r_in >= 0) ? (uint32_t)r_in : 0u;
            uint32_t total = (uint32_t)st.i[0];
            uint32_t span = left + right + 1u;
            KVal res = KVal::na();
            if (total >= span) {
                if (span > ta_ring_cap) {
                    overflowed = 1;
                } else {
                    uint32_t newest = total - 1u;
                    uint32_t center_idx = newest - right;
                    uint32_t start = center_idx - left;
                    size_t c_slot = ta_ring_idx(slot, center_idx % ta_ring_cap, ta_ring_cap, batch_len, tid);
                    if (ring_b[c_slot] != 0.0) {
                        double center = ring_a[c_slot];
                        bool ok = true;
                        for (uint32_t k = start; k < center_idx; ++k) {
                            size_t idx = ta_ring_idx(slot, k % ta_ring_cap, ta_ring_cap, batch_len, tid);
                            if (ring_b[idx] == 0.0) { ok = false; break; }
                            double other = ring_a[idx];
                            if (high ? (other > center) : (other < center)) { ok = false; break; }
                        }
                        if (ok) {
                            for (uint32_t k = center_idx + 1u; k <= newest; ++k) {
                                size_t idx = ta_ring_idx(slot, k % ta_ring_cap, ta_ring_cap, batch_len, tid);
                                if (ring_b[idx] == 0.0) { ok = false; break; }
                                double other = ring_a[idx];
                                if (high ? (other >= center) : (other <= center)) { ok = false; break; }
                            }
                        }
                        if (ok) res = KVal::make_float(center);
                    }
                }
            }
            ta_set_last(st, res);
            out[0] = res;
            return;
        }
        case 22: { // Stoch
            int64_t ln = 0;
            uint32_t len = (args[3].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            uint32_t cnt = (uint32_t)st.i[0];
            uint32_t pos = cnt % ta_ring_cap;
            size_t idx = ta_ring_idx(slot, pos, ta_ring_cap, batch_len, tid);
            if (!args[0].has_raw_number() || !args[1].has_raw_number() || !args[2].has_raw_number()) {
                ring_a[idx] = k_nan();
                ring_b[idx] = k_nan();
                st.i[0] = (int64_t)(cnt + 1u);
                out[0] = KVal::na();
                return;
            }
            double src = args[0].raw_number();
            ring_a[idx] = args[1].raw_number();
            ring_b[idx] = args[2].raw_number();
            cnt += 1u;
            st.i[0] = (int64_t)cnt;
            if (len == 0 || len > cnt) {
                out[0] = KVal::na();
                return;
            }
            if (len > ta_ring_cap) {
                overflowed = 1;
                return;
            }
            double highest = -k_inf();
            double lowest = k_inf();
            for (uint32_t k = 0; k < len; ++k) {
                uint32_t p = (cnt - len + k) % ta_ring_cap;
                size_t si = ta_ring_idx(slot, p, ta_ring_cap, batch_len, tid);
                double hv = ring_a[si];
                double lv = ring_b[si];
                if (k_isnan(hv) || k_isnan(lv)) {
                    out[0] = KVal::na();
                    return;
                }
                highest = k_fmax(highest, hv);
                lowest = k_fmin(lowest, lv);
            }
            if (k_isfinite(highest) && k_isfinite(lowest) && highest != lowest) {
                double val = 100.0 * (src - lowest) / (highest - lowest);
                if (k_isfinite(val)) {
                    out[0] = KVal::make_float(val);
                    return;
                }
            }
            out[0] = KVal::na();
            return;
        }
        case 23: // Rising
        case 24: { // Falling
            bool rising = (op == 23);
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            uint32_t total = (uint32_t)st.i[0];
            bool ok = false;
            if (len > 0 && total >= len + 1u) {
                if (len + 1u > ta_ring_cap) {
                    overflowed = 1;
                } else {
                    size_t c_idx = ta_ring_idx(slot, (total - 1u) % ta_ring_cap, ta_ring_cap, batch_len, tid);
                    if (ring_b[c_idx] != 0.0) {
                        double cur = ring_a[c_idx];
                        ok = true;
                        for (uint32_t k = 0; k < len; ++k) {
                            uint32_t p = (total - (len + 1u) + k) % ta_ring_cap;
                            size_t pi = ta_ring_idx(slot, p, ta_ring_cap, batch_len, tid);
                            if (ring_b[pi] == 0.0) { ok = false; break; }
                            double prev = ring_a[pi];
                            if (rising ? !(cur > prev) : !(cur < prev)) { ok = false; break; }
                        }
                    }
                }
            }
            KVal r = KVal::make_bool(ok);
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 25: { // Cum
            double prev = (st.flags & 1u) ? st.d[0] : 0.0;
            double add = args[0].has_raw_number() ? args[0].raw_number() : 0.0;
            double next = prev + add;
            st.d[0] = next;
            st.flags |= 1u;
            KVal r = KVal::make_float(next);
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 26: { // Fixnan
            KVal r = args[0].has_raw_number() ? args[0] : ta_get_last(st);
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 27: { // BarsSince
            bool cond = false;
            KVal r = KVal::na();
            if (args[0].as_bool(cond) && cond) {
                st.i[0] = 0;
                st.flags |= 1u;
                r = KVal::make_int(0);
            } else if (st.flags & 1u) {
                st.i[0] += 1;
                r = KVal::make_int(st.i[0]);
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 28: { // Linreg
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0, offset = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            args[2].int_value(offset);
            uint32_t total = (uint32_t)st.i[0];
            KVal r = KVal::na();
            if (len > 0 && len <= total) {
                if (len > ta_ring_cap) {
                    overflowed = 1;
                } else {
                    double count = (double)len;
                    double mean_x = (count - 1.0) / 2.0;
                    double sum_y = 0.0;
                    bool ok = true;
                    for (uint32_t k = 0; k < len; ++k) {
                        uint32_t p = (total - len + k) % ta_ring_cap;
                        size_t pi = ta_ring_idx(slot, p, ta_ring_cap, batch_len, tid);
                        if (ring_b[pi] == 0.0) { ok = false; break; }
                        sum_y += ring_a[pi];
                    }
                    if (ok) {
                        double mean_y = sum_y / count;
                        double cov = 0.0, spread = 0.0;
                        for (uint32_t k = 0; k < len; ++k) {
                            uint32_t p = (total - len + k) % ta_ring_cap;
                            size_t pi = ta_ring_idx(slot, p, ta_ring_cap, batch_len, tid);
                            double dx = (double)k - mean_x;
                            cov += dx * (ring_a[pi] - mean_y);
                            spread += dx * dx;
                        }
                        double slope = (spread == 0.0) ? 0.0 : (cov / spread);
                        double intercept = mean_y - slope * mean_x;
                        r = KVal::make_float(intercept + slope * (count - 1.0 - (double)offset));
                    }
                }
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 29: { // MathSum
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            uint32_t total = (uint32_t)st.i[0];
            KVal r = KVal::na();
            if (len > 0 && len <= total) {
                if (len > ta_ring_cap) {
                    overflowed = 1;
                } else {
                    double sum = 0.0;
                    bool ok = true;
                    for (uint32_t k = 0; k < len; ++k) {
                        uint32_t p = (total - len + k) % ta_ring_cap;
                        size_t pi = ta_ring_idx(slot, p, ta_ring_cap, batch_len, tid);
                        if (ring_b[pi] == 0.0) { ok = false; break; }
                        sum += ring_a[pi];
                    }
                    if (ok) r = KVal::make_float(sum);
                }
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 30: // Max
        case 31: { // Min
            KVal r = KVal::na();
            if (!args[0].has_raw_number()) {
                if (st.flags & 1u) r = KVal::make_float(st.d[0]);
            } else {
                double v = args[0].raw_number();
                double next = (st.flags & 1u) ? (op == 30 ? k_fmax(st.d[0], v) : k_fmin(st.d[0], v)) : v;
                st.d[0] = next;
                st.flags |= 1u;
                r = KVal::make_float(next);
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 32: { // Range
            ta_push_input(st, ring_a, ring_b, slot, ta_ring_cap, batch_len, tid, args[0]);
            int64_t ln = 0;
            uint32_t len = (args[1].int_value(ln) && ln > 0) ? (uint32_t)ln : 0u;
            uint32_t total = (uint32_t)st.i[0];
            KVal r = KVal::na();
            if (len > 0 && len <= total) {
                if (len > ta_ring_cap) {
                    overflowed = 1;
                } else {
                    double hi = -k_inf();
                    double lo = k_inf();
                    bool ok = true;
                    for (uint32_t k = 0; k < len; ++k) {
                        uint32_t p = (total - len + k) % ta_ring_cap;
                        size_t pi = ta_ring_idx(slot, p, ta_ring_cap, batch_len, tid);
                        if (ring_b[pi] == 0.0) { ok = false; break; }
                        double n = ring_a[pi];
                        hi = k_fmax(hi, n);
                        lo = k_fmin(lo, n);
                    }
                    if (ok) r = KVal::make_float(hi - lo);
                }
            }
            ta_set_last(st, r);
            out[0] = r;
            return;
        }
        case 33: { // TrCall
            bool handle_na = false;
            bool has_flag = args[0].as_bool(handle_na);
            if (has_prev_close) {
                out[0] = KVal::make_float(k_true_range(bar, true, prev_close));
            } else if (has_flag && handle_na) {
                out[0] = KVal::make_float(k_true_range(bar, false, 0.0));
            } else {
                out[0] = KVal::na();
            }
            return;
        }
        default:
            return;
    }
}

// --- 撮合核心（逐行对齐 `src/broker.rs::CompactBroker` 与阶段 P 证明 P1–P4） ---
static constexpr uint8_t OK_ENTRY = 0;
static constexpr uint8_t OK_ORDER = 1;
static constexpr uint8_t OK_EXIT = 2;
static constexpr uint8_t OK_CLOSE = 3;
static constexpr uint8_t OK_CLOSE_ALL = 4;

static constexpr uint8_t OCA_NONE = 0;
static constexpr uint8_t OCA_CANCEL = 1;
static constexpr uint8_t OCA_REDUCE = 2;

static constexpr uint8_t ORD_HAS_QTY = 1u << 0;
static constexpr uint8_t ORD_HAS_QTY_PCT = 1u << 1;
static constexpr uint8_t ORD_HAS_LIMIT = 1u << 2;
static constexpr uint8_t ORD_HAS_STOP = 1u << 3;
static constexpr uint8_t ORD_HAS_PROFIT_TICKS = 1u << 4;
static constexpr uint8_t ORD_HAS_LOSS_TICKS = 1u << 5;

static constexpr uint8_t RISK_NONE = 0;
static constexpr uint8_t RISK_CASH = 1;
static constexpr uint8_t RISK_PCT = 2;

static constexpr uint8_t HALT_RUNNING = 0;
static constexpr uint8_t HALT_FOR_THE_DAY = 1;
static constexpr uint8_t HALT_FOREVER = 2;

static constexpr uint8_t SEL_ALL = 0;
static constexpr uint8_t SEL_SIDE = 1;
static constexpr uint8_t SEL_ENTRY_ID = 2;
static constexpr uint8_t SEL_ENTRY_KEY = 3;

struct GpuBinding {
    uint32_t entry;
    uint8_t reduced;
    uint8_t pad[3];
};

struct GpuOpenTrade {
    uint32_t entry_key;
    uint16_t entry_id;
    uint8_t is_long;
    uint8_t pad;
    uint32_t entry_bar;
    uint32_t pad2;
    double quantity;
    double entry_price;
    double entry_commission;
};

struct GpuOrder {
    uint8_t kind;
    uint8_t is_long;
    uint8_t oca_kind;
    uint8_t flags;
    uint16_t id;
    uint16_t from_entry;
    uint16_t oca_name;
    uint16_t binding_len;
    uint32_t sequence;
    uint32_t entry_key;
    uint32_t pad;
    double quantity;
    double quantity_percent;
    double limit;
    double stop;
    double profit_ticks;
    double loss_ticks;
    GpuBinding bindings[GPU_BINDING_CAP];

    K_HD bool is_entry_like() const {
        return kind == OK_ENTRY || kind == OK_ORDER;
    }
    K_HD bool is_market() const {
        if (kind == OK_ENTRY || kind == OK_ORDER) {
            return (flags & (ORD_HAS_LIMIT | ORD_HAS_STOP)) == 0;
        }
        return kind == OK_CLOSE || kind == OK_CLOSE_ALL;
    }
    K_HD bool bind(uint32_t entry) {
        for (uint16_t k = 0; k < binding_len; ++k) {
            if (bindings[k].entry == entry) return true;
        }
        if (binding_len >= GPU_BINDING_CAP) return false;
        bindings[binding_len].entry = entry;
        bindings[binding_len].reduced = 0;
        binding_len += 1;
        return true;
    }
    K_HD bool has_binding(uint32_t entry) const {
        for (uint16_t k = 0; k < binding_len; ++k) {
            if (bindings[k].entry == entry) return true;
        }
        return false;
    }
    K_HD bool covers(const GpuOpenTrade& t) const {
        for (uint16_t k = 0; k < binding_len; ++k) {
            if (bindings[k].entry == t.entry_key && bindings[k].reduced == 0) return true;
        }
        return false;
    }
    K_HD double exit_quantity(const GpuOpenTrade& t) const {
        if (flags & ORD_HAS_QTY) return quantity;
        if (flags & ORD_HAS_QTY_PCT) return t.quantity * quantity_percent / 100.0;
        return t.quantity;
    }
};

struct GpuMarketOrder {
    uint8_t kind;
    uint8_t is_long;
    uint8_t oca_kind;
    uint8_t flags;
    uint16_t id;
    uint16_t oca_name;
    uint32_t sequence;
    uint32_t entry_key;
    double quantity;
    double quantity_percent;
};

struct GpuBarContext {
    GpuBar bar;
    uint32_t bar_index;
    double mintick;
};

struct GpuTrigger {
    uint8_t action; // 0=FillEntry, 1=Activate, 2=Exit, 3=Ruin
    uint8_t via_stop;
    uint16_t order_idx;
    uint16_t trade_idx;
    uint16_t pad;
    uint32_t sequence;
    double price;
    double distance;
};

K_HD bool k_reach(double level, bool at_or_above, double p0, double p1, double& hit_price, double& hit_dist) {
    if (at_or_above) {
        if (p0 >= level) { hit_price = p0; hit_dist = 0.0; return true; }
        if (p1 >= level) { hit_price = level; hit_dist = level - p0; return true; }
    } else {
        if (p0 <= level) { hit_price = p0; hit_dist = 0.0; return true; }
        if (p1 <= level) { hit_price = level; hit_dist = p0 - level; return true; }
    }
    return false;
}

K_HD bool k_stop_hit(double level, bool buy, double from, double to, bool has_prior, double prior, double& hit_price, double& hit_dist) {
    if (has_prior) {
        double dp = 0.0, dd = 0.0;
        if (k_reach(level, buy, prior, prior, dp, dd)) {
            hit_price = from;
            hit_dist = 0.0;
            return true;
        }
    }
    return k_reach(level, buy, from, to, hit_price, hit_dist);
}

K_HD void k_consider(bool& has_best, GpuTrigger& best, const GpuTrigger& cand) {
    if (has_best) {
        if (best.distance < cand.distance || (best.distance == cand.distance && best.sequence <= cand.sequence)) {
            return;
        }
    }
    has_best = true;
    best = cand;
}

K_HD bool k_risk_limit_reached(uint8_t kind, double amount, double loss, double peak) {
    if (kind == RISK_CASH) return loss >= amount - K_EPSILON;
    if (kind == RISK_PCT) return peak > 0.0 && (loss / peak * 100.0) >= amount - K_EPSILON;
    return false;
}

struct GpuBroker {
    GpuOpenTrade open_trades[GPU_OPEN_CAP];
    GpuOrder orders[GPU_ORDER_CAP];
    uint32_t open_len;
    uint32_t order_len;

    double net_profit;
    double closed_equity_peak;
    double closed_trade_drawdown;
    uint32_t closed_count;
    uint32_t win_count;
    uint32_t loss_count;
    uint32_t rejected_count;
    double gross_profit;
    double gross_loss;
    double last_closed_profit;
    uint8_t has_last_closed_profit;
    uint8_t has_last_close;
    uint8_t has_ruin;
    uint8_t halt;

    GpuEquityExtremes extremes;
    double last_close;
    GpuPriceTick tick;
    uint32_t next_sequence;
    uint32_t batch_start;
    uint32_t next_entry;

    // 风控规则
    int8_t risk_allowed_dir; // -1=None, 1=Long, 0=Short
    uint8_t risk_has_max_pos;
    uint8_t risk_dd_kind;
    uint8_t risk_intraday_loss_kind;
    uint8_t risk_has_max_intraday_fills;
    uint8_t risk_has_max_cons_loss_days;
    uint8_t has_day;
    uint8_t pad_r;
    double risk_max_pos;
    double risk_dd_val;
    double risk_intraday_loss_val;
    uint32_t risk_max_intraday_fills;
    uint32_t risk_max_cons_loss_days;

    // 日切状态
    int64_t day_number;
    double day_start_equity;
    double day_peak_equity;
    double day_last_equity;
    uint32_t day_fills;
    uint32_t consecutive_loss_days;

    double mark;
    int32_t ruin_bar;
    uint32_t overflowed;
    int64_t ruin_time;
    double ruin_short;

    K_HD void init() {
        open_len = 0;
        order_len = 0;
        net_profit = 0.0;
        closed_equity_peak = 0.0;
        closed_trade_drawdown = 0.0;
        closed_count = 0;
        win_count = 0;
        loss_count = 0;
        rejected_count = 0;
        gross_profit = 0.0;
        gross_loss = 0.0;
        last_closed_profit = 0.0;
        has_last_closed_profit = 0;
        has_last_close = 0;
        has_ruin = 0;
        halt = HALT_RUNNING;
        extremes = GpuEquityExtremes::starting_at(STRAT_INITIAL_CAPITAL);
        last_close = 0.0;
        tick = GpuPriceTick::make_empty();
        next_sequence = 0;
        batch_start = 0;
        next_entry = 0;

        risk_allowed_dir = -1;
        risk_has_max_pos = 0;
        risk_dd_kind = RISK_NONE;
        risk_intraday_loss_kind = RISK_NONE;
        risk_has_max_intraday_fills = 0;
        risk_has_max_cons_loss_days = 0;
        has_day = 0;
        risk_max_pos = 0.0;
        risk_dd_val = 0.0;
        risk_intraday_loss_val = 0.0;
        risk_max_intraday_fills = 0;
        risk_max_cons_loss_days = 0;

        day_number = 0;
        day_start_equity = STRAT_INITIAL_CAPITAL;
        day_peak_equity = STRAT_INITIAL_CAPITAL;
        day_last_equity = STRAT_INITIAL_CAPITAL;
        day_fills = 0;
        consecutive_loss_days = 0;

        mark = 0.0;
        ruin_bar = -1;
        overflowed = 0;
        ruin_time = 0;
        ruin_short = 0.0;
    }

    K_HD double position_size() const {
        double sum = 0.0;
        for (uint32_t i = 0; i < open_len; ++i) {
            sum += open_trades[i].is_long ? open_trades[i].quantity : -open_trades[i].quantity;
        }
        return sum;
    }

    K_HD double average_price() const {
        double total = 0.0;
        for (uint32_t i = 0; i < open_len; ++i) total += open_trades[i].quantity;
        if (total <= 0.0) return 0.0;
        double weighted = 0.0;
        for (uint32_t i = 0; i < open_len; ++i) weighted += open_trades[i].entry_price * open_trades[i].quantity;
        return weighted / total;
    }

    K_HD double open_entry_commission() const {
        double sum = 0.0;
        for (uint32_t i = 0; i < open_len; ++i) sum += open_trades[i].entry_commission;
        return sum;
    }

    K_HD double open_profit(double price) const {
        double sum = 0.0;
        for (uint32_t i = 0; i < open_len; ++i) {
            double dir = open_trades[i].is_long ? 1.0 : -1.0;
            sum += dir * (price - open_trades[i].entry_price) * open_trades[i].quantity;
        }
        return sum;
    }

    K_HD double equity(double price) const {
        return STRAT_INITIAL_CAPITAL + net_profit + open_profit(price) - open_entry_commission();
    }

    K_HD double last_open_profit_net() const {
        return open_profit(has_last_close ? last_close : 0.0) - open_entry_commission();
    }

    K_HD GpuEquityExtremes equity_extremes(double price) const {
        GpuEquityExtremes e = extremes;
        e.include(equity(price));
        return e;
    }

    K_HD void record_equity(double close) {
        last_close = close;
        has_last_close = 1;
        extremes.include(equity(close));
    }

    K_HD double margin_ratio(bool is_long) const {
        return (is_long ? STRAT_MARGIN_LONG : STRAT_MARGIN_SHORT) / 100.0;
    }

    K_HD double margin_equity(double price) const {
        return STRAT_INITIAL_CAPITAL + net_profit + open_profit(price);
    }

    K_HD double slipped(double price, bool buying, double mintick) const {
        double amt = (double)STRAT_SLIPPAGE * mintick;
        return buying ? (price + amt) : (price - amt);
    }

    K_HD double default_quantity(double price) const {
        if (price <= 0.0) return 0.0;
        if (STRAT_QTY_TYPE == 0) return STRAT_QTY_VALUE;
        if (STRAT_QTY_TYPE == 1) return STRAT_QTY_VALUE / price;
        return k_fmax(equity(price), 0.0) * STRAT_QTY_VALUE / 100.0 / price;
    }

    K_HD double commission(double qty, double price, bool charges_order) const {
        if (STRAT_COMM_TYPE == 0) return qty * price * STRAT_COMM_VALUE / 100.0;
        if (STRAT_COMM_TYPE == 1) return qty * STRAT_COMM_VALUE;
        return charges_order ? STRAT_COMM_VALUE : 0.0;
    }

    K_HD void remove_order(uint32_t idx, GpuOrder& out) {
        out = orders[idx];
        for (uint32_t i = idx; i + 1 < order_len; ++i) {
            orders[i] = orders[i + 1];
        }
        order_len -= 1;
    }

    K_HD void push_order(const GpuOrder& ord) {
        if (order_len >= GPU_ORDER_CAP) {
            overflowed = 1;
            return;
        }
        orders[order_len] = ord;
        order_len += 1;
    }

    K_HD void remove_open_trade(uint32_t idx) {
        for (uint32_t i = idx; i + 1 < open_len; ++i) {
            open_trades[i] = open_trades[i + 1];
        }
        open_len -= 1;
    }

    K_HD void note_fill() {
        if (has_day) day_fills += 1;
    }

    K_HD void adjust_last_trade_stats(double old_p, double new_p) {
        if (old_p > 0.0) {
            if (win_count > 0) win_count -= 1;
            gross_profit -= old_p;
        } else if (old_p < 0.0) {
            if (loss_count > 0) loss_count -= 1;
            gross_loss += old_p;
        }
        if (new_p > 0.0) {
            win_count += 1;
            gross_profit += new_p;
        } else if (new_p < 0.0) {
            loss_count += 1;
            gross_loss -= new_p;
        }
    }

    K_HD bool settle(
        uint8_t sel_kind,
        bool sel_bool,
        uint16_t sel_u16,
        uint32_t sel_u32,
        bool has_qty,
        double qty_limit,
        double price
    ) {
        double remaining = has_qty ? qty_limit : k_inf();
        bool charged_order = false;
        uint32_t idx = 0;
        while (idx < open_len && remaining > K_EPSILON) {
            const GpuOpenTrade& t = open_trades[idx];
            bool match = true;
            if (sel_kind == SEL_SIDE) match = ((t.is_long != 0) == sel_bool);
            else if (sel_kind == SEL_ENTRY_ID) match = (t.entry_id == sel_u16);
            else if (sel_kind == SEL_ENTRY_KEY) match = (t.entry_key == sel_u32);
            if (!match) {
                idx += 1;
                continue;
            }
            double closing = k_fmin(t.quantity, remaining);
            double entry_share = t.entry_commission * (closing / t.quantity);
            double exit_comm = commission(closing, price, !charged_order);
            charged_order = true;
            double dir = t.is_long ? 1.0 : -1.0;
            double profit = (price - t.entry_price) * dir * closing - entry_share - exit_comm;
            closed_count += 1;
            net_profit += profit;
            if (net_profit > closed_equity_peak) {
                closed_equity_peak = net_profit;
            }
            double closed_dd = net_profit - closed_equity_peak;
            if (closed_dd < closed_trade_drawdown) {
                closed_trade_drawdown = closed_dd;
            }
            last_closed_profit = profit;
            has_last_closed_profit = 1;
            if (profit > 0.0) {
                win_count += 1;
                gross_profit += profit;
            } else if (profit < 0.0) {
                loss_count += 1;
                gross_loss -= profit;
            }
            remaining -= closing;
            if (closing >= t.quantity - K_EPSILON) {
                remove_open_trade(idx);
            } else {
                open_trades[idx].quantity -= closing;
                open_trades[idx].entry_commission -= entry_share;
                idx += 1;
            }
        }
        return charged_order;
    }

    K_HD void go_broke(double price, const GpuBarContext& ctx) {
        order_len = 0;
        settle(SEL_ALL, false, 0, 0, false, 0.0, price);
        double left = STRAT_INITIAL_CAPITAL + net_profit;
        double short_amt = (left < 0.0) ? -left : 0.0;
        if (has_last_closed_profit) {
            double new_p = last_closed_profit - left;
            adjust_last_trade_stats(last_closed_profit, new_p);
            last_closed_profit = new_p;
            net_profit -= left;
        }
        if (short_amt <= K_RUIN_SHARE * STRAT_INITIAL_CAPITAL) {
            short_amt = 0.0;
        }
        has_ruin = 1;
        ruin_bar = (int32_t)ctx.bar_index;
        ruin_time = ctx.bar.open_time;
        ruin_short = short_amt;
    }

    K_HD bool check_ruin(double price, const GpuBarContext& ctx) {
        mark = price;
        if (has_ruin) return true;
        if (equity(price) <= K_RUIN_SHARE * STRAT_INITIAL_CAPITAL) {
            go_broke(price, ctx);
            return true;
        }
        return false;
    }

    K_HD bool close_trades(
        uint8_t sel_kind,
        bool sel_bool,
        uint16_t sel_u16,
        uint32_t sel_u32,
        bool has_qty,
        double qty_limit,
        double price,
        const GpuBarContext& ctx
    ) {
        bool closed = settle(sel_kind, sel_bool, sel_u16, sel_u32, has_qty, qty_limit, price);
        double m = (mark > 0.0) ? mark : price;
        check_ruin(m, ctx);
        return closed;
    }

    K_HD bool can_afford(bool is_long, double added, double price) {
        double ratio = margin_ratio(is_long);
        if (ratio <= 0.0 || added <= K_EPSILON) return true;
        double held = 0.0;
        for (uint32_t i = 0; i < open_len; ++i) {
            if ((open_trades[i].is_long != 0) == is_long) held += open_trades[i].quantity;
        }
        double needed = (held + added) * price * ratio;
        double avail = margin_equity(price);
        if (needed <= avail + 1e-9 * k_fmax(needed, 1.0)) return true;
        rejected_count += 1;
        return false;
    }

    K_HD void margin_call(double price, const GpuBarContext& ctx) {
        for (int iter = 0; iter < 16; ++iter) {
            double pos = position_size();
            if (has_ruin || k_fabs(pos) <= K_EPSILON || price <= 0.0) return;
            bool is_long = pos > 0.0;
            double ratio = margin_ratio(is_long);
            if (ratio <= 0.0) return;
            double value = k_fabs(pos) * price;
            double avail = margin_equity(price) - value * ratio;
            if (avail >= -1e-9 * k_fmax(value, 1.0)) return;
            double loss = avail / ratio;
            double step = k_fmax(K_DEFAULT_QUANTITY_STEP, K_EPSILON);
            double cover = k_floor((k_fabs(loss) / price) / step) * step;
            double size = k_fmin(cover * K_MARGIN_CALL_MULTIPLE, k_fabs(pos));
            if (size < step) return;
            if (close_trades(SEL_SIDE, is_long, 0, 0, true, size, price, ctx)) {
                note_fill();
            }
        }
    }

    K_HD bool ruin_price(double& out) const {
        double sz = position_size();
        if (k_fabs(sz) <= K_EPSILON) return false;
        double spent = 0.0;
        for (uint32_t i = 0; i < open_len; ++i) {
            double dir = open_trades[i].is_long ? 1.0 : -1.0;
            spent += dir * open_trades[i].entry_price * open_trades[i].quantity;
        }
        double base = STRAT_INITIAL_CAPITAL + net_profit - spent - open_entry_commission();
        out = -base / sz;
        return true;
    }

    K_HD bool at_vertex(double price, const GpuBarContext& ctx) {
        mark = price;
        if (check_ruin(price, ctx)) return true;
        margin_call(price, ctx);
        return has_ruin != 0;
    }

    K_HD void roll_day(int64_t open_time) {
        int64_t number = k_div_euclid(open_time, 86400000LL);
        if (has_day && day_number == number) return;
        double start_eq = STRAT_INITIAL_CAPITAL;
        if (has_day) {
            if (day_last_equity < day_start_equity - K_EPSILON) {
                consecutive_loss_days += 1;
            } else {
                consecutive_loss_days = 0;
            }
            start_eq = day_last_equity;
        }
        has_day = 1;
        day_number = number;
        day_start_equity = start_eq;
        day_peak_equity = start_eq;
        day_last_equity = start_eq;
        day_fills = 0;
        if (halt == HALT_FOR_THE_DAY) halt = HALT_RUNNING;
    }

    K_HD void check_risk(const GpuBar& bar, uint32_t bar_index, double mintick) {
        if (has_ruin || !has_day) return;
        mark = bar.close;
        double eq = equity(bar.close);
        day_peak_equity = k_fmax(day_peak_equity, eq);
        day_last_equity = eq;
        if (halt == HALT_FOREVER) return;

        double dd = extremes.peak_val - eq;
        bool forever = false;
        if (risk_dd_kind != RISK_NONE && k_risk_limit_reached(risk_dd_kind, risk_dd_val, dd, extremes.peak_val)) {
            forever = true;
        }
        if (risk_has_max_cons_loss_days && risk_max_cons_loss_days > 0) {
            uint32_t today = (eq < day_start_equity - K_EPSILON) ? 1u : 0u;
            if (consecutive_loss_days + today >= risk_max_cons_loss_days) forever = true;
        }
        bool for_day = false;
        if (halt == HALT_RUNNING) {
            if (risk_intraday_loss_kind != RISK_NONE
                && k_risk_limit_reached(risk_intraday_loss_kind, risk_intraday_loss_val, day_peak_equity - eq, day_peak_equity)) {
                for_day = true;
            }
            if (risk_has_max_intraday_fills && day_fills >= risk_max_intraday_fills) {
                for_day = true;
            }
        }
        uint8_t next_halt = forever ? HALT_FOREVER : (for_day ? HALT_FOR_THE_DAY : HALT_RUNNING);
        if (next_halt == HALT_RUNNING) return;
        order_len = 0;
        GpuBarContext ctx;
        ctx.bar = bar;
        ctx.bar_index = bar_index;
        ctx.mintick = mintick;
        close_trades(SEL_ALL, false, 0, 0, false, 0.0, bar.close, ctx);
        halt = next_halt;
    }

    K_HD void finish_bar(const GpuBar& bar, uint32_t bar_index, double mintick) {
        GpuEquityExtremes before = extremes;
        record_equity(bar.close);
        uint32_t prev_trades = closed_count;
        check_risk(bar, bar_index, mintick);
        if (closed_count != prev_trades) {
            extremes = before;
            record_equity(bar.close);
        }
    }

    K_HD void place(GpuOrder ord) {
        if (halt != HALT_RUNNING || has_ruin) return;
        ord.sequence = next_sequence;
        next_sequence += 1;

        int32_t prev_idx = -1;
        for (uint32_t i = 0; i < order_len; ++i) {
            const GpuOrder& other = orders[i];
            bool m = false;
            if (ord.kind == OK_ENTRY || ord.kind == OK_ORDER) {
                m = other.is_entry_like() && other.id == ord.id;
            } else if (ord.kind == OK_EXIT) {
                m = (other.kind == OK_EXIT && other.id == ord.id && other.from_entry == ord.from_entry);
            } else if (ord.kind == OK_CLOSE) {
                m = (other.kind == OK_CLOSE && other.id == ord.id);
            } else if (ord.kind == OK_CLOSE_ALL) {
                m = (other.kind == OK_CLOSE_ALL);
            }
            if (m) {
                prev_idx = (int32_t)i;
                break;
            }
        }

        bool has_prev = (prev_idx >= 0);
        GpuOrder prev_ord;
        if (has_prev) {
            remove_order((uint32_t)prev_idx, prev_ord);
        }

        if (ord.is_entry_like()) {
            if (has_prev) {
                ord.entry_key = prev_ord.entry_key;
            } else {
                ord.entry_key = next_entry;
                next_entry += 1;
            }
        } else if (ord.kind == OK_EXIT) {
            if (has_prev) {
                ord.binding_len = prev_ord.binding_len;
                for (uint16_t k = 0; k < prev_ord.binding_len; ++k) {
                    ord.bindings[k] = prev_ord.bindings[k];
                }
            }
            for (uint32_t i = 0; i < open_len; ++i) {
                if (ord.from_entry == NO_STR || ord.from_entry == open_trades[i].entry_id) {
                    if (!ord.bind(open_trades[i].entry_key)) overflowed = 1;
                }
            }
            for (uint32_t i = 0; i < order_len; ++i) {
                if (orders[i].is_entry_like() && (ord.from_entry == NO_STR || ord.from_entry == orders[i].id)) {
                    if (!ord.bind(orders[i].entry_key)) overflowed = 1;
                }
            }
        }

        if (ord.kind == OK_EXIT
            && (ord.flags & (ORD_HAS_STOP | ORD_HAS_LIMIT | ORD_HAS_PROFIT_TICKS | ORD_HAS_LOSS_TICKS)) == 0) {
            return;
        }
        push_order(ord);
    }

    K_HD void cancel(uint16_t id) {
        uint32_t w = 0;
        for (uint32_t r = 0; r < order_len; ++r) {
            if (orders[r].id != id) {
                if (w != r) orders[w] = orders[r];
                w += 1;
            }
        }
        order_len = w;
    }

    K_HD void cancel_all() { order_len = 0; }

    K_HD bool open_trade(
        uint32_t entry_key,
        uint16_t entry_id,
        bool is_long,
        double qty,
        double price,
        const GpuBarContext& ctx,
        bool charges_order
    ) {
        if (has_ruin || !k_isfinite(qty) || qty <= K_EPSILON) return false;
        for (uint32_t i = 0; i < order_len; ++i) {
            if (orders[i].kind != OK_EXIT || orders[i].from_entry != NO_STR) continue;
            bool covered = (orders[i].sequence >= batch_start);
            if (!covered) {
                for (uint32_t j = 0; j < open_len; ++j) {
                    if (orders[i].has_binding(open_trades[j].entry_key)) {
                        covered = true;
                        break;
                    }
                }
            }
            if (covered && !orders[i].bind(entry_key)) overflowed = 1;
        }
        if (open_len >= GPU_OPEN_CAP) {
            overflowed = 1;
            return false;
        }
        GpuOpenTrade& t = open_trades[open_len];
        t.entry_key = entry_key;
        t.entry_id = entry_id;
        t.is_long = is_long ? 1 : 0;
        t.pad = 0;
        t.entry_bar = ctx.bar_index;
        t.pad2 = 0;
        t.quantity = qty;
        t.entry_price = price;
        t.entry_commission = commission(qty, price, charges_order);
        open_len += 1;
        return true;
    }

    K_HD void apply_oca(uint8_t oca_kind, uint16_t oca_name, double filled, double price) {
        if (oca_kind == OCA_NONE || oca_name == NO_STR) return;
        if (oca_kind == OCA_CANCEL) {
            uint32_t w = 0;
            for (uint32_t r = 0; r < order_len; ++r) {
                bool in_group = orders[r].is_entry_like() && orders[r].oca_kind != OCA_NONE && orders[r].oca_name == oca_name;
                if (!in_group) {
                    if (w != r) orders[w] = orders[r];
                    w += 1;
                }
            }
            order_len = w;
        } else if (oca_kind == OCA_REDUCE) {
            uint32_t seqs[GPU_ORDER_CAP];
            double qtys[GPU_ORDER_CAP];
            uint32_t dlen = 0;
            for (uint32_t i = 0; i < order_len; ++i) {
                if (orders[i].is_entry_like() && orders[i].oca_kind != OCA_NONE && orders[i].oca_name == oca_name) {
                    seqs[dlen] = orders[i].sequence;
                    qtys[dlen] = (orders[i].flags & ORD_HAS_QTY) ? orders[i].quantity : default_quantity(price);
                    dlen += 1;
                }
            }
            for (uint32_t k = 0; k < dlen; ++k) {
                double left = qtys[k] - filled;
                if (left <= K_EPSILON) {
                    uint32_t w = 0;
                    for (uint32_t r = 0; r < order_len; ++r) {
                        if (orders[r].sequence != seqs[k]) {
                            if (w != r) orders[w] = orders[r];
                            w += 1;
                        }
                    }
                    order_len = w;
                } else {
                    for (uint32_t i = 0; i < order_len; ++i) {
                        if (orders[i].sequence == seqs[k]) {
                            orders[i].quantity = left;
                            orders[i].flags |= ORD_HAS_QTY;
                            break;
                        }
                    }
                }
            }
        }
    }

    K_HD void execute_entry_core(
        uint8_t kind,
        uint16_t id,
        uint32_t entry_key,
        bool is_long,
        uint8_t flags,
        double ord_qty,
        uint8_t oca_kind,
        uint16_t oca_name,
        double raw_price,
        bool use_slippage,
        const GpuBarContext& ctx
    ) {
        if (has_ruin) return;
        double price = use_slippage ? slipped(raw_price, is_long, ctx.mintick) : raw_price;
        double pos = position_size();
        bool opposes = is_long ? (pos < -K_EPSILON) : (pos > K_EPSILON);

        if (kind == OK_ENTRY) {
            bool filled = false;
            bool forbidden = (risk_allowed_dir >= 0) && ((risk_allowed_dir != 0) != is_long);
            if (opposes) {
                filled = close_trades(SEL_SIDE, !is_long, 0, 0, false, 0.0, price, ctx) || filled;
                if (has_ruin) return;
            } else if (!forbidden) {
                uint32_t same_side = 0;
                for (uint32_t i = 0; i < open_len; ++i) {
                    if ((open_trades[i].is_long != 0) == is_long) same_side += 1;
                }
                uint32_t max_pyr = STRAT_PYRAMIDING > 1 ? (uint32_t)STRAT_PYRAMIDING : 1u;
                if (same_side >= max_pyr) return;
            }
            double qty = 0.0;
            if (!forbidden) {
                qty = (flags & ORD_HAS_QTY) ? ord_qty : default_quantity(price);
                if (risk_has_max_pos) {
                    double held = 0.0;
                    for (uint32_t i = 0; i < open_len; ++i) {
                        if ((open_trades[i].is_long != 0) == is_long) held += open_trades[i].quantity;
                    }
                    qty = k_fmin(qty, k_fmax(risk_max_pos - held, 0.0));
                }
                if (can_afford(is_long, qty, price)) {
                    filled = open_trade(entry_key, id, is_long, qty, price, ctx, !filled) || filled;
                }
            }
            if (filled) {
                note_fill();
                apply_oca(oca_kind, oca_name, qty, price);
            }
        } else if (kind == OK_ORDER) {
            double remaining = (flags & ORD_HAS_QTY) ? ord_qty : default_quantity(price);
            double total = remaining;
            bool filled = false;
            if (opposes) {
                double reduce = k_fmin(remaining, k_fabs(pos));
                filled = close_trades(SEL_SIDE, !is_long, 0, 0, true, reduce, price, ctx) || filled;
                remaining -= reduce;
                if (has_ruin) return;
            }
            if (can_afford(is_long, remaining, price)) {
                filled = open_trade(entry_key, id, is_long, remaining, price, ctx, !filled) || filled;
            }
            if (filled) {
                note_fill();
                apply_oca(oca_kind, oca_name, total, price);
            }
        }
    }

    K_HD void execute_close_core(uint16_t id, uint8_t flags, double ord_qty, double ord_qty_pct, double price, const GpuBarContext& ctx) {
        double total = 0.0;
        bool has_first = false;
        bool first_is_long = true;
        for (uint32_t i = 0; i < open_len; ++i) {
            if (open_trades[i].entry_id == id) {
                total += open_trades[i].quantity;
                if (!has_first) {
                    has_first = true;
                    first_is_long = (open_trades[i].is_long != 0);
                }
            }
        }
        bool has_q = false;
        double q = 0.0;
        if (flags & ORD_HAS_QTY) { has_q = true; q = ord_qty; }
        else if (flags & ORD_HAS_QTY_PCT) { has_q = true; q = total * ord_qty_pct / 100.0; }
        bool closed = close_trades(SEL_ENTRY_ID, false, id, 0, has_q, q, slipped(price, !first_is_long, ctx.mintick), ctx);
        if (closed) note_fill();
    }

    K_HD void execute_close_all_core(double price, const GpuBarContext& ctx) {
        bool is_long = position_size() > 0.0;
        bool closed = close_trades(SEL_ALL, false, 0, 0, false, 0.0, slipped(price, !is_long, ctx.mintick), ctx);
        if (closed) note_fill();
    }

    K_HD void fill_market_orders(double price, const GpuBarContext& ctx) {
        mark = price;
        GpuMarketOrder market[GPU_ORDER_CAP];
        uint32_t mlen = 0;
        uint32_t w = 0;
        for (uint32_t r = 0; r < order_len; ++r) {
            if (orders[r].is_market()) {
                market[mlen].kind = orders[r].kind;
                market[mlen].is_long = orders[r].is_long;
                market[mlen].oca_kind = orders[r].oca_kind;
                market[mlen].flags = orders[r].flags;
                market[mlen].id = orders[r].id;
                market[mlen].oca_name = orders[r].oca_name;
                market[mlen].sequence = orders[r].sequence;
                market[mlen].entry_key = orders[r].entry_key;
                market[mlen].quantity = orders[r].quantity;
                market[mlen].quantity_percent = orders[r].quantity_percent;
                mlen += 1;
            } else {
                if (w != r) orders[w] = orders[r];
                w += 1;
            }
        }
        if (mlen == 0) return;
        order_len = w;
        // 插入排序按 sequence 升序
        for (uint32_t i = 1; i < mlen; ++i) {
            GpuMarketOrder key = market[i];
            int32_t j = (int32_t)i - 1;
            while (j >= 0 && market[j].sequence > key.sequence) {
                market[j + 1] = market[j];
                j -= 1;
            }
            market[j + 1] = key;
        }
        for (uint32_t i = 0; i < mlen; ++i) {
            if (has_ruin) break;
            const GpuMarketOrder& o = market[i];
            if (o.kind == OK_ENTRY || o.kind == OK_ORDER) {
                execute_entry_core(o.kind, o.id, o.entry_key, o.is_long != 0, o.flags, o.quantity, o.oca_kind, o.oca_name, price, true, ctx);
            } else if (o.kind == OK_CLOSE) {
                execute_close_core(o.id, o.flags, o.quantity, o.quantity_percent, price, ctx);
            } else if (o.kind == OK_CLOSE_ALL) {
                execute_close_all_core(price, ctx);
            }
            check_ruin(price, ctx);
        }
    }

    K_HD void finish_batch() {
        batch_start = next_sequence;
        uint32_t i = order_len;
        while (i > 0) {
            i -= 1;
            if (orders[i].kind != OK_EXIT) continue;
            uint16_t blen = orders[i].binding_len;
            uint16_t bw = 0;
            for (uint16_t br = 0; br < blen; ++br) {
                uint32_t ek = orders[i].bindings[br].entry;
                bool alive = false;
                for (uint32_t j = 0; j < open_len; ++j) {
                    if (open_trades[j].entry_key == ek) { alive = true; break; }
                }
                if (!alive) {
                    for (uint32_t j = 0; j < order_len; ++j) {
                        if (j != i && orders[j].is_entry_like() && orders[j].entry_key == ek) {
                            alive = true;
                            break;
                        }
                    }
                }
                if (alive) {
                    if (bw != br) orders[i].bindings[bw] = orders[i].bindings[br];
                    bw += 1;
                }
            }
            orders[i].binding_len = bw;
            if (bw == 0) {
                GpuOrder dropped;
                remove_order(i, dropped);
            }
        }
    }

    K_HD bool next_trigger(double from, double to, bool has_opening, uint32_t opening_bar, GpuTrigger& best) const {
        bool has_prior = has_opening && (opening_bar > 0) && (has_last_close != 0);
        double prior = last_close;
        bool has_best = false;

        for (uint32_t oi = 0; oi < order_len; ++oi) {
            const GpuOrder& o = orders[oi];
            if (o.kind == OK_ENTRY || o.kind == OK_ORDER) {
                double hp = 0.0, hd = 0.0;
                if (o.flags & ORD_HAS_STOP) {
                    double stop_p = tick.snap(o.stop);
                    if (k_stop_hit(stop_p, o.is_long != 0, from, to, has_prior, prior, hp, hd)) {
                        GpuTrigger cand;
                        cand.action = (o.flags & ORD_HAS_LIMIT) ? 1 : 0;
                        cand.via_stop = 1;
                        cand.order_idx = (uint16_t)oi;
                        cand.trade_idx = 0;
                        cand.pad = 0;
                        cand.sequence = o.sequence;
                        cand.price = hp;
                        cand.distance = hd;
                        k_consider(has_best, best, cand);
                    }
                } else if (o.flags & ORD_HAS_LIMIT) {
                    double lim_p = tick.snap(o.limit);
                    if (k_reach(lim_p, o.is_long == 0, from, to, hp, hd)) {
                        GpuTrigger cand;
                        cand.action = 0;
                        cand.via_stop = 0;
                        cand.order_idx = (uint16_t)oi;
                        cand.trade_idx = 0;
                        cand.pad = 0;
                        cand.sequence = o.sequence;
                        cand.price = hp;
                        cand.distance = hd;
                        k_consider(has_best, best, cand);
                    }
                }
            } else if (o.kind == OK_EXIT) {
                for (uint32_t ti = 0; ti < open_len; ++ti) {
                    const GpuOpenTrade& t = open_trades[ti];
                    if (!o.covers(t)) continue;
                    double dir = t.is_long ? 1.0 : -1.0;
                    bool has_stop = false;
                    double stop_p = 0.0;
                    if (o.flags & ORD_HAS_STOP) { has_stop = true; stop_p = tick.snap(o.stop); }
                    else if (o.flags & ORD_HAS_LOSS_TICKS) { has_stop = true; stop_p = tick.snap(t.entry_price - dir * o.loss_ticks * tick.size); }

                    bool has_lim = false;
                    double lim_p = 0.0;
                    if (o.flags & ORD_HAS_LIMIT) { has_lim = true; lim_p = tick.snap(o.limit); }
                    else if (o.flags & ORD_HAS_PROFIT_TICKS) { has_lim = true; lim_p = tick.snap(t.entry_price + dir * o.profit_ticks * tick.size); }

                    double hp = 0.0, hd = 0.0;
                    if (has_stop) {
                        bool t_prior = has_opening && (t.entry_bar < opening_bar) && (has_last_close != 0);
                        if (k_stop_hit(stop_p, t.is_long == 0, from, to, t_prior, prior, hp, hd)) {
                            GpuTrigger cand;
                            cand.action = 2;
                            cand.via_stop = 1;
                            cand.order_idx = (uint16_t)oi;
                            cand.trade_idx = (uint16_t)ti;
                            cand.pad = 0;
                            cand.sequence = o.sequence;
                            cand.price = hp;
                            cand.distance = hd;
                            k_consider(has_best, best, cand);
                        }
                    }
                    if (has_lim) {
                        if (k_reach(lim_p, t.is_long != 0, from, to, hp, hd)) {
                            GpuTrigger cand;
                            cand.action = 2;
                            cand.via_stop = 0;
                            cand.order_idx = (uint16_t)oi;
                            cand.trade_idx = (uint16_t)ti;
                            cand.pad = 0;
                            cand.sequence = o.sequence;
                            cand.price = hp;
                            cand.distance = hd;
                            k_consider(has_best, best, cand);
                        }
                    }
                }
            }
        }

        if (!has_ruin) {
            double level = 0.0;
            double hp = 0.0, hd = 0.0;
            if (ruin_price(level) && k_reach(level, position_size() < 0.0, from, to, hp, hd)) {
                GpuTrigger cand;
                cand.action = 3;
                cand.via_stop = 0;
                cand.order_idx = 0;
                cand.trade_idx = 0;
                cand.pad = 0;
                cand.sequence = 0xFFFFFFFFu;
                cand.price = hp;
                cand.distance = hd;
                k_consider(has_best, best, cand);
            }
        }
        return has_best;
    }

    K_HD void apply_exit(uint32_t oi, uint32_t ti, bool via_stop, double trigger_price, const GpuBarContext& ctx) {
        GpuOrder ord;
        remove_order(oi, ord);
        GpuOpenTrade trade = open_trades[ti];
        uint32_t entry = trade.entry_key;
        double requested = ord.exit_quantity(trade);
        double price = via_stop ? slipped(trigger_price, trade.is_long == 0, ctx.mintick) : trigger_price;
        bool partial = requested < trade.quantity;
        bool closed = close_trades(SEL_ENTRY_KEY, false, 0, entry, true, k_fmin(requested, trade.quantity), price, ctx);
        if (closed) note_fill();
        if (!has_ruin) {
            if (partial) {
                for (uint16_t k = 0; k < ord.binding_len; ++k) {
                    if (ord.bindings[k].entry == entry) {
                        ord.bindings[k].reduced = 1;
                        break;
                    }
                }
            }
            push_order(ord);
        }
    }

    K_HD void apply_trigger(const GpuTrigger& trig, const GpuBarContext& ctx) {
        mark = trig.price;
        if (trig.action == 1) {
            orders[trig.order_idx].flags &= (uint8_t)(~ORD_HAS_STOP);
        } else if (trig.action == 0) {
            GpuOrder ord;
            remove_order(trig.order_idx, ord);
            execute_entry_core(
                ord.kind, ord.id, ord.entry_key, ord.is_long != 0, ord.flags, ord.quantity,
                ord.oca_kind, ord.oca_name, trig.price, trig.via_stop != 0, ctx
            );
        } else if (trig.action == 2) {
            apply_exit(trig.order_idx, trig.trade_idx, trig.via_stop != 0, trig.price, ctx);
        } else if (trig.action == 3) {
            go_broke(trig.price, ctx);
        }
    }

    K_HD bool fill_segment(double start, double end, uint8_t segment, const GpuBarContext& ctx) {
        for (int iter = 0; iter < 4096; ++iter) {
            bool has_opening = (segment == 1 && start == ctx.bar.open);
            GpuTrigger trig;
            if (!next_trigger(start, end, has_opening, ctx.bar_index, trig)) {
                return false;
            }
            start = trig.price;
            apply_trigger(trig, ctx);
            if (check_ruin(start, ctx)) return true;
        }
        overflowed = 1;
        return true;
    }

    K_HD void process(const GpuBar& bar, uint32_t bar_index, double mintick) {
        double close = bar.close;
        roll_day(bar.open_time);
        if (tick.size != mintick) tick = GpuPriceTick::create(mintick);
        if (has_ruin) {
            last_close = close;
            has_last_close = 1;
            return;
        }
        if (order_len == 0 && open_len == 0) {
            last_close = close;
            has_last_close = 1;
            return;
        }
        GpuBarContext ctx;
        ctx.bar = bar;
        ctx.bar_index = bar_index;
        ctx.mintick = mintick;
        if (check_ruin(bar.open, ctx)) {
            last_close = close;
            has_last_close = 1;
            return;
        }
        fill_market_orders(bar.open, ctx);
        if (at_vertex(bar.open, ctx)) {
            last_close = close;
            has_last_close = 1;
            return;
        }
        double path[4];
        path[0] = bar.open;
        if (k_fabs(bar.open - bar.high) < k_fabs(bar.open - bar.low)) {
            path[1] = bar.high;
            path[2] = bar.low;
        } else {
            path[1] = bar.low;
            path[2] = bar.high;
        }
        path[3] = bar.close;
        for (int s = 0; s < 3; ++s) {
            double end = path[s + 1];
            if (fill_segment(path[s], end, (uint8_t)(s + 1), ctx)) {
                last_close = close;
                has_last_close = 1;
                return;
            }
            if (at_vertex(end, ctx)) {
                last_close = close;
                has_last_close = 1;
                return;
            }
        }
        finish_batch();
        last_close = close;
        has_last_close = 1;
    }

    K_HD void fill_orders_at_close(const GpuBar& bar, uint32_t bar_index, double mintick) {
        GpuBarContext ctx;
        ctx.bar = bar;
        ctx.bar_index = bar_index;
        ctx.mintick = mintick;
        fill_market_orders(bar.close, ctx);
        if (!has_ruin && !fill_segment(bar.close, bar.close, 4, ctx)) {
            at_vertex(bar.close, ctx);
            finish_batch();
        }
    }

    K_HD void write_summary(GpuSummary& out, uint32_t num_bars, double last_bar_close) const {
        out.initial_capital = STRAT_INITIAL_CAPITAL;
        out.net_profit = net_profit;
        out.open_profit = last_open_profit_net();
        out.final_equity = (num_bars == 0) ? STRAT_INITIAL_CAPITAL : equity(last_bar_close);
        out.max_drawdown = extremes.max_drawdown;
        out.max_drawdown_percent = extremes.max_drawdown_percent;
        out.closed_trade_drawdown = closed_trade_drawdown;
        out.max_runup = extremes.max_runup;
        out.max_runup_percent = extremes.max_runup_percent;
        out.gross_profit = gross_profit;
        out.gross_loss = gross_loss;
        out.ruin_short = has_ruin ? ruin_short : 0.0;
        out.ruin_time = has_ruin ? ruin_time : 0LL;
        out.ruin_bar = has_ruin ? ruin_bar : -1;
        out.closed_trades_count = closed_count;
        out.open_trades_count = open_len;
        out.win_trades = win_count;
        out.loss_trades = loss_count;
        out.overflowed = overflowed;
    }
};
