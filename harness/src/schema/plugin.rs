use super::Named;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value, json};

names! {
    /// By the ending of its index file.
    Language {
        JavaScript = "js", "JavaScript";
        TypeScript = "ts", "TypeScript";
        Lua = "lua", "Lua";
        Python = "py", "Python";
        Blood = "blood", "Blood";
        Wasm = "wasm", "WebAssembly";
        Program = "exe", "Program";
    }
}

names! {
    /// What a plugin can be asked about, and what of it reaches the user or the agent.
    Use {
        Message = "message", "Sees messages";
        Before = "before", "Watches steps";
        After = "after", "Sees results";
        Tool = "tool", "Offers tools";
        Theme = "theme", "Changes colours";
        Notify = "notify", "Shows notices";
    }
}

names! {
    Shade {
        Bg = "bg", "Background";
        Side = "side", "Sidebar";
        Card = "card", "Cards";
        Text = "text", "Text";
        Dim = "dim", "Quiet text";
        Line = "line", "Lines";
        Accent = "accent", "Accent";
    }
}

pub type Theme = IndexMap<Shade, Color>;

/// #d97757
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(try_from = "String", into = "String")]
pub struct Color(pub u32);

impl TryFrom<String> for Color {
    type Error = String;
    fn try_from(s: String) -> Result<Self, String> {
        let hex = s.strip_prefix('#').filter(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()));
        hex.and_then(|h| u32::from_str_radix(h, 16).ok()).map(Color).ok_or("must be a colour like #d97757".into())
    }
}
impl From<Color> for String {
    fn from(c: Color) -> String {
        format!("#{:06x}", c.0)
    }
}
impl Default for Color {
    fn default() -> Self {
        Color(0xd97757)
    }
}

/// plugin.json. It is optional, and so is everything in it.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct About {
    pub description: String,
    pub default_enabled: bool,
    pub uses: Option<Vec<Use>>,
    pub settings: IndexMap<String, Setting>,
}

impl About {
    pub fn parse(text: &str) -> Result<About, String> {
        let about: About = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?;
        for (key, s) in &about.settings {
            let wrong = if !is_name(key) {
                Err("needs a name of letters, digits and _".into())
            } else if matches!(s, Setting::Choice { options, .. } if options.is_empty()) {
                Err("needs options".into())
            } else {
                s.check(&s.default())
            };
            wrong.map_err(|e| format!("setting \"{key}\" {e}"))?;
        }
        Ok(about)
    }
    /// Without a list, a plugin may do all of it.
    pub fn uses(&self, what: Use) -> bool {
        self.uses.as_ref().is_none_or(|u| u.contains(&what))
    }
}

/// A setting of a plugin. The window draws the right control for it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Setting {
    Switch {
        label: Option<String>,
        #[serde(default)]
        default: bool,
    },
    Text {
        label: Option<String>,
        #[serde(default)]
        default: String,
    },
    Color {
        label: Option<String>,
        #[serde(default)]
        default: Color,
    },
    Number {
        label: Option<String>,
        default: Option<Number>,
        min: Option<Number>,
        max: Option<Number>,
        step: Option<Number>,
    },
    Choice {
        label: Option<String>,
        default: Option<String>,
        options: Vec<String>,
    },
}

impl Setting {
    pub fn label<'a>(&'a self, key: &'a str) -> &'a str {
        let (Setting::Switch { label, .. }
        | Setting::Text { label, .. }
        | Setting::Color { label, .. }
        | Setting::Number { label, .. }
        | Setting::Choice { label, .. }) = self;
        label.as_deref().unwrap_or(key)
    }
    pub fn default(&self) -> Value {
        match self {
            Setting::Switch { default, .. } => json!(default),
            Setting::Text { default, .. } => json!(default),
            Setting::Color { default, .. } => json!(default),
            Setting::Number { default, min, .. } => json!(default.as_ref().or(min.as_ref()).unwrap_or(&0.into())),
            Setting::Choice { default, options, .. } => json!(default.as_ref().or(options.first())),
        }
    }
    pub fn check(&self, v: &Value) -> Result<(), String> {
        let must = |ok: bool, what: &str| if ok { Ok(()) } else { Err(format!("must be {what}")) };
        match self {
            Setting::Switch { .. } => must(v.is_boolean(), "true or false"),
            Setting::Text { .. } => must(v.is_string(), "text"),
            Setting::Color { .. } => must(serde_json::from_value::<Color>(v.clone()).is_ok(), "a colour like #d97757"),
            Setting::Choice { options, .. } => {
                must(options.iter().any(|o| v == o.as_str()), &format!("one of {}", options.join(", ")))
            }
            Setting::Number { min, max, .. } => {
                let (n, end) = (v.as_f64(), |e: &Option<Number>| e.as_ref().and_then(Number::as_f64));
                let fits = |n: f64| end(min).is_none_or(|m| n >= m) && end(max).is_none_or(|m| n <= m);
                let range =
                    |word: &str, e: &Option<Number>| e.as_ref().map_or(String::new(), |m| format!(", {word} {m}"));
                must(n.is_some_and(fits), &format!("a number{}{}", range("at least", min), range("at most", max)))
            }
        }
    }
    /// What was typed, as a value that fits.
    pub fn read(&self, typed: &str) -> Result<Value, String> {
        let v = match self {
            Setting::Number { .. } => typed.trim().parse::<Number>().map_or(Value::Null, Value::Number),
            _ => json!(typed),
        };
        self.check(&v).map(|()| v)
    }
}

/// A tool a plugin gives the agent, in the form engines pass on.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

impl Tool {
    /// `takes`: { sides: "number", note: "text?" }; "?" means it can be left out.
    pub fn new(name: String, description: String, takes: IndexMap<String, String>) -> Result<Tool, String> {
        if !is_name(&name) {
            return Err(format!("\"{name}\" must be letters, digits and _"));
        }
        let (mut properties, mut required) = (Map::new(), vec![]);
        for (key, kind) in takes {
            let json = match kind.trim_end_matches('?') {
                "text" => "string",
                "number" => "number",
                "switch" => "boolean",
                _ => return Err(format!("{key} must be text, number or switch")),
            };
            properties.insert(key.clone(), json!({"type": json}));
            if !kind.ends_with('?') {
                required.push(key);
            }
        }
        let input_schema = json!({"type": "object", "properties": properties, "required": required});
        Ok(Tool { name, description, input_schema })
    }
}

fn is_name(s: &str) -> bool {
    (1..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// What is shown of a plugin.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PluginView {
    pub name: String,
    pub language: Language,
    pub description: String,
    pub on: bool,
    pub starting: bool,
    pub error: Option<String>,
    pub tools: Vec<String>,
    /// Each with its value now.
    pub settings: IndexMap<String, (Setting, Value)>,
}

impl PluginView {
    pub fn about(&self) -> String {
        [self.language.label(), self.description.as_str()]
            .iter()
            .filter(|s| !s.is_empty())
            .copied()
            .collect::<Vec<_>>()
            .join(": ")
    }
}
