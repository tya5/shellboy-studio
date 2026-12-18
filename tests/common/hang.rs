//! The one hang guard for integration tests (#565).
//!
//! This is not a timing claim. Tests assert order and outcome. A wait that can only fail by
//! never finishing goes through [`guard`], which turns that hang into a failure naming what the
//! test was waiting for, before the CI job timeout stops the whole run without saying where.
//! Do not add a shorter bound, a retry, or an assertion that something happens within a window.
use std::{fmt::Display, future::Future, panic::Location, time::Duration};

/// The single job-scale bound. It is below every CI job that runs these tests (ci.yml Checks:
/// 45 minutes, exact-owner.yml: 60 minutes), so a hang fails at its site, and it is not a claim
/// about how long any wait should take.
const BOUND: Duration = Duration::from_secs(600);

/// Await `future`; panic only if it never finishes within the job-scale bound.
#[track_caller]
pub fn guard<F: Future>(waiting_for: impl Display, future: F) -> impl Future<Output = F::Output> {
    let caller = Location::caller();
    async move {
        match tokio::time::timeout(BOUND, future).await {
            Ok(output) => output,
            Err(_) => panic!("hang guard: still waiting for {waiting_for} at {caller}"),
        }
    }
}
