//! The list of chats is an inbox: what waits for the user is on top, what is done is put away, and what can wait comes
//! back by itself. The rules are here, the owner of the chats applies them, and the window only shows the result.
use super::Chat;
use serde::{Deserialize, Serialize};

/// A chat that nobody touched for this long is put away.
const STALE: u64 = 7 * 24 * 60 * 60 * 1000;

/// What a chat knows about its place. Times are in milliseconds; 0 is never.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(default)]
pub struct Inbox {
    pub pinned: bool,
    pub settled: bool,
    /// Out of sight until then.
    pub snoozed: u64,
    /// It came back into the inbox, without an answer.
    pub back: u64,
    /// The last answer was over.
    pub ended: u64,
    pub failed: bool,
    /// The user looked at it.
    pub seen: u64,
    /// It waits for an answer from the user. Only true while the harness runs.
    pub asks: bool,
}

/// What the user does with a chat in the list.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub enum Put {
    Pinned(bool),
    Settled(bool),
    /// Until then, or 0 for now.
    Snoozed(u64),
    Seen,
}

/// The parts of the list, from top to bottom.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Shelf {
    Pinned,
    Working,
    Inbox,
    Snoozed,
    Settled,
}
impl Shelf {
    pub const ALL: [Shelf; 5] = [Shelf::Pinned, Shelf::Working, Shelf::Inbox, Shelf::Snoozed, Shelf::Settled];
}

/// What there is to say about a chat, the most urgent first.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Sign {
    Asks,
    Working,
    Failed,
    Done,
    Back,
}

impl Chat {
    pub fn shelf(&self, now: u64) -> Shelf {
        let i = &self.inbox;
        if i.snoozed != 0 {
            Shelf::Snoozed
        } else if i.settled {
            Shelf::Settled
        } else if i.pinned {
            Shelf::Pinned
        } else if self.working && !i.asks {
            Shelf::Working
        } else if self.sign().is_none() && now.saturating_sub(self.moved().max(i.seen)) > STALE {
            Shelf::Settled
        } else {
            Shelf::Inbox
        }
    }
    pub fn sign(&self) -> Option<Sign> {
        let i = &self.inbox;
        if i.asks {
            Some(Sign::Asks)
        } else if self.working {
            Some(Sign::Working)
        } else if i.ended > i.seen {
            Some(if i.failed { Sign::Failed } else { Sign::Done })
        } else {
            (i.back > i.seen).then_some(Sign::Back)
        }
    }
    /// When it last came to the top.
    pub fn moved(&self) -> u64 {
        self.updated.max(self.inbox.back)
    }
    /// Whether looking at it changes something.
    pub fn is_new(&self) -> bool {
        self.inbox.ended.max(self.inbox.back) > self.inbox.seen
    }

    pub fn put(&mut self, what: Put, now: u64) {
        let (working, new) = (self.working, self.is_new());
        let i = &mut self.inbox;
        match what {
            Put::Pinned(on) => {
                i.pinned = on;
                if on {
                    (i.settled, i.snoozed) = (false, 0);
                } else if !new {
                    i.seen = now;
                }
            }
            // What still works isn't done.
            Put::Settled(true) if working => {}
            Put::Settled(true) => (i.settled, i.pinned, i.snoozed, i.seen) = (true, false, 0, now),
            // Taken out by hand, so there is nothing new to say about it.
            Put::Settled(false) => (i.settled, i.back, i.seen) = (false, now, now),
            Put::Snoozed(0) => (i.snoozed, i.back, i.seen) = (0, now, now),
            Put::Snoozed(until) if until > now => (i.snoozed, i.settled, i.seen) = (until, false, now),
            Put::Snoozed(_) => {}
            // Also when the clock was set back since: else it would stay new, and be looked at for ever.
            Put::Seen => i.seen = now.max(i.ended).max(i.back),
        }
    }
    /// It has a question: that brings it to the top, wherever it is.
    pub fn ask(&mut self, now: u64) {
        self.come_back(now);
        self.inbox.back = now;
    }
    /// It is needed again, before its time or at it.
    pub fn come_back(&mut self, now: u64) {
        let i = &mut self.inbox;
        if i.snoozed != 0 || i.settled {
            (i.snoozed, i.settled, i.back) = (0, false, now);
        }
    }
}
