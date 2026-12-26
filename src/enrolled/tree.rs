//! Fixed read-only projections for the enrolled ordinary Thread tree.
use super::*;
use shellboy_protocol::{
    command_args::{ThreadListOrder, ThreadListState},
    thread_reply::ThreadSummary,
};
use std::collections::HashSet;

pub(super) const CAPABILITY_HEADER: &str = "x-shellboy-enrolled-capability";
pub(super) const CAPABILITY: &str = "enrolled-thread-tree-v1";

pub(super) fn advertise(response: &mut Response) {
    response.headers_mut().insert(
        CAPABILITY_HEADER,
        header::HeaderValue::from_static(CAPABILITY),
    );
}

pub(super) const PATH: &str = "/enrolled-read/thread-tree";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Count {
    All,
    Running,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Query {
    Roots {
        limit: u32,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "cursor"
        )]
        cursor: Option<String>,
    },
    Children {
        parent_thread_id: String,
        limit: u32,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "cursor"
        )]
        cursor: Option<String>,
    },
    ChildTotal {
        parent_thread_id: String,
        count: Count,
    },
}

fn cursor<'de, D: serde::Deserializer<'de>>(input: D) -> Result<Option<String>, D::Error> {
    String::deserialize(input).map(Some)
}

fn bounded(value: &str, max: usize) -> bool {
    (1..=max).contains(&value.len())
}

impl Query {
    fn args(&self) -> Result<ThreadListArgs, StatusCode> {
        let mut args = ThreadListArgs {
            archived: ArchivedFilter::Exclude,
            ..Default::default()
        };
        match self {
            Self::Roots { limit, cursor } | Self::Children { limit, cursor, .. } => {
                if !(1..=LIMIT).contains(limit)
                    || cursor.as_deref().is_some_and(|value| !bounded(value, 1024))
                {
                    return Err(StatusCode::BAD_REQUEST);
                }
                args.limit = Some(*limit);
                args.cursor.clone_from(cursor);
                args.order = Some(ThreadListOrder::Created);
                args.roots = matches!(self, Self::Roots { .. });
            }
            Self::ChildTotal { count, .. } => {
                args.count_only = true;
                args.state = (*count == Count::Running).then_some(ThreadListState::Running);
            }
        }
        if let Self::Children {
            parent_thread_id, ..
        }
        | Self::ChildTotal {
            parent_thread_id, ..
        } = self
        {
            if !bounded(parent_thread_id, 128) {
                return Err(StatusCode::BAD_REQUEST);
            }
            args.parent = Some(parent_thread_id.clone());
        }
        Ok(args)
    }

    fn project(&self, page: ThreadListPage) -> Result<Page, StatusCode> {
        let ThreadListPage {
            items,
            next_cursor,
            total,
            ..
        } = page;
        let projected = match self {
            Self::Roots { limit, .. } => Page::Roots {
                limit: *limit,
                items,
                next_cursor,
            },
            Self::Children {
                parent_thread_id,
                limit,
                ..
            } => Page::Children {
                parent_thread_id: parent_thread_id.clone(),
                limit: *limit,
                items,
                next_cursor,
            },
            Self::ChildTotal {
                parent_thread_id,
                count,
            } if items.is_empty() && next_cursor.is_none() => Page::ChildTotal {
                parent_thread_id: parent_thread_id.clone(),
                count: *count,
                total: total.ok_or(StatusCode::BAD_GATEWAY)?,
            },
            Self::ChildTotal { .. } => return Err(StatusCode::BAD_GATEWAY),
        };
        projected
            .admits(self)
            .then_some(projected)
            .ok_or(StatusCode::BAD_GATEWAY)
    }
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Page {
    Roots {
        limit: u32,
        items: Vec<ThreadSummary>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "cursor"
        )]
        next_cursor: Option<String>,
    },
    Children {
        parent_thread_id: String,
        limit: u32,
        items: Vec<ThreadSummary>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "cursor"
        )]
        next_cursor: Option<String>,
    },
    ChildTotal {
        parent_thread_id: String,
        count: Count,
        total: u64,
    },
}

impl Page {
    fn admits(&self, query: &Query) -> bool {
        let (items, next_cursor, limit, parent) = match (self, query) {
            (
                Self::Roots {
                    limit,
                    items,
                    next_cursor,
                },
                Query::Roots {
                    limit: expected, ..
                },
            ) if limit == expected => (items, next_cursor, limit, None),
            (
                Self::Children {
                    parent_thread_id,
                    limit,
                    items,
                    next_cursor,
                },
                Query::Children {
                    parent_thread_id: parent,
                    limit: expected,
                    ..
                },
            ) if parent_thread_id == parent && limit == expected => {
                (items, next_cursor, limit, Some(parent.as_str()))
            }
            (
                Self::ChildTotal {
                    parent_thread_id,
                    count,
                    total,
                },
                Query::ChildTotal {
                    parent_thread_id: parent,
                    count: expected,
                },
            ) => {
                return parent_thread_id == parent
                    && count == expected
                    && *total <= 9_007_199_254_740_991;
            }
            _ => return false,
        };
        let mut seen = HashSet::new();
        items.len() <= *limit as usize
            && next_cursor
                .as_deref()
                .is_none_or(|value| bounded(value, 1024))
            && items.iter().all(|row| {
                !row.thread_id.is_empty()
                    && row.archived_at.is_none()
                    && seen.insert(&row.thread_id)
                    && parent.is_none_or(|id| row.parent_thread_id.as_deref() == Some(id))
            })
    }
}

pub(super) async fn handle<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(query): Json<Query>,
) -> Result<Response, StatusCode> {
    let args = query.args()?;
    if headers.contains_key(header::AUTHORIZATION)
        && let Some(issuer) = &state.enrolled.issuer
    {
        let token = bearer(&headers)?;
        let revoked = state.enrolled.revoked.subscribe();
        let page = granted_read(&state, &headers, Command::ThreadList(args)).await?;
        let slot = issuer.lock().await;
        if !slot.permits(token) || revoked.has_changed().unwrap_or(true) {
            return Err(StatusCode::UNAUTHORIZED);
        }
        Ok(json_response(query.project(page)?))
    } else {
        relay(&state, &headers, &query).await
    }
}

async fn relay<O: Owner>(
    state: &AppState<O>,
    headers: &HeaderMap,
    query: &Query,
) -> Result<Response, StatusCode> {
    let browser = person(state, headers)?;
    let upstream = state
        .enrolled
        .upstream
        .as_ref()
        .ok_or(StatusCode::NOT_FOUND)?;
    let owner = upstream.origin.origin().ascii_serialization();
    let denied = || json_response(serde_json::json!({"state": "sign_in_needed", "owner": owner}));
    let _permit = state
        .global
        .try_acquire()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    tokio::time::timeout(TIMEOUT, async {
        let token = {
            let slot = upstream.session.lock().await;
            let Some(session) = slot
                .as_ref()
                .filter(|session| auth::same(&session.browser, &browser))
            else {
                return Ok(denied());
            };
            session.bearer.clone()
        };
        let call = request_body(upstream.request(PATH).bearer_auth(&token), query)?;
        let reply = upstream_request::<Page>(call, &state.cancel, BODY_LIMIT).await;
        let mut slot = upstream.session.lock().await;
        if !slot.as_ref().is_some_and(|session| {
            auth::same(&session.browser, &browser) && auth::same(&session.bearer, &token)
        }) {
            return Ok(denied());
        }
        match reply {
            Ok(page) if page.admits(query) => Ok(json_response(
                serde_json::json!({"state": "ready", "owner": owner, "page": page}),
            )),
            Ok(_) => Err(StatusCode::BAD_GATEWAY),
            Err(StatusCode::UNAUTHORIZED) => {
                *slot = None;
                Ok(denied())
            }
            Err(error) => Err(error),
        }
    })
    .await
    .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn args(value: Value) -> Result<ThreadListArgs, StatusCode> {
        serde_json::from_value::<Query>(value)
            .map_err(|_| StatusCode::BAD_REQUEST)?
            .args()
    }

    #[test]
    fn query_admits_only_the_three_nonarchived_read_scopes() {
        let roots = args(json!({"kind":"roots","limit":1,"cursor":"opaque"})).unwrap();
        assert!(roots.roots && !roots.count_only);
        assert_eq!(roots.order, Some(ThreadListOrder::Created));
        assert_eq!(roots.archived, ArchivedFilter::Exclude);
        assert_eq!(roots.cursor.as_deref(), Some("opaque"));
        let children = args(json!({"kind":"children","parent_thread_id":"p","limit":50})).unwrap();
        assert_eq!(children.parent.as_deref(), Some("p"));
        assert!(!children.roots && !children.count_only);
        for (count, state) in [("all", None), ("running", Some(ThreadListState::Running))] {
            let total =
                args(json!({"kind":"child_total","parent_thread_id":"p","count":count})).unwrap();
            assert!(total.count_only && total.cursor.is_none());
            assert_eq!(total.state, state);
        }
        for value in [
            json!({"kind":"roots","limit":51}),
            json!({"kind":"roots","limit":1,"cursor":null}),
            json!({"kind":"roots","limit":1,"cursor":""}),
            json!({"kind":"roots","limit":1,"cursor":"x".repeat(1025)}),
            json!({"kind":"roots","limit":1,"archived":"include"}),
            json!({"kind":"children","parent_thread_id":"\u{00e9}".repeat(65),"limit":1}),
            json!({"kind":"child_total","parent_thread_id":"p","count":"all","cursor":"c"}),
        ] {
            assert!(matches!(args(value), Err(StatusCode::BAD_REQUEST)));
        }
    }

    #[test]
    fn relay_requires_the_requested_scope_and_does_not_treat_empty_as_end() {
        let query = serde_json::from_value(json!({"kind":"roots","limit":2})).unwrap();
        let empty = serde_json::from_value::<Page>(
            json!({"kind":"roots","limit":2,"items":[],"next_cursor":"more"}),
        )
        .unwrap();
        assert!(empty.admits(&query));
        let query = serde_json::from_value(
            json!({"kind":"child_total","parent_thread_id":"p","count":"all"}),
        )
        .unwrap();
        for (parent, count, total, expected) in [
            ("p", "all", 0u64, true),
            ("q", "all", 0, false),
            ("p", "running", 0, false),
            ("p", "all", 9_007_199_254_740_992, false),
        ] {
            let page = serde_json::from_value::<Page>(
                json!({"kind":"child_total","parent_thread_id":parent,"count":count,"total":total}),
            )
            .unwrap();
            assert_eq!(page.admits(&query), expected);
        }
    }
}
