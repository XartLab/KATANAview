pub mod builtins;
pub mod check;
pub mod compiler;
pub mod debug;
pub mod footprint;
pub mod inputs;
pub mod logs;
pub mod outputs;
pub mod profile;
pub mod runtime;
pub mod strategy;
pub mod syntax;
#[cfg(test)]
pub mod tests;
pub mod time;

pub use syntax::lexer::Lexer;
pub use syntax::parser::Parser;
pub use syntax::token::{
    Diagnostic, DiagnosticCategory, DiagnosticSeverity, Limits, SourcePosition, SourceRange, Token,
    TokenKind, ValueType,
};

/// Decimal tick units keep a level such as 162 × 0.1 equal to the quoted 16.2.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct PriceTick {
    pub size: f64,
    scale: f64,
    units: f64,
}

impl PriceTick {
    pub fn new(size: f64) -> Self {
        let mut scale = 1.0_f64;
        while size > 0.0 && scale.is_finite() {
            let units = (size * scale).round();
            if units / scale == size {
                return Self { size, scale, units };
            }
            scale *= 10.0;
        }
        Self::default()
    }

    pub fn snap(self, price: f64) -> f64 {
        if self.units == 0.0 {
            return price;
        }
        let quotient = price * self.scale / self.units;
        let whole = quotient.floor();
        // 按第四轮回测复核规则补偿十进制半跳的浮点误差。达到半跳的 1/10 时停用补偿。
        let tolerance = 1e-6_f64.max(quotient.abs() * (4.0 * f64::EPSILON));
        let threshold = if tolerance < 0.05 { 0.5 - tolerance } else { 0.5 };
        let ticks = if quotient - whole >= threshold { whole + 1.0 } else { whole };
        ticks * self.units / self.scale
    }

    pub fn floor_tick(self, price: f64) -> f64 {
        if self.units == 0.0 {
            return price;
        }
        let quotient = price * self.scale / self.units;
        let tolerance = 1e-9_f64.max(quotient.abs() * (4.0 * f64::EPSILON));
        let ticks = (quotient + tolerance).floor();
        ticks * self.units / self.scale
    }

    pub fn ceil_tick(self, price: f64) -> f64 {
        if self.units == 0.0 {
            return price;
        }
        let quotient = price * self.scale / self.units;
        let tolerance = 1e-9_f64.max(quotient.abs() * (4.0 * f64::EPSILON));
        let ticks = (quotient - tolerance).ceil();
        ticks * self.units / self.scale
    }
}
