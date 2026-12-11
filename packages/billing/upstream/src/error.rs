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
    UnsupportedVersion(u64),
}

impl Error {
    /// 宿主按它分流：账本版本不认识、账本内容坏了、其余是这次调用的参数不对。
    pub fn kind(&self) -> &'static str {
        match self {
            Error::UnsupportedVersion(_) => "unsupported_version",
            Error::Replay(_) => "corrupt",
            _ => "invalid",
        }
    }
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
            Error::UnsupportedVersion(version) => write!(f, "unsupported ledger version: {version}"),
        }
    }
}

impl std::error::Error for Error {}
