use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Clone, Debug, Deserialize)]
pub struct Palette {
    pub id: String,
    pub name: String,
    pub description: String,
    pub bg: String,
    pub sidebar: String,
    pub surface: String,
    pub raised: String,
    pub input: String,
    pub player: String,
    pub text: String,
    pub muted: String,
    pub accent: String,
    pub accent2: String,
    pub light: bool,
}

pub fn palettes() -> &'static [Palette] {
    static PALETTES: OnceLock<Vec<Palette>> = OnceLock::new();
    PALETTES.get_or_init(|| serde_json::from_str(include_str!("../ui/theme-palettes.json")).expect("valid theme palettes"))
}

pub fn find(id: &str) -> &'static Palette {
    palettes().iter().find(|p| p.id == id).unwrap_or(&palettes()[0])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn palette_ids_and_colors_are_valid() {
        let mut ids = std::collections::HashSet::new();
        for p in palettes() {
            assert!(ids.insert(&p.id));
            for c in [&p.bg, &p.sidebar, &p.surface, &p.raised, &p.input, &p.player, &p.text, &p.muted, &p.accent, &p.accent2] {
                assert!(c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit()));
            }
        }
        assert_eq!(find("unknown").id, "midnight");
    }
}
