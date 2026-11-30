// SPDX-License-Identifier: AGPL-3.0-only
//! Node 绑定（napi）。服务是 Node 进程，直接加载这个原生模块调用，不另起进程、不走 HTTP（#2499「Rust 怎么进服务」）。
//!
//! 过界的数据是按列的：文字列是字符串数组，数字列是 `Float64Array`。数字列里的空在 JS 这边是 NaN（进来的 NaN 也当空），
//! 日期是 `YYYY-MM-DD` 的字符串，整数列（毫秒时间戳）也走 `Float64Array`（2^53 以内不丢精度）。
//! 干活都在 libuv 的线程池里（`AsyncTask`），不占 JS 线程。

use std::sync::Arc;

use napi::bindgen_prelude::{AsyncTask, Float64Array};
use napi::{Env, Task};
use napi_derive::napi;
use polars::prelude::*;

use crate::error::EngineError;
use crate::lake::LocalLake;
use crate::schema::{self, ColumnType};
use crate::storage::{ScanRequest, Storage, day_to_epoch, epoch_to_day};

impl From<EngineError> for napi::Error {
    fn from(error: EngineError) -> Self {
        // 调用方给错东西（InvalidArg）与湖本身出错（GenericFailure）分开，JS 那边按 code 区分。
        let status = match error {
            EngineError::Invalid(_) => napi::Status::InvalidArg,
            _ => napi::Status::GenericFailure,
        };
        napi::Error::new(status, error.to_string())
    }
}

/// 一列。`strings` 与 `numbers` 给且只给一个。
#[napi(object)]
pub struct NativeColumn {
    pub name: String,
    pub strings: Option<Vec<Option<String>>>,
    pub numbers: Option<Float64Array>,
}

#[napi(object)]
pub struct NativeScanOptions {
    pub columns: Option<Vec<String>>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub symbols: Option<Vec<String>>,
}

#[napi(object)]
pub struct NativeAppendResult {
    pub rows: u32,
    pub replaced: bool,
}

/// 线程池里算出来的一列（还没变成 JS 的值）。
enum PlainColumn {
    Strings(String, Vec<Option<String>>),
    Numbers(String, Vec<f64>),
}

/// 在线程池里跑一个闭包，回到 JS 线程再把结果变成 JS 的值。
pub struct Job<T, J> {
    work: Option<Box<dyn FnOnce() -> crate::Result<T> + Send>>,
    finish: fn(T) -> J,
}

impl<T: Send + 'static, J: napi::bindgen_prelude::ToNapiValue + napi::bindgen_prelude::TypeName + 'static> Task
    for Job<T, J>
{
    type Output = T;
    type JsValue = J;

    fn compute(&mut self) -> napi::Result<T> {
        let work = self.work.take().expect("一个任务只跑一次");
        Ok(work()?)
    }

    fn resolve(&mut self, _env: Env, output: T) -> napi::Result<J> {
        Ok((self.finish)(output))
    }
}

fn job<T: Send + 'static, J: napi::bindgen_prelude::ToNapiValue + napi::bindgen_prelude::TypeName + 'static>(
    work: impl FnOnce() -> crate::Result<T> + Send + 'static,
    finish: fn(T) -> J,
) -> AsyncTask<Job<T, J>> {
    AsyncTask::new(Job {
        work: Some(Box::new(work)),
        finish,
    })
}

#[napi]
pub struct NativeLake {
    inner: Arc<LocalLake>,
}

#[napi]
impl NativeLake {
    /// 打开（没有就建）目录 `dir` 下的湖。会清掉上次没写完的东西，所以是同步的、只在启动时调一次。
    #[napi(factory)]
    pub fn open(dir: String) -> napi::Result<NativeLake> {
        Ok(NativeLake {
            inner: Arc::new(LocalLake::open(dir)?),
        })
    }

    #[napi]
    pub fn days(&self, table: String) -> AsyncTask<Job<Vec<String>, Vec<String>>> {
        let lake = self.inner.clone();
        job(move || lake.days(&table), |days| days)
    }

    #[napi]
    pub fn append(
        &self,
        table: String,
        day: String,
        columns: Vec<NativeColumn>,
    ) -> napi::Result<AsyncTask<Job<(usize, bool), NativeAppendResult>>> {
        // JS 的值只能在 JS 线程上读：这里先抄成帧，写文件与提交放到线程池。
        let frame = frame_of(&table, columns)?;
        let lake = self.inner.clone();
        Ok(job(
            move || {
                lake.append(&table, &day, frame)
                    .map(|outcome| (outcome.rows, outcome.replaced))
            },
            |(rows, replaced)| NativeAppendResult {
                rows: rows as u32,
                replaced,
            },
        ))
    }

    #[napi]
    pub fn scan(
        &self,
        table: String,
        options: NativeScanOptions,
    ) -> AsyncTask<Job<Vec<PlainColumnBox>, Vec<NativeColumn>>> {
        let lake = self.inner.clone();
        let wanted = options.columns.unwrap_or_default();
        // 一律按日期、代码排好再给：同一批行不管要哪几列，行序都一样（分两次要不同的列也能按行对上）。
        // 排序要这两列，调用方没要就先带上，排完再去掉。
        let mut columns = wanted.clone();
        if !columns.is_empty() {
            for key in [schema::DATE_COLUMN, schema::SYMBOL_COLUMN] {
                if !columns.iter().any(|name| name == key) {
                    columns.push(key.to_string());
                }
            }
        }
        let request = ScanRequest {
            columns,
            from: options.from,
            to: options.to,
            symbols: options.symbols,
        };
        job(
            move || {
                // 调用方写重了列：在加排序列之前查（加上以后就分不清是谁重的）。
                for (index, name) in wanted.iter().enumerate() {
                    if wanted[..index].contains(name) {
                        return Err(EngineError::Invalid(format!("列写重了：{name}")));
                    }
                }
                let mut frame = lake
                    .scan(&table, &request)?
                    .sort([schema::DATE_COLUMN, schema::SYMBOL_COLUMN], Default::default());
                if !wanted.is_empty() {
                    frame = frame.select(wanted.iter().map(|name| col(name.as_str())).collect::<Vec<_>>());
                }
                plain_columns(&frame.collect()?)
            },
            |columns| columns.into_iter().map(|column| column.0.into()).collect(),
        )
    }
}

/// `PlainColumn` 包一层：napi 的宏要求任务的类型是公开的。
pub struct PlainColumnBox(PlainColumn);

impl From<PlainColumn> for NativeColumn {
    fn from(column: PlainColumn) -> Self {
        match column {
            PlainColumn::Strings(name, values) => NativeColumn {
                name,
                strings: Some(values),
                numbers: None,
            },
            PlainColumn::Numbers(name, values) => NativeColumn {
                name,
                strings: None,
                numbers: Some(Float64Array::new(values)),
            },
        }
    }
}

fn invalid(message: String) -> napi::Error {
    EngineError::Invalid(message).into()
}

fn frame_of(table: &str, columns: Vec<NativeColumn>) -> napi::Result<DataFrame> {
    let def = schema::table(table).ok_or_else(|| invalid(format!("没有这张表：{table}")))?;
    let mut built = Vec::with_capacity(columns.len());
    for column in columns {
        let Some(kind) = def.column(&column.name).map(|column| column.kind) else {
            return Err(invalid(format!("表 {table} 没有这一列：{}", column.name)));
        };
        let name: PlSmallStr = column.name.as_str().into();
        let series = match (kind, column.strings, column.numbers) {
            (ColumnType::Text, Some(values), None) => Column::new(name, values),
            (ColumnType::Date, Some(values), None) => {
                let mut days = Vec::with_capacity(values.len());
                for value in values {
                    days.push(match value {
                        None => None,
                        Some(day) => {
                            Some(day_to_epoch(&day).ok_or_else(|| invalid(format!("日期要写成 YYYY-MM-DD：{day}")))?)
                        }
                    });
                }
                Column::new(name, days)
                    .cast(&DataType::Date)
                    .map_err(EngineError::from)?
            }
            (ColumnType::Float, None, Some(values)) => Column::new(
                name,
                values
                    .iter()
                    .map(|value| (!value.is_nan()).then_some(*value))
                    .collect::<Vec<_>>(),
            ),
            (ColumnType::Int, None, Some(values)) => {
                let mut whole = Vec::with_capacity(values.len());
                for value in values.iter() {
                    whole.push(if value.is_nan() {
                        None
                    } else if value.fract() != 0.0 || value.abs() > 9_007_199_254_740_992.0 {
                        return Err(invalid(format!("{} 列要整数，给的是 {value}", column.name)));
                    } else {
                        Some(*value as i64)
                    });
                }
                Column::new(name, whole)
            }
            (ColumnType::Text | ColumnType::Date, _, _) => {
                return Err(invalid(format!("{} 列要字符串数组", column.name)));
            }
            (ColumnType::Float | ColumnType::Int, _, _) => {
                return Err(invalid(format!("{} 列要 Float64Array", column.name)));
            }
        };
        built.push(series);
    }
    let height = built.first().map_or(0, Column::len);
    if built.iter().any(|column| column.len() != height) {
        return Err(invalid("各列的长度不一样".into()));
    }
    Ok(DataFrame::new_infer_height(built).map_err(EngineError::from)?)
}

fn plain_columns(frame: &DataFrame) -> crate::Result<Vec<PlainColumnBox>> {
    let mut out = Vec::with_capacity(frame.width());
    for column in frame.columns() {
        let name = column.name().to_string();
        let series = column.as_materialized_series();
        let plain = match series.dtype() {
            DataType::String => PlainColumn::Strings(
                name,
                series.str()?.iter().map(|value| value.map(str::to_string)).collect(),
            ),
            DataType::Date => {
                let days = series.cast(&DataType::Int32)?;
                PlainColumn::Strings(name, days.i32()?.iter().map(|value| value.map(epoch_to_day)).collect())
            }
            DataType::Int64 => PlainColumn::Numbers(
                name,
                series
                    .i64()?
                    .iter()
                    .map(|value| value.map_or(f64::NAN, |v| v as f64))
                    .collect(),
            ),
            _ => {
                let floats = series.cast(&DataType::Float64)?;
                PlainColumn::Numbers(
                    name,
                    floats.f64()?.iter().map(|value| value.unwrap_or(f64::NAN)).collect(),
                )
            }
        };
        out.push(PlainColumnBox(plain));
    }
    Ok(out)
}
