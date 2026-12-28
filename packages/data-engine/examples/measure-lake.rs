// SPDX-License-Identifier: AGPL-3.0-only
//! 量一下本地湖在 Rust 这一侧（不过 Node 的界）读写要多久。合成的全市场日线，价是确定的伪随机。
//! 用法：cargo run --release --example measure-lake -- [天数=260] [每天的票数=5500] [目录=系统临时目录]

use std::time::Instant;

use katana_data_engine::{LocalLake, ScanRequest, Storage};
use polars::prelude::*;

fn main() {
    let mut args = std::env::args().skip(1);
    let days: usize = args.next().and_then(|value| value.parse().ok()).unwrap_or(260);
    let count: usize = args.next().and_then(|value| value.parse().ok()).unwrap_or(5500);
    let base = args
        .next()
        .map(std::path::PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join(format!("katana-measure-lake-{}", std::process::id()));
    let lake = LocalLake::open(&dir).unwrap();

    let symbols: Vec<String> = (0..count)
        .map(|at| format!("{at:06}.{}", if at % 2 == 1 { "XSHG" } else { "XSHE" }))
        .collect();
    let names: Vec<String> = (0..count).map(|at| format!("股票{at}")).collect();
    let mut seed: u64 = 42;
    let mut random = move || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 11) as f64 / (1u64 << 53) as f64
    };
    let mut last: Vec<f64> = (0..count).map(|_| 5.0 + random() * 50.0).collect();
    // 从 2025-01-01 起跳过周末。
    let mut dates = Vec::with_capacity(days);
    let mut epoch = 20_089_i32;
    while dates.len() < days {
        if !matches!((epoch + 4).rem_euclid(7), 0 | 6) {
            dates.push(epoch);
        }
        epoch += 1;
    }
    let day_text = |epoch: i32| {
        Series::new("d".into(), [epoch])
            .cast(&DataType::Date)
            .unwrap()
            .cast(&DataType::String)
            .unwrap()
            .str()
            .unwrap()
            .get(0)
            .unwrap()
            .to_string()
    };

    let started = Instant::now();
    let mut texts = Vec::with_capacity(days);
    for &epoch in &dates {
        let prev = last.clone();
        for value in &mut last {
            *value = (*value * (1.0 + (random() - 0.5) * 0.06) * 100.0).round() / 100.0;
        }
        let day = day_text(epoch);
        let frame = DataFrame::new_infer_height(vec![
            Column::new("symbol".into(), &symbols),
            Column::new("name".into(), &names),
            Column::new("open".into(), &prev),
            Column::new(
                "high".into(),
                last.iter()
                    .zip(&prev)
                    .map(|(a, b)| a.max(*b) + 0.01)
                    .collect::<Vec<_>>(),
            ),
            Column::new(
                "low".into(),
                last.iter()
                    .zip(&prev)
                    .map(|(a, b)| a.min(*b) - 0.01)
                    .collect::<Vec<_>>(),
            ),
            Column::new("close".into(), &last),
            Column::new("prev_close".into(), &prev),
            Column::new("volume".into(), vec![1.0e6; count]),
            Column::new(
                "amount".into(),
                last.iter().map(|close| close * 1.0e6).collect::<Vec<_>>(),
            ),
            Column::new("source".into(), vec!["tdx"; count]),
            Column::new("as_of".into(), vec![i64::from(epoch) * 86_400_000; count]),
            Column::new(
                "available_at".into(),
                vec![i64::from(epoch) * 86_400_000 + 9_000_000; count],
            ),
        ])
        .unwrap();
        lake.append("daily_raw", &day, frame).unwrap();
        texts.push(day);
    }
    println!("{days} 天 × {count} 只，目录 {}", dir.display());
    println!("写 {days} 天：{} ms", started.elapsed().as_millis());

    let timed = |label: &str, work: &dyn Fn() -> usize| {
        let mut times: Vec<u128> = (0..5)
            .map(|_| {
                let started = Instant::now();
                std::hint::black_box(work());
                started.elapsed().as_millis()
            })
            .collect();
        let shown = format!("{times:?}");
        times.sort();
        println!("{label}：中位 {} ms（5 次：{shown}）", times[2]);
    };
    let needed = [
        "symbol",
        "date",
        "name",
        "open",
        "high",
        "close",
        "prev_close",
        "amount",
    ]
    .map(String::from)
    .to_vec();
    timed("读全部 8 列（collect）", &|| {
        lake.scan(
            "daily_raw",
            &ScanRequest {
                columns: needed.clone(),
                ..Default::default()
            },
        )
        .unwrap()
        .collect()
        .unwrap()
        .height()
    });
    timed(
        "每只票近 250 日的最高价、成交额合计（group_by 代码）",
        &|| {
            lake.scan(
                "daily_raw",
                &ScanRequest {
                    from: Some(texts[days.saturating_sub(250)].clone()),
                    ..Default::default()
                },
            )
            .unwrap()
            .group_by([col("symbol")])
            .agg([
                col("high").max().alias("high"),
                col("amount").sum().alias("amount"),
                len().alias("days"),
            ])
            .collect()
            .unwrap()
            .height()
        },
    );
    timed("一只票的全部历史", &|| {
        lake.scan(
            "daily_raw",
            &ScanRequest {
                symbols: Some(vec![symbols[1234.min(count - 1)].clone()]),
                ..Default::default()
            },
        )
        .unwrap()
        .collect()
        .unwrap()
        .height()
    });
    timed("最近 5 天全市场", &|| {
        lake.scan(
            "daily_raw",
            &ScanRequest {
                from: Some(texts[days.saturating_sub(5)].clone()),
                ..Default::default()
            },
        )
        .unwrap()
        .collect()
        .unwrap()
        .height()
    });
    timed("days()", &|| lake.days("daily_raw").unwrap().len());
    drop(lake);
    std::fs::remove_dir_all(&dir).unwrap();
}
