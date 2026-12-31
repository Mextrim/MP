use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Section {
    pub title: String,
    pub items: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Entry {
    pub version: String,
    pub sections: Vec<Section>,
}

pub fn history() -> Vec<Entry> {
    serde_json::from_str(include_str!("../ui/changelog.json")).unwrap_or_default()
}

pub fn parse_notes(notes: &str) -> Vec<Section> {
    let mut sections: Vec<Section> = Vec::new();
    for raw in notes.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("Android-") || line.starts_with("```") { continue; }
        if line.starts_with('#') {
            let title = line.trim_start_matches('#').trim();
            if title.to_lowercase().starts_with("изменения в v") { continue; }
            sections.push(Section { title: title.into(), items: Vec::new() });
        } else {
            if sections.is_empty() { sections.push(Section { title: "Изменения".into(), items: Vec::new() }); }
            let item = line.trim_start_matches("- ").trim_start_matches("* ").trim_start_matches("+ ").replace("**", "");
            sections.last_mut().unwrap().items.push(item);
        }
    }
    sections.retain(|s| !s.items.is_empty());
    sections
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ignores_release_metadata() {
        let sections = parse_notes("# Изменения в v2.0.18\n## Исправления\n- Ошибка\nAndroid-Package: test");
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].items, ["Ошибка"]);
        assert!(!history().is_empty());
    }
}
