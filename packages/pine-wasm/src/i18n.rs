// SPDX-License-Identifier: GPL-3.0-only
//! Minimal English pass-through shim for upstream `crate::i18n` used by bundled indicators,
//! session_stats, and editor symbols.

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Marked(pub &'static str);

impl Marked {
    pub const fn new(text: &'static str) -> Self {
        Self(text)
    }

    pub const fn text(self) -> &'static str {
        self.0
    }

    pub const fn msgid(self) -> &'static str {
        self.0
    }
}

impl std::ops::Deref for Marked {
    type Target = str;

    fn deref(&self) -> &str {
        self.0
    }
}

impl AsRef<str> for Marked {
    fn as_ref(&self) -> &str {
        self.0
    }
}

impl serde::Serialize for Marked {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.0)
    }
}

#[macro_export]
macro_rules! tr {
    ($text:literal) => {
        $text
    };
    ($text:literal, $($name:ident = $val:expr),+ $(,)?) => {
        format!($text, $($name = $val),+)
    };
}

#[macro_export]
macro_rules! tr_noop {
    ($text:literal) => {
        $crate::i18n::Marked::new($text)
    };
}

pub use crate::tr;
pub use crate::tr_noop;

pub fn join_list<S: AsRef<str>>(items: &[S]) -> String {
    match items.len() {
        0 => String::new(),
        1 => items[0].as_ref().to_owned(),
        2 => format!("{} and {}", items[0].as_ref(), items[1].as_ref()),
        n => {
            let head: Vec<&str> = items[..n - 1].iter().map(AsRef::as_ref).collect();
            format!("{}, and {}", head.join(", "), items[n - 1].as_ref())
        }
    }
}

pub mod datetime {
    /// 0 = Monday .. 6 = Sunday (ISO weekday minus 1, matching upstream `session_stats`).
    pub fn weekday_short(day: usize) -> String {
        match day % 7 {
            0 => "Mon",
            1 => "Tue",
            2 => "Wed",
            3 => "Thu",
            4 => "Fri",
            5 => "Sat",
            _ => "Sun",
        }
        .to_owned()
    }
}
