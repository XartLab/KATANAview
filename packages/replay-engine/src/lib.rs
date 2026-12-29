// SPDX-License-Identifier: AGPL-3.0-only
//! Fixed-point (`i128`) replay matching kernel for KATANAview.

pub mod engine;
pub mod fixed;

#[cfg(feature = "node")]
pub mod node;
