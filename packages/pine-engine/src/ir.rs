// SPDX-License-Identifier: AGPL-3.0-only
//! 扁平中间表示（Flat IR）：一次降级、零逐根堆分配、可直接映射到阶段 B 的 CUDA 设备代码。

use katana_pine_wasm::model::Kline;
use katana_pine_wasm::pine::strategy::StrategySettings;
use serde::{Deserialize, Serialize};

/// 无效字符串驻留编号（对应 Option::None）。
pub const NO_STR: u16 = u16::MAX;

/// 紧凑 OHLCV K 线结构，CPU/GPU 共用同一字节布局。
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Bar {
    pub open_time: i64,
    pub close_time: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
}

impl From<&Kline> for Bar {
    fn from(k: &Kline) -> Self {
        Self {
            open_time: k.open_time,
            close_time: k.close_time,
            open: k.open,
            high: k.high,
            low: k.low,
            close: k.close,
            volume: k.volume,
        }
    }
}

impl Bar {
    pub fn to_kline(&self) -> Kline {
        Kline {
            open_time: self.open_time,
            close_time: self.close_time,
            open: self.open,
            high: self.high,
            low: self.low,
            close: self.close,
            volume: self.volume,
        }
    }

    #[inline]
    pub fn field(&self, f: SourceField) -> f64 {
        match f {
            SourceField::Open => self.open,
            SourceField::High => self.high,
            SourceField::Low => self.low,
            SourceField::Close => self.close,
            SourceField::Volume => self.volume,
            SourceField::Hl2 => (self.high + self.low) / 2.0,
            SourceField::Hlc3 => (self.high + self.low + self.close) / 3.0,
            SourceField::Ohlc4 => (self.open + self.high + self.low + self.close) / 4.0,
            SourceField::Hlcc4 => (self.high + self.low + 2.0 * self.close) / 4.0,
        }
    }
}

/// 可零拷贝读取的 K 线内建序列字段。
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq, Serialize, Deserialize)]
pub enum SourceField {
    Open,
    High,
    Low,
    Close,
    Volume,
    Hl2,
    Hlc3,
    Ohlc4,
    Hlcc4,
}

impl SourceField {
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "open" => Some(Self::Open),
            "high" => Some(Self::High),
            "low" => Some(Self::Low),
            "close" => Some(Self::Close),
            "volume" => Some(Self::Volume),
            "hl2" => Some(Self::Hl2),
            "hlc3" => Some(Self::Hlc3),
            "ohlc4" => Some(Self::Ohlc4),
            "hlcc4" => Some(Self::Hlcc4),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::High => "high",
            Self::Low => "low",
            Self::Close => "close",
            Self::Volume => "volume",
            Self::Hl2 => "hl2",
            Self::Hlc3 => "hlc3",
            Self::Ohlc4 => "ohlc4",
            Self::Hlcc4 => "hlcc4",
        }
    }
}

/// 零堆分配运行时标量值（全 Copy，字符串用驻留表下标表示）。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Value {
    Int(i64),
    Float(f64),
    Bool(bool),
    Str(u16),
    #[default]
    Na,
}

impl Value {
    #[inline]
    pub fn is_na(self) -> bool {
        match self {
            Self::Na => true,
            Self::Float(v) => v.is_nan(),
            _ => false,
        }
    }

    #[inline]
    pub fn number(self) -> Option<f64> {
        match self {
            Self::Int(n) => Some(n as f64),
            Self::Float(v) if !v.is_nan() => Some(v),
            _ => None,
        }
    }

    /// 包含 NaN 保留的原始数字视图（与上游 `RuntimeValue::number` 一致）。
    #[inline]
    pub fn raw_number(self) -> Option<f64> {
        match self {
            Self::Int(n) => Some(n as f64),
            Self::Float(v) => Some(v),
            _ => None,
        }
    }

    #[inline]
    pub fn int_value(self) -> Option<i64> {
        let n = self.raw_number()?;
        if n.fract() == 0.0 && n >= i64::MIN as f64 && n <= i64::MAX as f64 {
            Some(n as i64)
        } else {
            None
        }
    }

    #[inline]
    pub fn as_bool(self) -> Option<bool> {
        match self {
            Self::Bool(b) => Some(b),
            _ => None,
        }
    }

    /// Pine v6 条件真值语义：`Bool(b) => b`，`Na => false`。
    #[inline]
    pub fn truth(self) -> bool {
        match self {
            Self::Bool(b) => b,
            Self::Na => false,
            _ => false,
        }
    }

    #[inline]
    pub fn str_id(self) -> Option<u16> {
        match self {
            Self::Str(id) if id != NO_STR => Some(id),
            _ => None,
        }
    }

    #[inline]
    pub fn integral(v: f64) -> Self {
        if v.fract() == 0.0 && v >= i64::MIN as f64 && v <= i64::MAX as f64 {
            Self::Int(v as i64)
        } else {
            Self::Float(v)
        }
    }

    #[inline]
    pub fn positive(self) -> Option<f64> {
        let n = self.raw_number()?;
        (n.is_finite() && n > 0.0).then_some(n)
    }
}

/// 策略输入参数值（外部批量扫参传入）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum ParamValue {
    Int(i64),
    Float(f64),
    Bool(bool),
    String(String),
    Source(SourceField),
}

/// 单组参数覆盖绑定。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ParamBinding {
    pub id: String,
    pub value: ParamValue,
}

/// 编译后参数槽描述。
#[derive(Clone, Debug, PartialEq)]
pub struct ParamSlot {
    pub id: String,
    pub default: ParamValue,
}

/// 寄存器编号。
pub type Reg = u16;
/// 变量槽编号。
pub type VarSlot = u16;
/// 历史环形槽编号（仅分配给实际被 `[offset]` 索引的变量/非 OHLCV 内建序列）。
pub type HistSlot = u16;
/// `ta.*` 状态槽编号。
pub type TaSlot = u16;

/// 内建读取字段（无状态或直接读撮合器）。
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum BuiltinField {
    Source(SourceField),
    BarIndex,
    Time,
    LastBarIndex,
    TaTr,
    Mintick,
    PointValue,
    BarIsFirst,
    BarIsLast,
    BarIsHistory,
    BarIsConfirmed,
    StrategyPositionSize,
    StrategyPositionAvgPrice,
    StrategyEquity,
    StrategyNetProfit,
    StrategyOpenProfit,
    StrategyInitialCapital,
    StrategyClosedTrades,
    StrategyOpenTrades,
    StrategyWinTrades,
    StrategyLossTrades,
    StrategyGrossProfit,
    StrategyGrossLoss,
    StrategyMaxDrawdown,
    StrategyMaxDrawdownPct,
    StrategyMaxRunup,
    StrategyMaxRunupPct,
}

/// 一元运算符。
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum UnOp {
    Neg,
    Plus,
    Not,
}

/// 二元运算符（`and`/`or` 通过短路跳转指令实现，不走此枚举）。
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BinOp {
    Add,
    Sub,
    Mul,
    Div,
    Mod,
    Pow,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
}

/// 标量转换与判空运算。
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CastOp {
    IsNa,
    Nz,
    ToInt,
    ToFloat,
    ToBool,
}

/// 纯函数 `math.*` 运算。
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MathOp {
    Abs,
    Sqrt,
    Ln,
    Log10,
    Exp,
    Sin,
    Cos,
    Tan,
    Asin,
    Acos,
    Atan,
    ToDegrees,
    ToRadians,
    Floor,
    Ceil,
    Round,
    RoundToMintick,
    Sign,
    Pow,
    Max,
    Min,
    Avg,
}

/// 有状态 `ta.*` 算子类型。
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TaOp {
    Sma,
    Ema,
    Rma,
    Wma,
    Stdev,
    Variance,
    Highest,
    Lowest,
    Change,
    Mom,
    Roc,
    Rsi,
    /// 写 3 个连续寄存器：`dst` = macd, `dst+1` = signal, `dst+2` = hist。
    Macd,
    Cross,
    Crossover,
    Crossunder,
    Sar,
    /// 写 2 个连续寄存器：`dst` = supertrend, `dst+1` = direction。
    Supertrend,
    Atr,
    /// 写 3 个连续寄存器：`dst` = basis, `dst+1` = upper, `dst+2` = lower。
    Bb,
    PivotHigh,
    PivotLow,
    Stoch,
    Rising,
    Falling,
    Cum,
    Fixnan,
    BarsSince,
    Linreg,
    MathSum,
    Max,
    Min,
    Range,
    TrCall,
}

/// 扁平 IR 指令。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Instr {
    LoadConst {
        dst: Reg,
        val: Value,
    },
    LoadParam {
        dst: Reg,
        param_idx: u16,
    },
    LoadBuiltin {
        dst: Reg,
        field: BuiltinField,
    },
    LoadVar {
        dst: Reg,
        var_slot: VarSlot,
    },
    StoreVar {
        var_slot: VarSlot,
        src: Reg,
    },
    /// `var` 声明：若该槽已初始化，则直接跳到 `skip_target`（不重复求值初始化表达式）。
    SkipIfVarInitialized {
        var_slot: VarSlot,
        skip_target: u32,
    },
    MarkVarInitialized {
        var_slot: VarSlot,
    },
    /// 直接从共享 `&[Bar]` 读取 OHLCV/衍生价格历史（零每线程历史缓冲）。
    LoadBarHistory {
        dst: Reg,
        field: SourceField,
        offset: Reg,
    },
    /// 读取用户变量历史（`offset == 0` 读当前 `var_slot`，`offset > 0` 读历史槽）。
    LoadVarHistory {
        dst: Reg,
        var_slot: VarSlot,
        hist_slot: HistSlot,
        offset: Reg,
    },
    /// 读取非 OHLCV 内建序列历史（如 `ta.tr[1]`、`strategy.position_size[1]`）。
    LoadBuiltinHistory {
        dst: Reg,
        field: BuiltinField,
        hist_slot: HistSlot,
        offset: Reg,
    },
    Unary {
        dst: Reg,
        op: UnOp,
        src: Reg,
    },
    Binary {
        dst: Reg,
        op: BinOp,
        lhs: Reg,
        rhs: Reg,
    },
    Cast {
        dst: Reg,
        op: CastOp,
        src: Reg,
        alt: Option<Reg>,
    },
    Math {
        dst: Reg,
        op: MathOp,
        args: [Option<Reg>; 4],
        argc: u8,
    },
    TaEval {
        dst: Reg,
        ta_slot: TaSlot,
        op: TaOp,
        args: [Option<Reg>; 4],
    },
    Jump {
        target: u32,
    },
    JumpIfFalse {
        cond: Reg,
        target: u32,
    },
    JumpIfTrue {
        cond: Reg,
        target: u32,
    },
    StrategyEntry {
        is_order: bool,
        id: Reg,
        direction: Reg,
        qty: Option<Reg>,
        limit: Option<Reg>,
        stop: Option<Reg>,
        oca_name: Option<Reg>,
        oca_type: Option<Reg>,
        comment: Option<Reg>,
    },
    StrategyExit {
        id: Reg,
        from_entry: Option<Reg>,
        qty: Option<Reg>,
        qty_percent: Option<Reg>,
        profit: Option<Reg>,
        limit: Option<Reg>,
        loss: Option<Reg>,
        stop: Option<Reg>,
        comment: Option<Reg>,
        comment_profit: Option<Reg>,
        comment_loss: Option<Reg>,
    },
    StrategyClose {
        id: Reg,
        qty: Option<Reg>,
        qty_percent: Option<Reg>,
        comment: Option<Reg>,
    },
    StrategyCloseAll {
        comment: Option<Reg>,
    },
    StrategyCancel {
        id: Reg,
    },
    StrategyCancelAll,
    StrategyDefaultEntryQty {
        dst: Reg,
        price: Reg,
    },
    StrategyRiskAllowEntryIn {
        direction: Reg,
    },
    StrategyRiskMaxPositionSize {
        contracts: Reg,
    },
    StrategyRiskMaxDrawdown {
        value: Reg,
        kind: Reg,
    },
    StrategyRiskMaxIntradayLoss {
        value: Reg,
        kind: Reg,
    },
    StrategyRiskMaxIntradayFilledOrders {
        count: Reg,
    },
    StrategyRiskMaxConsLossDays {
        count: Reg,
    },
}

/// 需要在每根结束时记录历史的槽位绑定。
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HistorySource {
    Var(VarSlot),
    Builtin(BuiltinField),
}

/// 一次性编译降级后的扁平策略程序。
#[derive(Clone, Debug)]
pub struct FlatProgram {
    pub settings: StrategySettings,
    pub params: Vec<ParamSlot>,
    pub strings: Vec<String>,
    pub instrs: Vec<Instr>,
    pub num_regs: u16,
    pub num_vars: u16,
    pub history_sources: Vec<HistorySource>,
    pub ta_ops: Vec<TaOp>,
    /// 被静默剥离的无副作用画面/告警调用数量。
    pub stripped_visuals: usize,
    /// 策略默认时区（与上游 `Broker.zone` 一致，默认 None 即 UTC）。
    pub zone: Option<&'static str>,
}

impl FlatProgram {
    /// 按驻留编号查找静态字符串。
    #[inline]
    pub fn str_at(&self, id: u16) -> Option<&str> {
        if id == NO_STR {
            None
        } else {
            self.strings.get(id as usize).map(String::as_str)
        }
    }
}

/// 降级回退原因（供诊断、测试与阶段 B 调度判定）。
#[derive(Clone, Debug, Eq, PartialEq, thiserror::Error, Serialize, Deserialize)]
pub enum FallbackReason {
    #[error("脚本存在编译诊断错误：{0}")]
    InvalidProgram(String),
    #[error("非 strategy() 策略脚本，不走回测快速路径")]
    NotStrategy,
    #[error("包含外部库导入（import）")]
    HasImports,
    #[error("包含用户自定义函数或方法")]
    HasUserFunctions,
    #[error("包含用户自定义 type/enum 声明")]
    HasUserTypes,
    #[error("包含循环或复杂控制流语句：{0}")]
    UnsupportedStatement(String),
    #[error("包含暂未降级的表达式：{0}")]
    UnsupportedExpression(String),
    #[error("包含暂未降级的函数调用：{0}")]
    UnsupportedCall(String),
    #[error("包含暂未降级的内建标识：{0}")]
    UnsupportedBuiltin(String),
    #[error("包含块内 var 声明")]
    ScopedPersistentVar,
    #[error("包含动态复合表达式历史索引")]
    CompoundExpressionHistory,
    #[error("包含字符串拼接或动态字符串运算")]
    DynamicStringOp,
    #[error("strategy.exit 使用了暂不支持的追踪止损参数")]
    TrailingStop,
    #[error("pyramiding 超出定长撮合核心容量上限（> 100）")]
    PyramidingExceedsCompactLimit,
}
