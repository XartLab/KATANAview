use std::fmt;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Error {
    Overflow,
    Negative,
    Invalid(&'static str),
    UnknownCall(String),
    Catalog(String),
    Usage(String),
    Replay(&'static str),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Overflow => f.write_str("amount overflows i64"),
            Error::Negative => f.write_str("negative tokens or price"),
            Error::Invalid(what) => write!(f, "invalid argument: {what}"),
            Error::UnknownCall(key) => write!(f, "unknown call key: {key}"),
            Error::Catalog(what) => write!(f, "bad catalog: {what}"),
            Error::Usage(what) => write!(f, "bad usage: {what}"),
            Error::Replay(what) => write!(f, "cannot replay event: {what}"),
        }
    }
}

impl std::error::Error for Error {}
