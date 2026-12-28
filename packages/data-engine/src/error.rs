// SPDX-License-Identifier: AGPL-3.0-only
use thiserror::Error;

#[derive(Debug, Error)]
pub enum EngineError {
    /// 调用方给的东西不对（表不存在、列对不上、日期格式错）。
    #[error("{0}")]
    Invalid(String),
    /// 湖自己的状态不对（目录库里的东西跟预期对不上、别的进程占着湖）。不是调用方的错。
    #[error("{0}")]
    Lake(String),
    #[error("DuckLake 目录：{0}")]
    Catalog(#[from] ducklake_storage::StorageError),
    #[error("Polars：{0}")]
    Polars(#[from] polars::error::PolarsError),
    #[error("文件：{0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, EngineError>;

pub(crate) fn invalid<T>(message: impl Into<String>) -> Result<T> {
    Err(EngineError::Invalid(message.into()))
}

pub(crate) fn broken<T>(message: impl Into<String>) -> Result<T> {
    Err(EngineError::Lake(message.into()))
}
