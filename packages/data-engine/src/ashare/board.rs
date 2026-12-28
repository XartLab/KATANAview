// SPDX-License-Identifier: AGPL-3.0-only
//! 代码归哪个板块（模拟全市场用）。

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Board {
    Main,
    Chinext,
    Star,
    Bse,
}

impl Board {
    pub fn key(self) -> &'static str {
        match self {
            Board::Main => "main",
            Board::Chinext => "chinext",
            Board::Star => "star",
            Board::Bse => "bse",
        }
    }
}

/// 代码.交易所（XSHG / XSHE / BJSE）→ 板块，按代码前缀判。
pub fn board_of(symbol: &str) -> Board {
    let (code, venue) = symbol.split_once('.').unwrap_or((symbol, ""));
    if venue == "BJSE" || ["43", "83", "87", "92"].iter().any(|p| code.starts_with(p)) {
        Board::Bse
    } else if code.starts_with("68") {
        Board::Star
    } else if code.starts_with("30") {
        Board::Chinext
    } else {
        Board::Main
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boards() {
        assert_eq!(board_of("600000.XSHG"), Board::Main);
        assert_eq!(board_of("300750.XSHE"), Board::Chinext);
        assert_eq!(board_of("688981.XSHG"), Board::Star);
        assert_eq!(board_of("920999.BJSE"), Board::Bse);
    }
}
