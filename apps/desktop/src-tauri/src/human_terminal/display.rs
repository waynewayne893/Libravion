//! Display-only, bounded text. The transport decodes split UTF-8 and ANSI
//! sequences. Here a line is screened once, before crossing the IPC boundary.
//! An incomplete secret or an evicted header must not expose its suffix.
use crate::project_context::safe_text;

const LIMIT: usize = 131_072;
const LINE: usize = 8192;
const OMITTED: &str = "[较早的终端输出已省略]\n";

#[derive(Default)]
pub(super) struct History {
    lines: String,
    fragment: String,
    discard: bool,
    masked_until: Option<&'static str>,
    hidden: bool,
}

impl History {
    pub fn feed(&mut self, text: &str) {
        for part in text.split_inclusive('\n') {
            if !self.discard {
                if self.fragment.len() + part.len() <= LINE {
                    self.fragment.push_str(part);
                } else {
                    self.fragment.clear();
                    self.discard = true;
                    self.append("[过长的终端行已省略]\n");
                }
            }
            if part.ends_with('\n') {
                self.finish_line();
            }
        }
    }

    pub fn finish_line(&mut self) {
        self.discard = false;
        if self.fragment.is_empty() {
            return;
        }
        let line = std::mem::take(&mut self.fragment);
        let lower = line.to_ascii_lowercase();
        if self.masked_until.is_none() {
            for (start, end) in [
                ("-----begin ", "-----end "),
                ("<analysis", "</analysis>"),
                ("<think", "</think>"),
                ("<internal", "</internal>"),
                ("<system-reminder", "</system-reminder>"),
                ("<tool_call", "</tool_call>"),
                ("<tool_result", "</tool_result>"),
            ] {
                if lower.contains(start) {
                    self.masked_until = Some(end);
                    break;
                }
            }
        }
        let masked = self.masked_until.is_some();
        if self.masked_until.is_some_and(|end| lower.contains(end)) {
            self.masked_until = None;
        }
        if !masked && (line.trim().is_empty() || safe_text(&line, LINE).is_ok()) {
            self.hidden = false;
            self.append(&line);
        } else if !self.hidden {
            self.hidden = true;
            self.append("[已隐藏敏感输出]\n");
        }
    }

    fn append(&mut self, line: &str) {
        if self.lines.len() + line.len() > LIMIT - 32 {
            let mut cut = LIMIT / 4;
            while !self.lines.is_char_boundary(cut) {
                cut += 1;
            }
            let keep = self.lines[cut..]
                .find('\n')
                .map_or(self.lines.len(), |n| cut + n + 1);
            self.lines.drain(..keep);
            self.lines.insert_str(0, OMITTED);
        }
        self.lines.push_str(line);
    }

    pub fn text(&self) -> String {
        let mut text = self.lines.clone();
        if self.masked_until.is_none() && matches!(self.fragment.as_str(), "Libravion$ " | "> ") {
            text.push_str(&self.fragment);
        }
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multiline_material_is_filtered_across_reads_and_history_rollover() {
        let mut log = History::default();
        log.feed("visible\n-----BE");
        log.feed("GIN PRIVATE KEY-----\n");
        log.feed(&"confidential bytes\n".repeat(10_000));
        log.feed("-----END PRIVATE KEY-----\n<analysis>\nprivate\n");
        log.feed("</analysis>\nnext\nLibravion$ ");
        let shown = log.text();
        assert!(!shown.contains("private") && !shown.contains("confidential"));
        assert!(shown.contains("visible") && shown.ends_with("next\nLibravion$ "));
        log.feed("\n");
        log.feed(&"界".repeat(2800));
        log.feed("excluded-end\n");
        assert!(!log.text().contains("excluded-end"));
        log.feed(&"可见内容\n".repeat(14_000));
        let shown = log.text();
        assert!(shown.len() <= LIMIT && shown.starts_with(OMITTED));
        assert!(shown.ends_with("可见内容\n"));
    }
}
