// SPDX-License-Identifier: AGPL-3.0-only
//! Checked fixed-point decimal arithmetic (`i128`, 8 fractional digits).

use thiserror::Error;

/// Fixed-point scaling factor (`10^8`).
pub const FIXED_SCALE: i128 = 100_000_000;
const SCALE_DIGITS: usize = 8;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum FixedError {
    #[error("invalid decimal string: {0}")]
    InvalidFormat(String),
    #[error("fixed-point arithmetic overflow")]
    Overflow,
}

/// Checked fixed-point decimal with 8 fractional digits.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Fixed(pub i128);

impl Fixed {
    pub const ZERO: Self = Self(0);

    /// Parses an ASCII decimal string (up to 8 fractional digits) without floating-point rounding.
    pub fn parse(raw: &str) -> Result<Self, FixedError> {
        let s = raw.trim();
        if s.is_empty() {
            return Err(FixedError::InvalidFormat(raw.to_owned()));
        }
        let (neg, body) = if let Some(rest) = s.strip_prefix('-') {
            (true, rest)
        } else if let Some(rest) = s.strip_prefix('+') {
            (false, rest)
        } else {
            (false, s)
        };
        if body.is_empty() {
            return Err(FixedError::InvalidFormat(raw.to_owned()));
        }
        let mut parts = body.split('.');
        let int_str = parts.next().unwrap_or("");
        let frac_str = parts.next().unwrap_or("");
        if parts.next().is_some() || (int_str.is_empty() && frac_str.is_empty()) {
            return Err(FixedError::InvalidFormat(raw.to_owned()));
        }
        if !int_str.bytes().all(|b| b.is_ascii_digit()) || !frac_str.bytes().all(|b| b.is_ascii_digit()) {
            return Err(FixedError::InvalidFormat(raw.to_owned()));
        }
        let int_val: i128 = if int_str.is_empty() {
            0
        } else {
            int_str
                .parse::<i128>()
                .map_err(|_| FixedError::Overflow)?
        };
        let mut frac_val: i128 = 0;
        for (idx, b) in frac_str.bytes().take(SCALE_DIGITS).enumerate() {
            let digit = (b - b'0') as i128;
            let pow = 10_i128.pow((SCALE_DIGITS - 1 - idx) as u32);
            frac_val = frac_val
                .checked_add(digit.checked_mul(pow).ok_or(FixedError::Overflow)?)
                .ok_or(FixedError::Overflow)?;
        }
        let scaled = int_val
            .checked_mul(FIXED_SCALE)
            .and_then(|v| v.checked_add(frac_val))
            .ok_or(FixedError::Overflow)?;
        Ok(Self(if neg {
            scaled.checked_neg().ok_or(FixedError::Overflow)?
        } else {
            scaled
        }))
    }

    pub fn from_f64(value: f64) -> Result<Self, FixedError> {
        if !value.is_finite() {
            return Err(FixedError::InvalidFormat(value.to_string()));
        }
        let scaled = (value * (FIXED_SCALE as f64)).round();
        if scaled < (i128::MIN as f64) || scaled > (i128::MAX as f64) {
            return Err(FixedError::Overflow);
        }
        Ok(Self(scaled as i128))
    }

    pub fn checked_add(self, rhs: Self) -> Result<Self, FixedError> {
        self.0.checked_add(rhs.0).map(Self).ok_or(FixedError::Overflow)
    }

    /// Multiplies two fixed-point numbers with half-up rounding back to `FIXED_SCALE`.
    pub fn checked_mul(self, rhs: Self) -> Result<Self, FixedError> {
        let prod = self.0.checked_mul(rhs.0).ok_or(FixedError::Overflow)?;
        let half = if prod >= 0 { FIXED_SCALE / 2 } else { -(FIXED_SCALE / 2) };
        let rounded = prod.checked_add(half).ok_or(FixedError::Overflow)? / FIXED_SCALE;
        Ok(Self(rounded))
    }

    /// Formats to canonical stripped decimal string (e.g. `"0.3005"`, `"100"`).
    pub fn to_decimal_string(self) -> String {
        if self.0 == 0 {
            return "0".to_owned();
        }
        let neg = self.0 < 0;
        let abs = self.0.unsigned_abs();
        let scale = FIXED_SCALE as u128;
        let int_part = abs / scale;
        let frac_part = abs % scale;
        let prefix = if neg { "-" } else { "" };
        if frac_part == 0 {
            return format!("{prefix}{int_part}");
        }
        let frac_padded = format!("{frac_part:08}");
        let trimmed = frac_padded.trim_end_matches('0');
        format!("{prefix}{int_part}.{trimmed}")
    }
}
