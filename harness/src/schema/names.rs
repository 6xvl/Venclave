//! Fixed lists of options. One table gives the enum, its form in files and on command lines, and its label in menus.

pub trait Named: Copy + PartialEq + 'static {
    const ALL: &'static [Self];
    /// In files and on command lines.
    fn value(self) -> &'static str;
    /// For people.
    fn label(self) -> &'static str;
    fn of(value: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|x| x.value() == value)
    }
}

macro_rules! names {
    ($(#[$meta:meta])* $name:ident { $($(#[$inner:meta])* $item:ident = $value:literal, $label:literal;)* }) => {
        $(#[$meta])*
        #[derive(serde::Serialize, serde::Deserialize, Clone, Copy, PartialEq, Eq, Hash, Debug)]
        pub enum $name { $($(#[$inner])* #[serde(rename = $value)] $item),* }

        impl $crate::schema::Named for $name {
            const ALL: &'static [Self] = &[$($name::$item),*];
            fn value(self) -> &'static str { match self { $($name::$item => $value),* } }
            fn label(self) -> &'static str { match self { $($name::$item => $label),* } }
        }
    };
}
