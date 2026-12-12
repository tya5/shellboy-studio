use super::{auth, digest, valid_hex};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use std::time::Instant;

#[derive(Default)]
pub(super) enum Slot {
    #[default]
    Empty,
    Pending {
        code: String,
        expires: Instant,
        answer: bool,
    },
    Granted {
        bearer: String,
        answer: Option<AnswerGrant>,
    },
}

pub(super) struct AnswerGrant {
    pub(super) tag: String,
    pub(super) key: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Grant {
    pub(super) bearer: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) answer: Option<String>,
}

impl Slot {
    pub(super) fn permits(&self, bearer: &str) -> bool {
        matches!(self, Self::Granted { bearer: expected, .. } if auth::same(expected, &digest(bearer)))
    }

    pub(super) fn answer(&self, bearer: &str) -> Result<&AnswerGrant, StatusCode> {
        if !self.permits(bearer) {
            return Err(StatusCode::UNAUTHORIZED);
        }
        match self {
            Self::Granted {
                answer: Some(grant),
                ..
            } => Ok(grant),
            _ => Err(StatusCode::FORBIDDEN),
        }
    }

    pub(super) fn redeem(&mut self, code: &str, now: Instant) -> Result<Grant, StatusCode> {
        let Self::Pending {
            code: expected,
            expires,
            answer,
        } = self
        else {
            return Err(StatusCode::UNAUTHORIZED);
        };
        if !valid_hex(code) || *expires <= now || !auth::same(expected, &digest(code)) {
            return Err(StatusCode::UNAUTHORIZED);
        }
        let random = || auth::random_hex().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR);
        let bearer = format!("{}{secret}", super::PREFIX, secret = random()?);
        let answer = if *answer {
            Some(AnswerGrant {
                tag: random()?,
                key: random()?,
            })
        } else {
            None
        };
        let grant = Grant {
            bearer: bearer.clone(),
            answer: answer.as_ref().map(|a| a.tag.clone()),
        };
        *self = Self::Granted {
            bearer: digest(&bearer),
            answer,
        };
        Ok(grant)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn only_answer_enrollment_admits_answers_and_revocation_destroys_it() {
        for answer in [false, true] {
            let now = Instant::now();
            let code = "a".repeat(64);
            let mut slot = Slot::Pending {
                code: digest(&code),
                expires: now + Duration::from_secs(1),
                answer,
            };
            let issued = slot.redeem(&code, now).unwrap();
            assert!(slot.permits(&issued.bearer));
            assert!(slot.redeem(&code, now).is_err());
            assert_eq!(slot.answer(&issued.bearer).is_ok(), answer);
            assert_eq!(issued.answer.is_some(), answer);
            slot = Slot::Empty;
            assert_eq!(
                slot.answer(&issued.bearer).err(),
                Some(StatusCode::UNAUTHORIZED)
            );
        }
    }
}
