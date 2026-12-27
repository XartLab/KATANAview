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
        // Only the fractional tick needs six decimals. Scaling all the ticks
        // together would lose the fraction at high prices or small tick sizes.
        let quotient = price * self.scale / self.units;
        let whole = quotient.floor();
        let micros = (quotient - whole) * 1_000_000.0;
        // The sixth decimal rounds up to half a tick at 0.4999995. Resolve
        // the boundary in quoted units, including negative ties away from zero.
        let up = if (micros - 499_999.5).abs() < 0.5 {
            let boundary = (whole * 1_000_000.0 + 499_999.5) * self.units
                / (self.scale * 1_000_000.0);
            price > boundary || (price == boundary && price >= 0.0)
        } else {
            micros.round() >= 500_000.0
        };
        let ticks = if up { whole + 1.0 } else { whole };
        ticks * self.units / self.scale
    }
}
