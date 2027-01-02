// SPDX-License-Identifier: AGPL-3.0-only
fn main() {
    #[cfg(feature = "node")]
    napi_build::setup();
}
