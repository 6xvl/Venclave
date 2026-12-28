//! The button that says what a chat runs on, and its menu: the models of the same provider first, only the newest ones,
//! then how hard it thinks. The other providers and older models are one step further in.
use super::look::{Look, TEXT};
use gpui::{prelude::*, *};
use gpui_component::{
    Disableable, Side,
    button::{Button, ButtonVariants},
    menu::{DropdownMenu, PopupMenu, PopupMenuItem},
};
use harness::schema::{Choice, Effort, EngineView, Named};
use std::rc::Rc;

/// A provider and what of it can be chosen.
struct Group {
    name: SharedString,
    newest: Vec<(SharedString, Choice)>,
    older: Vec<(SharedString, Choice)>,
}

/// The one in use is the first. An older model that is in use counts as one of the newest: it has to be seen.
fn groups(engines: &[EngineView], on: &Choice) -> Vec<Group> {
    let group = |e: &EngineView| {
        let all = e.models.iter().map(|m| {
            let choice = Choice { engine: e.id.clone(), model: m.id.clone(), ..on.clone() };
            (m.older && choice != *on, (m.name.clone().into(), choice))
        });
        let (older, newest): (Vec<_>, Vec<_>) = all.partition(|m| m.0);
        let bare = |all: Vec<(bool, _)>| all.into_iter().map(|m| m.1).collect();
        Group { name: e.name.clone().into(), newest: bare(newest), older: bare(older) }
    };
    let mut all: Vec<_> = engines.iter().filter(|e| !e.models.is_empty()).collect();
    all.sort_by_key(|e| e.id != on.engine);
    all.into_iter().map(group).collect()
}

type Choose = Rc<dyn Fn(&Choice, &mut App)>;

pub fn button(
    engines: &[EngineView],
    on: &Choice,
    working: bool,
    look: &Look,
    choose: Choose,
) -> impl IntoElement + use<> {
    let engine = engines.iter().find(|e| e.id == on.engine);
    let model = engine.and_then(|e| e.models.iter().find(|m| m.id == on.model)).map(|m| m.name.clone());
    let running = engine.is_some_and(|e| !e.models.is_empty());
    let gone = || if running { on.model.clone() } else { format!("{} (not running)", on.model) };
    let model = model.unwrap_or_else(gone);
    let thinks = engine.is_some_and(|e| e.effort);
    let effort = thinks.then(|| div().text_color(look.dim).child(on.effort.label()));
    let label = div().flex().gap_2().text_size(TEXT).text_color(look.text).child(model).children(effort);
    let button = Button::new("model").ghost().disabled(working).child(label);
    let (engines, on) = (engines.to_vec(), on.clone());
    button.dropdown_menu_with_anchor(Anchor::BottomRight, move |mut menu, window, cx| {
        let (now, choose) = (on.clone(), choose.clone());
        let items = move |menu: PopupMenu, all: &[(SharedString, Choice)]| {
            all.iter().cloned().fold(menu.check_side(Side::Right).min_w(px(190.)), |menu, (title, on)| {
                let choose = choose.clone();
                menu.item(PopupMenuItem::new(title).checked(on == now).on_click(move |_, _, cx| choose(&on, cx)))
            })
        };
        let more = items.clone();
        let whole = move |menu, g: &Group, window: &mut Window, cx: &mut Context<PopupMenu>| {
            let (menu, all, items) = (more(menu, &g.newest), g.older.clone(), more.clone());
            if all.is_empty() {
                return menu;
            }
            menu.submenu("Older models", window, cx, move |menu, _, _| items(menu, &all))
        };
        for (i, g) in groups(&engines, &on).into_iter().enumerate() {
            // The provider in use may be gone, then there is only the way to the others.
            if i == 0 && g.newest.first().is_some_and(|m| m.1.engine == on.engine) {
                menu = whole(menu.label(g.name.clone()), &g, window, cx);
                if thinks {
                    let all: Vec<_> =
                        Effort::ALL.iter().map(|e| (e.label().into(), Choice { effort: *e, ..on.clone() })).collect();
                    let items = items.clone();
                    let title = format!("Effort: {}", on.effort.label());
                    menu = menu.separator().submenu(title, window, cx, move |menu, _, _| items(menu, &all));
                }
                menu = menu.separator();
                continue;
            }
            let whole = whole.clone();
            menu = menu.submenu(g.name.clone(), window, cx, move |menu, window, cx| whole(menu, &g, window, cx));
        }
        menu
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use core::prelude::v1::test;
    use harness::schema::Model;

    #[test]
    fn the_one_in_use_comes_first() {
        let engine = |id: &str, models: &[(&str, bool)]| {
            let model = |m: &(&str, bool)| Model { id: m.0.into(), name: m.0.into(), older: m.1 };
            EngineView { id: id.into(), name: id.into(), models: models.iter().map(model).collect(), effort: true }
        };
        let all = [
            engine("a", &[("a1", false)]),
            engine("off", &[]),
            engine("b", &[("b2", false), ("b1", true), ("b0", true)]),
        ];
        let on =
            |engine: &str, model: &str| Choice { engine: engine.into(), model: model.into(), ..Default::default() };
        let shown = |on: &Choice| {
            let names =
                |l: Vec<(SharedString, Choice)>| l.into_iter().map(|m| m.0.to_string()).collect::<Vec<_>>().join(" ");
            groups(&all, on)
                .into_iter()
                .map(|g| format!("{}: {} | {}", g.name, names(g.newest), names(g.older)))
                .collect::<Vec<_>>()
        };
        assert_eq!(shown(&on("a", "a1")), ["a: a1 | ", "b: b2 | b1 b0"]);
        assert_eq!(shown(&on("b", "b1")), ["b: b2 b1 | b0", "a: a1 | "]);
    }
}
