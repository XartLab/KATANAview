// SPDX-License-Identifier: GPL-3.0-only
//! 上游 `model::indicators::catalog` 里自带指标用到的那一个枚举（照上游原样）；目录的其余部分连着它的内置指标与脚本库，没搬。
pub mod catalog {
    /// What an indicator measures.
    #[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
    pub enum Family {
        Trend,
        Momentum,
        Volatility,
        VolumeFlow,
        Structure,
    }
}
