//! The list of plugins. The control for each setting follows from its schema.
use super::{
    look::Look,
    parts::{card, column, row},
};
use gpui::{prelude::*, *};
use gpui_component::{
    Sizable,
    button::{Button, ButtonVariants},
    input::{Input, InputEvent, InputState},
    switch::Switch,
};
use harness::{
    chats::Core,
    schema::{Command, PluginView, Setting},
};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};

const HELP: &str =
    "Your own plugins go in %APPDATA%\\Venclave\\harness\\plugins, a folder each. They start again when you save them.";

pub struct PluginsPage {
    core: Arc<Core>,
    all: Vec<PluginView>,
    /// The boxes to type in, by plugin and setting.
    boxes: HashMap<(String, String), Entity<InputState>>,
    problem: Option<SharedString>,
}

impl PluginsPage {
    pub fn new(core: Arc<Core>) -> Self {
        PluginsPage { core, all: vec![], boxes: HashMap::new(), problem: None }
    }
    pub fn show(&mut self, all: Vec<PluginView>, cx: &mut Context<Self>) {
        self.boxes.retain(|(p, k), _| all.iter().any(|v| v.name == *p && v.settings.contains_key(k)));
        (self.all, self.problem) = (all, None);
        cx.notify();
    }
    fn set(&self, plugin: &str, key: &str, value: Value) {
        self.core.tell(Command::Set { plugin: plugin.into(), key: key.into(), value });
    }

    fn typed(&mut self, plugin: &str, key: &str, text: &str, cx: &mut Context<Self>) {
        let found = self.all.iter().find(|p| p.name == plugin).and_then(|p| p.settings.get(key));
        let Some((setting, now)) = found else { return };
        match setting.read(text) {
            Ok(v) if v == *now => self.problem = None,
            Ok(v) => self.set(plugin, key, v),
            Err(e) => self.problem = Some(format!("{plugin}: {} {e}", setting.label(key)).into()),
        }
        cx.notify();
    }
    fn text_box(
        &mut self,
        plugin: &str,
        key: &str,
        now: &Value,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let at = (plugin.to_string(), key.to_string());
        let state = self.boxes.entry(at.clone()).or_insert_with(|| {
            let first = now.as_str().map_or_else(|| now.to_string(), String::from);
            let state = cx.new(|cx| InputState::new(window, cx).default_value(first));
            cx.subscribe_in(&state, window, move |me, state, e: &InputEvent, _, cx| {
                if matches!(e, InputEvent::Blur | InputEvent::PressEnter { .. }) {
                    let text = state.read(cx).value().to_string();
                    me.typed(&at.0, &at.1, &text, cx);
                }
            })
            .detach();
            state
        });
        div().w(px(240.)).child(Input::new(state).large()).into_any_element()
    }

    fn control(
        &mut self,
        p: &str,
        key: &str,
        s: &Setting,
        now: &Value,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = SharedString::from(format!("{p}.{key}"));
        let at = (p.to_string(), key.to_string());
        match s {
            Setting::Switch { .. } => {
                let set = cx.listener(move |me, on: &bool, _, _| me.set(&at.0, &at.1, json!(on)));
                Switch::new(id).checked(now == true).on_click(set).into_any_element()
            }
            Setting::Choice { options, .. } => {
                let one = |o: &String| {
                    let (at, value) = (at.clone(), json!(o));
                    let b = Button::new(SharedString::from(format!("{id}.{o}"))).small().label(o.clone());
                    let b = if *now == value { b.primary() } else { b };
                    b.on_click(cx.listener(move |me, _, _, _| me.set(&at.0, &at.1, value.clone())))
                };
                row().gap_1().flex_wrap().justify_end().children(options.iter().map(one)).into_any_element()
            }
            Setting::Text { .. } | Setting::Color { .. } | Setting::Number { .. } => {
                self.text_box(p, key, now, window, cx)
            }
        }
    }

    fn draw(&mut self, p: &PluginView, look: &Look, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let dim = |text: String| div().text_color(look.dim).child(text);
        let name = p.name.clone();
        let turn = cx.listener(move |me: &mut Self, on: &bool, _, _| {
            me.core.tell(Command::Turn { plugin: name.clone(), on: *on })
        });
        let switch = Switch::new(SharedString::from(format!("on.{}", p.name))).checked(p.on).on_click(turn);
        let title = div().font_weight(FontWeight::BOLD).child(p.name.clone());
        let mut c =
            card(look).mb_3().child(row().justify_between().child(title).child(switch)).child(dim(p.about()).mt_1());
        if p.starting {
            c = c.child(dim("Starting".into()));
        }
        if !p.tools.is_empty() {
            c = c.child(dim(format!("Tools: {}", p.tools.join(", "))));
        }
        c = c.children(p.error.clone().map(|e| div().text_color(look.bad).mt_1().child(e)));
        for (key, (s, now)) in &p.settings {
            let control = self.control(&p.name, key, s, now, window, cx);
            c = c.child(row().justify_between().gap_3().py_1().child(s.label(key).to_string()).child(control));
        }
        c
    }
}

impl Render for PluginsPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let look = Look::of(cx);
        let all = std::mem::take(&mut self.all);
        let cards: Vec<Div> = all.iter().map(|p| self.draw(p, &look, window, cx)).collect();
        self.all = all;
        let problem = self.problem.clone().map(|p| div().text_color(look.bad).mb_3().child(p));
        let help = div().text_color(look.dim).child(HELP);
        div()
            .id("plugins")
            .size_full()
            .overflow_y_scroll()
            .py_5()
            .child(column(div().children(problem).children(cards).child(help)))
    }
}
