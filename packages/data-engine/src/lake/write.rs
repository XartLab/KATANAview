// SPDX-License-Identifier: AGPL-3.0-only
//! 写一个交易日的 Parquet 文件：对齐表结构、带上 field_id、算目录库要的列统计。

use std::fs::{self, File};
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use ducklake_catalog::ColumnId;
use polars::prelude::*;
use polars_arrow::datatypes::{ArrowSchema, Field as ArrowField, Metadata};
use polars_parquet::write::{
    CompressionOptions, FileWriter, RowGroupIterator, StatisticsOptions, Version, WriteOptions, get_dtype_encoding,
};

use super::catalog::TableHandle;
use crate::error::{Result, invalid};
use crate::schema::{ColumnType, DATE_COLUMN, SYMBOL_COLUMN, TableDef};
use crate::storage::{day_to_epoch, epoch_to_day};

/// Parquet 里列的编号放在 Arrow 字段的这个元数据键下（Parquet 与 Arrow 的约定，Polars 写文件时认它）。
/// 数据文件名的前缀（DuckLake 自己写的文件也叫这个）。
pub(crate) const FILE_PREFIX: &str = "ducklake-";
const FIELD_ID_KEY: &str = "PARQUET:field_id";

pub(crate) struct ColumnStats {
    pub column_id: ColumnId,
    pub null_count: usize,
    pub min: Option<String>,
    pub max: Option<String>,
    pub contains_nan: Option<bool>,
}

pub(crate) struct StagedFile {
    pub path: PathBuf,
    pub file_name: String,
    pub rows: usize,
    pub size_bytes: u64,
    pub stats: Vec<ColumnStats>,
}

/// 把调用方给的帧对齐成表的样子：列齐、顺序同表定义、类型转对；日期列不给就按 `day` 补，给了就必须全是 `day`。
/// 多出来的列、不许空的列里有空、同一只票出现两行，都算调用方的错，不悄悄丢、不悄悄留一行。
pub(crate) fn conform(def: &TableDef, day: &str, frame: DataFrame) -> Result<DataFrame> {
    if frame.height() == 0 {
        return invalid(format!("{day} 一行都没有：没有数就不写这一天，不写空文件"));
    }
    for name in frame.get_column_names() {
        if def.column(name).is_none() {
            return invalid(format!("表 {} 没有这一列：{name}", def.name));
        }
    }
    let Some(epoch) = day_to_epoch(day) else {
        return invalid(format!("日期要写成 YYYY-MM-DD：{day}"));
    };
    let day_expr = lit(epoch).cast(DataType::Date);
    let mut columns = Vec::with_capacity(def.columns.len());
    for column in def.columns {
        let present = frame.get_column_names().iter().any(|name| name.as_str() == column.name);
        let expr = if present {
            col(column.name).strict_cast(column.kind.polars())
        } else if column.name == DATE_COLUMN {
            day_expr.clone()
        } else if column.nullable {
            lit(NULL).cast(column.kind.polars())
        } else {
            return invalid(format!("缺少必填的列：{}", column.name));
        };
        columns.push(expr.alias(column.name));
    }
    let frame = frame.lazy().select(columns).collect()?;
    for column in def.columns.iter().filter(|column| !column.nullable) {
        if frame.column(column.name)?.null_count() > 0 {
            return invalid(format!("{} 列不许空", column.name));
        }
    }
    let other_days = frame
        .clone()
        .lazy()
        .filter(col(DATE_COLUMN).neq(day_expr))
        .collect()?
        .height();
    if other_days > 0 {
        return invalid(format!("有 {other_days} 行的日期不是 {day}"));
    }
    let symbols = frame.column(SYMBOL_COLUMN)?.as_materialized_series().n_unique()?;
    if symbols != frame.height() {
        return invalid(format!("{day} 有重复的代码（{} 行、{symbols} 个代码）", frame.height()));
    }
    Ok(frame.lazy().sort([SYMBOL_COLUMN], Default::default()).collect()?)
}

/// 写到暂存目录并落盘。文件名带 UUIDv7：每次写都是新文件，旧文件在提交前一直有效。
pub(crate) fn write_staged(staging: &Path, table: &TableHandle, frame: &mut DataFrame) -> Result<StagedFile> {
    fs::create_dir_all(staging)?;
    let file_name = format!("{FILE_PREFIX}{}.parquet", uuid::Uuid::now_v7());
    let path = staging.join(&file_name);
    let schema: ArrowSchema = frame
        .schema()
        .iter_fields()
        .zip(&table.columns)
        .map(|(field, (name, id))| {
            debug_assert_eq!(field.name().as_str(), name);
            let arrow = field.to_arrow(CompatLevel::newest());
            let metadata = Metadata::from_iter([(FIELD_ID_KEY.into(), id.0.to_string().into())]);
            (
                arrow.name.clone(),
                ArrowField {
                    metadata: Some(Arc::new(metadata)),
                    ..arrow
                },
            )
        })
        .collect();
    let options = WriteOptions {
        statistics: StatisticsOptions::default(),
        // zstd：同 Polars 的默认；DuckDB 与 hyparquet 都读得了。
        compression: CompressionOptions::Zstd(None),
        version: Version::V1,
        data_page_size: None,
    };
    let encodings = schema
        .iter_values()
        .map(|field| get_dtype_encoding(&field.dtype))
        .collect();
    // 一天一个文件、约五千行：一个 row group。
    frame.rechunk_mut_par();
    let batches: Vec<_> = frame
        .iter_chunks(CompatLevel::newest(), false)
        .map(PolarsResult::Ok)
        .collect();
    let groups = RowGroupIterator::try_new(batches.into_iter(), &schema, options, encodings)?;
    let mut writer = FileWriter::try_new(BufWriter::new(File::create(&path)?), schema, options)?;
    for group in groups {
        // 每个 row group 就是整帧（上面合成了一块）。
        writer.write(frame.height() as u64, group?)?;
    }
    let size_bytes = writer.end(None)?;
    let file = writer.into_inner().into_inner().map_err(|error| error.into_error())?;
    file.sync_all()?;
    // 上面落了盘才改名、才提交：断电后目录库里登记的文件一定是完整的。
    Ok(StagedFile {
        path,
        file_name,
        rows: frame.height(),
        size_bytes,
        stats: column_stats(table, frame)?,
    })
}

fn column_stats(table: &TableHandle, frame: &DataFrame) -> Result<Vec<ColumnStats>> {
    let mut all = Vec::with_capacity(table.columns.len());
    for (name, column_id) in &table.columns {
        let series = frame.column(name)?.as_materialized_series();
        let kind = match series.dtype() {
            DataType::String => ColumnType::Text,
            DataType::Date => ColumnType::Date,
            DataType::Int64 => ColumnType::Int,
            _ => ColumnType::Float,
        };
        let (min, max, contains_nan) = match kind {
            ColumnType::Text => {
                let values = series.str()?;
                let present = || values.iter().flatten();
                (
                    present().min().map(str::to_string),
                    present().max().map(str::to_string),
                    None,
                )
            }
            ColumnType::Date => {
                let days = series.cast(&DataType::Int32)?;
                let values = days.i32()?;
                (values.min().map(epoch_to_day), values.max().map(epoch_to_day), None)
            }
            ColumnType::Int => {
                let values = series.i64()?;
                (
                    values.min().map(|v| v.to_string()),
                    values.max().map(|v| v.to_string()),
                    None,
                )
            }
            ColumnType::Float => {
                let values = series.f64()?;
                // 统计里的最小最大不含 NaN（DuckLake 另有 contains_nan 一栏）。
                let finite = || values.iter().flatten().filter(|value| !value.is_nan());
                let nan = values.iter().flatten().any(f64::is_nan);
                (
                    finite().reduce(f64::min).map(|v| v.to_string()),
                    finite().reduce(f64::max).map(|v| v.to_string()),
                    Some(nan),
                )
            }
        };
        all.push(ColumnStats {
            column_id: *column_id,
            null_count: series.null_count(),
            min,
            max,
            contains_nan,
        });
    }
    Ok(all)
}
