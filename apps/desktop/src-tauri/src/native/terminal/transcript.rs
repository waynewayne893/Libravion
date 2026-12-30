//! Bounded, display-only text. An interactive stream may split a scalar or
//! escape sequence on any byte. Never interpret output as terminal input.
use crate::Result;

const LIMIT: usize = 131_072;

#[derive(Default)]
pub(in crate::native) struct Transcript {
    consumed: usize,
    stdout: Decoder,
    stderr: Decoder,
    truncated: bool,
}

#[derive(Default)]
struct Decoder {
    suffix: Vec<u8>,
    escape: Escape,
}

#[derive(Default, Clone, Copy)]
enum Escape {
    #[default]
    Text,
    Start,
    Control,
    Payload,
    PayloadEnd,
}

impl Decoder {
    fn emit(&mut self, text: &str, out: &mut String) {
        use Escape::*;
        for ch in text.chars() {
            self.escape = match (self.escape, ch) {
                (Payload | PayloadEnd, '\x07' | '\u{9c}') | (PayloadEnd, '\\') => Text,
                (Payload | PayloadEnd, '\x1b') => PayloadEnd,
                (Payload | PayloadEnd, _) => Payload,
                (_, '\x1b') => Start,
                (Start, '[') | (_, '\u{9b}') => Control,
                (Start, ']' | 'P' | 'X' | '^' | '_')
                | (_, '\u{90}' | '\u{98}' | '\u{9d}'..='\u{9f}') => Payload,
                (Control, '@'..='~') | (Start, _) => Text,
                (Control, _) => Control,
                (Text, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}') => Text,
                (Text, _) => {
                    if !ch.is_control() || matches!(ch, '\n' | '\t') {
                        out.push(ch)
                    }
                    Text
                }
            }
        }
    }

    fn decode(&mut self, chunk: &[u8], out: &mut String) {
        let mut bytes = std::mem::take(&mut self.suffix);
        bytes.extend_from_slice(chunk);
        let mut remaining = bytes.as_slice();
        while !remaining.is_empty() {
            match std::str::from_utf8(remaining) {
                Ok(text) => {
                    self.emit(text, out);
                    break;
                }
                Err(error) => {
                    let (valid, rest) = remaining.split_at(error.valid_up_to());
                    self.emit(std::str::from_utf8(valid).expect("validated prefix"), out);
                    if let Some(n) = error.error_len() {
                        self.emit("\u{fffd}", out);
                        remaining = &rest[n..];
                    } else {
                        self.suffix.extend_from_slice(rest);
                        break;
                    }
                }
            }
        }
    }
}

impl Transcript {
    pub(in crate::native) fn append(
        &mut self,
        out: &mut String,
        chunk: &[u8],
        stderr: bool,
        capped: bool,
    ) -> Result<()> {
        if chunk.len() > LIMIT - self.consumed {
            return Err("输出超限".into());
        }
        self.consumed += chunk.len();
        if self.truncated {
            return Ok(());
        }
        let stream = if stderr {
            &mut self.stderr
        } else {
            &mut self.stdout
        };
        stream.decode(chunk, out);
        if capped {
            self.finish(out);
            out.push_str("\n[输出已截断]");
            self.truncated = true;
        }
        Ok(())
    }

    // The local owner drains each decoded block into a bounded history.
    // A new block retains the UTF-8 and escape decoders. Leave the remote
    // RPC lifetime cap unchanged and bound an unconsumed local buffer too.
    #[cfg(target_os = "macos")]
    pub(in crate::native) fn append_local(&mut self, out: &mut String, chunk: &[u8]) -> Result<()> {
        if out.is_empty() {
            self.consumed = 0;
        }
        self.append(out, chunk, false, false)
    }

    pub(in crate::native) fn finish(&mut self, out: &mut String) {
        for decoder in [&mut self.stdout, &mut self.stderr] {
            if !decoder.suffix.is_empty() {
                decoder.emit("\u{fffd}", out);
                decoder.suffix.clear();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_unicode_and_control_sequences_cannot_cross_output_streams() -> Result<()> {
        let mut text = String::new();
        let mut transcript = Transcript::default();
        let data = "题\x1b[31m🙂\x1b[0m\x1b]52;c;marker\x1b\\本\u{202e}\t行\r\n".as_bytes();
        for (i, byte) in data.iter().enumerate() {
            transcript.append(&mut text, &[*byte], false, false)?;
            if i == 0 {
                assert!(text.is_empty());
                transcript.append(&mut text, b"stderr ", true, false)?;
            }
        }
        assert_eq!(text, "stderr 题🙂本\t行\n");
        transcript.append(&mut text, &[0xff, 0xe4], true, false)?;
        transcript.finish(&mut text);
        assert!(text.ends_with("��"));
        Ok(())
    }

    #[test]
    fn truncation_is_sticky_and_limits_raw_bytes_even_for_invisible_output() -> Result<()> {
        let mut text = String::new();
        let mut transcript = Transcript::default();
        transcript.append(&mut text, b"ok", false, true)?;
        transcript.append(&mut text, b"no", true, true)?;
        assert_eq!(text, "ok\n[输出已截断]");
        transcript.append(&mut text, &vec![0; LIMIT - 4], false, false)?;
        assert!(transcript.append(&mut text, b"!", false, false).is_err());
        Ok(())
    }
}
