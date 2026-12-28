//! Chats that are put away come back when they should, and stay away when they should.
mod pretend;
mod rig;

use harness::{base::store, engines::Engine, schema::*};
use pretend::{Pretend, choice};
use rig::{Seen, clean, folder, until};
use std::{path::Path, sync::Arc, thread, time::Duration};

fn open(home: &Path) -> Seen {
    let engines: Vec<Arc<dyn Engine>> = vec![Arc::new(Pretend)];
    Seen::open(home, Some(engines), None)
}
fn chat(s: &Seen, id: &str) -> Chat {
    s.items(id); // all that was asked for until now is done
    s.news.lock().chats.iter().find(|c| c.id == id).cloned().unwrap()
}
fn shelf(s: &Seen, id: &str) -> Shelf {
    chat(s, id).shelf(store::now())
}
fn put(s: &Seen, id: &str, what: Put) {
    s.core.tell(Command::Put(id.into(), what));
}
fn soon(ms: u64) -> Put {
    Put::Snoozed(store::now() + ms)
}

#[test]
fn an_inbox() {
    let home = folder();
    let s = open(&home);
    let id = s.create(None, choice(), "hello".into());
    s.quiet(&id);
    let c = chat(&s, &id);
    assert_eq!((c.shelf(store::now()), c.sign()), (Shelf::Inbox, Some(Sign::Done)), "an answer is something new");
    put(&s, &id, Put::Seen);
    assert_eq!(chat(&s, &id).sign(), None);

    // Put away, and back with the next message.
    put(&s, &id, Put::Settled(true));
    assert_eq!(shelf(&s, &id), Shelf::Settled);
    s.send(&id, "long");
    until("work", || (shelf(&s, &id) == Shelf::Working).then_some(()));
    put(&s, &id, Put::Settled(true));
    assert_eq!(shelf(&s, &id), Shelf::Working, "what still works isn't done");

    // Snoozed at work: the answer waits with it, and both are there at the time.
    let until_then = store::now() + 1500;
    put(&s, &id, Put::Snoozed(until_then));
    s.core.tell(Command::Stop(id.clone()));
    s.quiet(&id);
    assert_eq!(shelf(&s, &id), Shelf::Snoozed);
    until("the time", || (shelf(&s, &id) == Shelf::Inbox).then_some(()));
    assert!(store::now() >= until_then);
    assert_eq!(chat(&s, &id).sign(), Some(Sign::Done));
    put(&s, &id, soon(200));
    until("the time", || (shelf(&s, &id) == Shelf::Inbox).then_some(()));
    assert_eq!(chat(&s, &id).sign(), Some(Sign::Back), "nothing happened, but it is back");

    // A question or a failure doesn't wait.
    for (text, sign) in [("ask me", Sign::Asks), ("crash", Sign::Failed)] {
        s.send(&id, text);
        put(&s, &id, soon(60_000_000));
        until(text, || (chat(&s, &id).sign() == Some(sign)).then_some(()));
        assert_eq!(shelf(&s, &id), Shelf::Inbox, "{text}");
        s.core.tell(Command::Stop(id.clone()));
        s.quiet(&id);
    }

    // Pinned ones stay on top whatever they do; a time that is over is none.
    put(&s, &id, Put::Pinned(true));
    put(&s, &id, Put::Snoozed(5));
    s.send(&id, "more");
    assert_eq!(shelf(&s, &id), Shelf::Pinned);
    s.quiet(&id);

    // It ends while a chat is snoozed: the time counts on.
    let other = s.create(None, choice(), "other".into());
    s.quiet(&other);
    put(&s, &other, soon(700));
    assert_eq!(shelf(&s, &other), Shelf::Snoozed);
    s.core.close();
    drop(s);
    thread::sleep(Duration::from_millis(800));
    let s = open(&home);
    until("the time that is over", || (shelf(&s, &other) == Shelf::Inbox).then_some(()));
    assert_eq!(shelf(&s, &id), Shelf::Pinned);
    s.core.close();
    clean(&home);
}

#[test]
fn a_question_brings_it_to_the_top() {
    let home = folder();
    let s = open(&home);
    let id = s.create(None, choice(), "hello".into());
    s.quiet(&id);
    s.send(&id, "ask me");
    s.asked(&id);
    let c = chat(&s, &id);
    assert!(c.inbox.back >= c.updated && c.moved() == c.inbox.back);
    s.core.tell(Command::Stop(id.clone()));
    s.quiet(&id);
    s.core.close();
    clean(&home);
}

#[test]
fn looking_at_it() {
    let day = 24 * 60 * 60 * 1000;
    let old = r#"{"id":"a","title":"A","cwd":"C:\\","engine":"claude","model":"opus","session":null,"updated":1000}"#;
    let mut c: Chat = serde_json::from_str(old).unwrap();
    // The clock was set back after the answer: it is seen once and for all.
    c.inbox.ended = 10_000;
    c.put(Put::Seen, 9_000);
    assert!(!c.is_new());
    // An old answer that is read now, or an old chat that was just unpinned, isn't put away at once.
    c.inbox.seen = 0;
    c.put(Put::Seen, 8 * day);
    assert_eq!((c.shelf(8 * day + 1), c.shelf(16 * day)), (Shelf::Inbox, Shelf::Settled));
    c.put(Put::Pinned(true), 20 * day);
    c.put(Put::Pinned(false), 30 * day);
    assert_eq!(c.shelf(30 * day + 1), Shelf::Inbox);
}

#[test]
fn an_old_list_still_opens() {
    let old = r#"{"id":"a","title":"A","cwd":"C:\\","engine":"claude","model":"opus","session":null,"updated":1000}"#;
    let c: Chat = serde_json::from_str(old).unwrap();
    let day = 24 * 60 * 60 * 1000;
    assert_eq!((c.shelf(2000), c.shelf(8 * day), c.sign()), (Shelf::Inbox, Shelf::Settled, None));
    // Taken out by hand it is there again, and something new in it is never put away by itself.
    let mut again = c.clone();
    again.put(Put::Settled(false), 8 * day);
    assert_eq!(again.shelf(9 * day), Shelf::Inbox);
    let mut news = c;
    news.inbox.ended = 1000;
    assert_eq!(news.shelf(80 * day), Shelf::Inbox);
}
