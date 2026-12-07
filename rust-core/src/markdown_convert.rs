use serde::Serialize;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use zip::ZipArchive;

use crate::office_preview::{
    decode_xml_entities, extract_attr, extract_tag_text_segments, preview_office_bytes,
    read_zip_entry_text,
};

const MAX_INPUT_BYTES: usize = 15 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 30;
const MAX_ZIP_TOTAL_UNCOMPRESSED: u64 = 15 * 1024 * 1024;
const MAX_XML_DISPLAY_CHARS: usize = 120_000;

const BLOCKED_EXTENSIONS: &[&str] = &[
    "xlsm", "docm", "pptm", "exe", "dll", "bat", "cmd", "ps1", "sh", "msi", "vbs", "js", "scr",
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownConvertResult {
    pub markdown: String,
    pub format: String,
    pub engine: String,
    pub engine_label: String,
    pub warnings: Vec<String>,
    pub truncated: bool,
}

fn extension_of(file_name: &str) -> String {
    file_name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

fn is_zip_magic(bytes: &[u8]) -> bool {
    bytes.len() >= 4
        && (bytes.starts_with(&[0x50, 0x4B, 0x03, 0x04])
            || bytes.starts_with(&[0x50, 0x4B, 0x05, 0x06]))
}

fn validate_text_utf8<'a>(bytes: &'a [u8], label: &str) -> Result<&'a str, String> {
    if bytes.contains(&0) {
        return Err(format!("Tệp {label} chứa byte NUL nhị phân không hợp lệ."));
    }
    let clean = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    std::str::from_utf8(clean).map_err(|_| format!("Tệp {label} không phải bảng mã UTF-8 hợp lệ."))
}

fn format_markdown_table(rows: &[Vec<String>]) -> String {
    if rows.is_empty() {
        return String::new();
    }
    let col_count = rows.iter().map(|r| r.len()).max().unwrap_or(0);
    if col_count == 0 {
        return String::new();
    }

    let escape_cell = |s: &str| -> String {
        s.replace('\r', " ")
            .replace('\n', " ")
            .replace('|', "\\|")
            .trim()
            .to_string()
    };

    let format_row = |row: &[String]| -> String {
        let mut cells = Vec::with_capacity(col_count);
        for c in 0..col_count {
            let val = row.get(c).map(|v| escape_cell(v)).unwrap_or_default();
            cells.push(val);
        }
        format!("| {} |", cells.join(" | "))
    };

    let mut lines = Vec::with_capacity(rows.len() + 1);
    lines.push(format_row(&rows[0]));
    let sep = (0..col_count).map(|_| "---").collect::<Vec<_>>().join(" | ");
    lines.push(format!("| {sep} |"));
    for row in &rows[1..] {
        lines.push(format_row(row));
    }
    lines.join("\n")
}

fn convert_csv(bytes: &[u8]) -> Result<String, String> {
    let text = validate_text_utf8(bytes, "CSV")?;
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut current_cell = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    current_cell.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            } else {
                current_cell.push(ch);
            }
        } else {
            match ch {
                '"' => in_quotes = true,
                ',' => {
                    current_row.push(current_cell.trim().to_string());
                    current_cell.clear();
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    current_row.push(current_cell.trim().to_string());
                    current_cell.clear();
                    if !current_row.iter().all(|c| c.is_empty()) {
                        rows.push(current_row);
                    }
                    current_row = Vec::new();
                }
                '\n' => {
                    current_row.push(current_cell.trim().to_string());
                    current_cell.clear();
                    if !current_row.iter().all(|c| c.is_empty()) {
                        rows.push(current_row);
                    }
                    current_row = Vec::new();
                }
                _ => current_cell.push(ch),
            }
        }
    }
    if !current_cell.is_empty() || !current_row.is_empty() {
        current_row.push(current_cell.trim().to_string());
        if !current_row.iter().all(|c| c.is_empty()) {
            rows.push(current_row);
        }
    }

    if rows.is_empty() {
        return Ok("_Tệp CSV trống._".to_string());
    }
    Ok(format_markdown_table(&rows))
}

fn convert_json(bytes: &[u8]) -> Result<String, String> {
    let text = validate_text_utf8(bytes, "JSON")?;
    let parsed: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("JSON không hợp lệ: {e}"))?;
    let pretty = serde_json::to_string_pretty(&parsed).unwrap_or_else(|_| text.to_string());
    Ok(format!("```json\n{pretty}\n```"))
}

fn convert_plain_text(bytes: &[u8], kind: &str) -> Result<String, String> {
    let text = validate_text_utf8(bytes, kind)?;
    Ok(text.replace("\r\n", "\n").replace('\r', "\n"))
}

fn convert_xml(bytes: &[u8]) -> Result<(String, bool), String> {
    let text = validate_text_utf8(bytes, "XML")?;
    let normalized = text.replace("\r\n", "\n");
    let mut truncated = false;
    let display: String = if normalized.chars().count() > MAX_XML_DISPLAY_CHARS {
        truncated = true;
        normalized.chars().take(MAX_XML_DISPLAY_CHARS).collect()
    } else {
        normalized
    };
    Ok((format!("```xml\n{display}\n```"), truncated))
}

fn strip_ignored_html_blocks(html: &str, tag: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let open_pat = format!("<{tag}");
    let close_pat = format!("</{tag}>");
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0usize;
    while let Some(rel_start) = lower[cursor..].find(&open_pat) {
        let start = cursor + rel_start;
        out.push_str(&html[cursor..start]);
        if let Some(rel_end) = lower[start..].find(&close_pat) {
            cursor = start + rel_end + close_pat.len();
        } else {
            break;
        }
    }
    if cursor < html.len() {
        out.push_str(&html[cursor..]);
    }
    out
}

fn convert_html(bytes: &[u8]) -> Result<String, String> {
    let raw = validate_text_utf8(bytes, "HTML")?;
    let cleaned = strip_ignored_html_blocks(
        &strip_ignored_html_blocks(&strip_ignored_html_blocks(raw, "script"), "style"),
        "noscript",
    );

    let mut out = String::new();
    let mut i = 0usize;
    let mut link_href: Option<String> = None;
    let mut link_text = String::new();
    let mut in_pre = false;
    let mut list_stack: Vec<(&'static str, usize)> = Vec::new();
    let mut table_rows: Vec<Vec<String>> = Vec::new();
    let mut cur_row: Vec<String> = Vec::new();
    let mut cur_cell = String::new();
    let mut in_cell = false;

    let append_out = |target: &mut String, s: &str, in_c: bool, cell: &mut String, lnk: bool, lt: &mut String| {
        if lnk {
            lt.push_str(s);
        } else if in_c {
            cell.push_str(s);
        } else {
            target.push_str(s);
        }
    };

    while i < cleaned.len() {
        if let Some(rel_lt) = cleaned[i..].find('<') {
            let text_part = decode_xml_entities(&cleaned[i..i + rel_lt]);
            if !text_part.is_empty() {
                let normalized = if in_pre {
                    text_part
                } else {
                    text_part.split_whitespace().collect::<Vec<_>>().join(" ")
                };
                if !normalized.is_empty() {
                    let needs_pad = !in_pre
                        && !out.ends_with(['\n', ' ', '#'])
                        && link_href.is_none()
                        && !in_cell;
                    if needs_pad {
                        out.push(' ');
                    }
                    append_out(
                        &mut out,
                        &normalized,
                        in_cell,
                        &mut cur_cell,
                        link_href.is_some(),
                        &mut link_text,
                    );
                }
            }
            let tag_start = i + rel_lt;
            let Some(rel_gt) = cleaned[tag_start..].find('>') else {
                break;
            };
            let tag_raw = &cleaned[tag_start + 1..tag_start + rel_gt];
            let trimmed = tag_raw.trim();
            let is_closing = trimmed.starts_with('/');
            let tag_body = trimmed.trim_start_matches('/').trim_end_matches('/');
            let tag_name = tag_body
                .split(|c: char| c.is_whitespace() || c == '/')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();

            match tag_name.as_str() {
                "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                    let level = tag_name[1..].parse::<usize>().unwrap_or(2).min(6);
                    if !is_closing {
                        out.push_str("\n\n");
                        out.push_str(&"#".repeat(level));
                        out.push(' ');
                    } else {
                        out.push_str("\n\n");
                    }
                }
                "p" | "div" | "section" | "article" => {
                    if !in_cell {
                        out.push_str("\n\n");
                    }
                }
                "br" | "hr" => {
                    if tag_name == "hr" {
                        out.push_str("\n\n---\n\n");
                    } else if in_cell {
                        cur_cell.push(' ');
                    } else {
                        out.push('\n');
                    }
                }
                "ul" => {
                    if !is_closing {
                        list_stack.push(("ul", 0));
                        out.push('\n');
                    } else {
                        list_stack.pop();
                        out.push('\n');
                    }
                }
                "ol" => {
                    if !is_closing {
                        list_stack.push(("ol", 0));
                        out.push('\n');
                    } else {
                        list_stack.pop();
                        out.push('\n');
                    }
                }
                "li" => {
                    if !is_closing {
                        let indent = "  ".repeat(list_stack.len().saturating_sub(1));
                        let prefix = if let Some((kind, count)) = list_stack.last_mut() {
                            if *kind == "ol" {
                                *count += 1;
                                format!("{indent}{}. ", *count)
                            } else {
                                format!("{indent}- ")
                            }
                        } else {
                            "- ".to_string()
                        };
                        out.push('\n');
                        out.push_str(&prefix);
                    }
                }
                "a" => {
                    if !is_closing {
                        link_href = extract_attr(tag_raw, "href").map(|s| s.to_string());
                        link_text.clear();
                    } else if let Some(href) = link_href.take() {
                        let label = link_text.trim();
                        let md_link = if label.is_empty() {
                            href
                        } else {
                            format!("[{label}]({href})")
                        };
                        link_text.clear();
                        if in_cell {
                            cur_cell.push_str(&md_link);
                        } else {
                            if !out.ends_with(['\n', ' ']) {
                                out.push(' ');
                            }
                            out.push_str(&md_link);
                        }
                    }
                }
                "strong" | "b" => {
                    append_out(&mut out, "**", in_cell, &mut cur_cell, link_href.is_some(), &mut link_text);
                }
                "em" | "i" => {
                    append_out(&mut out, "*", in_cell, &mut cur_cell, link_href.is_some(), &mut link_text);
                }
                "pre" => {
                    if !is_closing {
                        in_pre = true;
                        out.push_str("\n```\n");
                    } else {
                        in_pre = false;
                        out.push_str("\n```\n");
                    }
                }
                "code" if !in_pre => {
                    append_out(&mut out, "`", in_cell, &mut cur_cell, link_href.is_some(), &mut link_text);
                }
                "blockquote" => {
                    if !is_closing {
                        out.push_str("\n> ");
                    } else {
                        out.push('\n');
                    }
                }
                "table" => {
                    if !is_closing {
                        table_rows.clear();
                    } else if !table_rows.is_empty() {
                        out.push_str("\n\n");
                        out.push_str(&format_markdown_table(&table_rows));
                        out.push_str("\n\n");
                        table_rows.clear();
                    }
                }
                "tr" => {
                    if !is_closing {
                        cur_row.clear();
                    } else if !cur_row.is_empty() {
                        table_rows.push(cur_row.clone());
                        cur_row.clear();
                    }
                }
                "th" | "td" => {
                    if !is_closing {
                        in_cell = true;
                        cur_cell.clear();
                    } else {
                        in_cell = false;
                        cur_row.push(cur_cell.trim().to_string());
                        cur_cell.clear();
                    }
                }
                _ => {}
            }
            i = tag_start + rel_gt + 1;
        } else {
            let tail = decode_xml_entities(&cleaned[i..]);
            let normalized = tail.split_whitespace().collect::<Vec<_>>().join(" ");
            if !normalized.is_empty() {
                if !out.ends_with(['\n', ' ']) {
                    out.push(' ');
                }
                out.push_str(&normalized);
            }
            break;
        }
    }

    let collapsed = out
        .lines()
        .map(|l| l.trim_end())
        .collect::<Vec<_>>()
        .join("\n");
    let mut final_lines = Vec::new();
    let mut blank_run = 0usize;
    for line in collapsed.lines() {
        if line.is_empty() {
            blank_run += 1;
            if blank_run <= 1 {
                final_lines.push("");
            }
        } else {
            blank_run = 0;
            final_lines.push(line);
        }
    }
    Ok(final_lines.join("\n").trim().to_string())
}

fn parse_rels_external_links(rels_xml: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut cursor = 0usize;
    while let Some(rel_start) = rels_xml[cursor..].find("<Relationship") {
        let start = cursor + rel_start;
        let Some(rel_gt) = rels_xml[start..].find('>') else {
            break;
        };
        let tag = &rels_xml[start..=start + rel_gt];
        if let (Some(id), Some(target)) = (extract_attr(tag, "Id"), extract_attr(tag, "Target")) {
            let mode = extract_attr(tag, "TargetMode").unwrap_or("");
            if mode.eq_ignore_ascii_case("External")
                || target.starts_with("http://")
                || target.starts_with("https://")
            {
                map.insert(id.to_string(), decode_xml_entities(target));
            }
        }
        cursor = start + rel_gt + 1;
    }
    map
}

fn extract_blocks_by_tag<'a>(xml: &'a str, tag: &str) -> Vec<&'a str> {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let mut blocks = Vec::new();
    let mut cursor = 0usize;
    while let Some(rel_start) = xml[cursor..].find(&open) {
        let start = cursor + rel_start;
        let after = start + open.len();
        if !matches!(
            xml.as_bytes().get(after).copied(),
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')
        ) {
            cursor = after;
            continue;
        }
        let Some(rel_gt) = xml[after..].find('>') else {
            break;
        };
        if xml[start..after + rel_gt].trim_end().ends_with('/') {
            cursor = after + rel_gt + 1;
            continue;
        }
        let inner_start = after + rel_gt + 1;
        let Some(rel_end) = xml[inner_start..].find(&close) else {
            break;
        };
        blocks.push(&xml[inner_start..inner_start + rel_end]);
        cursor = inner_start + rel_end + close.len();
    }
    blocks
}

fn convert_docx(bytes: &[u8]) -> Result<(String, bool), String> {
    if !is_zip_magic(bytes) {
        return Err("Tệp .docx không đúng chữ ký ZIP/OOXML hợp lệ.".to_string());
    }
    let cursor = Cursor::new(bytes);
    let mut archive =
        ZipArchive::new(cursor).map_err(|_| "Không thể giải nén cấu trúc .docx.".to_string())?;
    let doc_xml = read_zip_entry_text(&mut archive, "word/document.xml")
        .ok_or_else(|| "Tệp .docx thiếu word/document.xml.".to_string())?;
    let rels = read_zip_entry_text(&mut archive, "word/_rels/document.xml.rels")
        .map(|s| parse_rels_external_links(&s))
        .unwrap_or_default();

    let mut sections: Vec<String> = Vec::new();
    let mut pos = 0usize;
    let mut truncated = false;
    while pos < doc_xml.len() && sections.len() < 1200 {
        let next_p = doc_xml[pos..].find("<w:p");
        let next_tbl = doc_xml[pos..].find("<w:tbl");
        match (next_p, next_tbl) {
            (Some(p_off), Some(tbl_off)) if tbl_off < p_off => {
                let abs = pos + tbl_off;
                if let Some(end) = doc_xml[abs..].find("</w:tbl>") {
                    let tbl_xml = &doc_xml[abs..abs + end];
                    let mut rows = Vec::new();
                    for tr in extract_blocks_by_tag(tbl_xml, "w:tr") {
                        let mut cells = Vec::new();
                        for tc in extract_blocks_by_tag(tr, "w:tc") {
                            let txt = extract_tag_text_segments(tc, "w:t");
                            cells.push(txt.trim().to_string());
                        }
                        if !cells.is_empty() {
                            rows.push(cells);
                        }
                    }
                    let md_tbl = format_markdown_table(&rows);
                    if !md_tbl.is_empty() {
                        sections.push(md_tbl);
                    }
                    pos = abs + end + 8;
                    continue;
                }
                break;
            }
            (Some(p_off), _) => {
                let abs = pos + p_off;
                let after = abs + 4;
                if !matches!(doc_xml.as_bytes().get(after).copied(), Some(b'>') | Some(b' ')) {
                    pos = after;
                    continue;
                }
                let Some(rel_end) = doc_xml[abs..].find("</w:p>") else {
                    break;
                };
                let p_xml = &doc_xml[abs..abs + rel_end];
                let mut text = extract_tag_text_segments(p_xml, "w:t");
                if !rels.is_empty() && p_xml.contains("<w:hyperlink") {
                    for h in extract_blocks_by_tag(p_xml, "w:hyperlink") {
                        let h_text = extract_tag_text_segments(h, "w:t");
                        if let Some(full_tag_pos) = p_xml.find("<w:hyperlink") {
                            if let Some(gt) = p_xml[full_tag_pos..].find('>') {
                                let tag = &p_xml[full_tag_pos..=full_tag_pos + gt];
                                if let Some(rid) = extract_attr(tag, "r:id") {
                                    if let Some(url) = rels.get(rid) {
                                        if !h_text.trim().is_empty() {
                                            text = text.replace(&h_text, &format!("[{h_text}]({url})"));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                let clean = text.trim();
                if !clean.is_empty() {
                    let heading_level = extract_attr(p_xml, "w:val")
                        .and_then(|v| {
                            let lv = v.to_ascii_lowercase();
                            if lv.starts_with("heading") {
                                lv["heading".len()..].trim().parse::<usize>().ok()
                            } else if lv == "title" {
                                Some(1)
                            } else {
                                None
                            }
                        });
                    if let Some(lvl) = heading_level {
                        sections.push(format!("{} {clean}", "#".repeat(lvl.clamp(1, 6))));
                    } else if p_xml.contains("<w:numPr>") {
                        sections.push(format!("- {clean}"));
                    } else {
                        sections.push(clean.to_string());
                    }
                }
                pos = abs + rel_end + 6;
            }
            _ => break,
        }
    }
    if sections.len() >= 1200 {
        truncated = true;
    }
    Ok((sections.join("\n\n"), truncated))
}

fn convert_xlsx(bytes: &[u8]) -> Result<(String, bool), String> {
    if !is_zip_magic(bytes) {
        return Err("Tệp .xlsx không đúng chữ ký ZIP/OOXML hợp lệ.".to_string());
    }
    let preview = preview_office_bytes(bytes, "xlsx")?;
    let mut parts = Vec::new();
    for sheet in preview.sheets {
        let mut s = format!("## Sheet: {}\n\n", sheet.name);
        if sheet.rows.is_empty() {
            s.push_str("_Trống._");
        } else {
            s.push_str(&format_markdown_table(&sheet.rows));
        }
        parts.push(s);
    }
    Ok((parts.join("\n\n"), preview.truncated))
}

fn extract_pptx_slide_number(path: &str) -> Option<usize> {
    let fname = path.rsplit('/').next()?;
    let stem = fname.strip_prefix("slide")?.strip_suffix(".xml")?;
    stem.parse::<usize>().ok()
}

fn convert_pptx(bytes: &[u8]) -> Result<(String, bool), String> {
    if !is_zip_magic(bytes) {
        return Err("Tệp .pptx không đúng chữ ký ZIP/OOXML hợp lệ.".to_string());
    }
    let cursor = Cursor::new(bytes);
    let mut archive =
        ZipArchive::new(cursor).map_err(|_| "Không thể giải nén cấu trúc .pptx.".to_string())?;

    let mut slide_paths: Vec<(usize, String)> = (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_string()))
        .filter_map(|p| {
            if p.starts_with("ppt/slides/slide") && p.ends_with(".xml") {
                extract_pptx_slide_number(&p).map(|num| (num, p))
            } else {
                None
            }
        })
        .collect();
    slide_paths.sort_by_key(|(num, _)| *num);

    if slide_paths.is_empty() {
        return Err("Không tìm thấy slide trong tệp .pptx.".to_string());
    }

    let mut out = Vec::new();
    for (num, path) in slide_paths {
        let Some(xml) = read_zip_entry_text(&mut archive, &path) else {
            continue;
        };
        let rels_path = format!("ppt/slides/_rels/slide{num}.xml.rels");
        let rels = read_zip_entry_text(&mut archive, &rels_path)
            .map(|r| parse_rels_external_links(&r))
            .unwrap_or_default();

        let mut slide_lines = Vec::new();
        let mut title_seen = false;

        // Extract shapes & paragraphs in slide order
        for p_xml in extract_blocks_by_tag(&xml, "a:p") {
            let mut text = extract_tag_text_segments(p_xml, "a:t");
            if !rels.is_empty() && p_xml.contains("a:hlinkClick") {
                if let Some(pos) = p_xml.find("a:hlinkClick") {
                    if let Some(gt) = p_xml[pos..].find('>') {
                        let tag = &p_xml[pos..=pos + gt];
                        if let Some(rid) = extract_attr(tag, "r:id") {
                            if let Some(url) = rels.get(rid) {
                                let label = text.trim();
                                if !label.is_empty() {
                                    text = format!("[{label}]({url})");
                                }
                            }
                        }
                    }
                }
            }
            let clean = text.trim();
            if clean.is_empty() {
                continue;
            }
            if !title_seen {
                slide_lines.push(format!("## Slide {num}: {clean}"));
                title_seen = true;
            } else {
                slide_lines.push(format!("- {clean}"));
            }
        }

        if !title_seen {
            slide_lines.push(format!("## Slide {num}"));
        }

        // Extract slide tables
        for tbl_xml in extract_blocks_by_tag(&xml, "a:tbl") {
            let mut rows = Vec::new();
            for tr in extract_blocks_by_tag(tbl_xml, "a:tr") {
                let mut cells = Vec::new();
                for tc in extract_blocks_by_tag(tr, "a:tc") {
                    let cell_txt = extract_tag_text_segments(tc, "a:t");
                    cells.push(cell_txt.trim().to_string());
                }
                if !cells.is_empty() {
                    rows.push(cells);
                }
            }
            let md_tbl = format_markdown_table(&rows);
            if !md_tbl.is_empty() {
                slide_lines.push(String::new());
                slide_lines.push(md_tbl);
            }
        }

        // Optional speaker notes
        let notes_path = format!("ppt/notesSlides/notesSlide{num}.xml");
        if let Some(notes_xml) = read_zip_entry_text(&mut archive, &notes_path) {
            let note_text = extract_tag_text_segments(&notes_xml, "a:t");
            let clean_note = note_text.trim();
            if !clean_note.is_empty() {
                slide_lines.push(format!("\n> **Ghi chú slide:** {clean_note}"));
            }
        }

        out.push(slide_lines.join("\n"));
    }

    Ok((out.join("\n\n---\n\n"), false))
}

fn convert_zip(bytes: &[u8]) -> Result<(String, Vec<String>, bool), String> {
    if !is_zip_magic(bytes) {
        return Err("Tệp .zip không đúng chữ ký ZIP hợp lệ.".to_string());
    }
    let cursor = Cursor::new(bytes);
    let mut archive =
        ZipArchive::new(cursor).map_err(|_| "Không thể mở tệp ZIP.".to_string())?;

    let mut sections = Vec::new();
    let mut warnings = Vec::new();
    let mut total_uncompressed: u64 = 0;
    let mut processed = 0usize;
    let mut truncated = false;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("Lỗi đọc mục ZIP: {e}"))?;
        let name = entry.name().to_string();
        if entry.is_dir() || name.starts_with("__MACOSX/") {
            continue;
        }
        if name.starts_with('/') || name.starts_with('\\') || name.contains("..") {
            return Err(format!("Phát hiện đường dẫn không an toàn trong ZIP: {name}"));
        }
        if processed >= MAX_ZIP_ENTRIES {
            truncated = true;
            warnings.push(format!("Đã dừng sau {MAX_ZIP_ENTRIES} tệp trong ZIP."));
            break;
        }
        let declared = entry.size();
        total_uncompressed = total_uncompressed.saturating_add(declared);
        if total_uncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED {
            return Err("Tệp ZIP vượt quá giới hạn giải nén an toàn 15 MB.".to_string());
        }
        let ext = extension_of(&name);
        if BLOCKED_EXTENSIONS.contains(&ext.as_str()) {
            warnings.push(format!("Bỏ qua tệp bị chặn ({ext}): {name}"));
            continue;
        }
        if !matches!(
            ext.as_str(),
            "md" | "txt" | "csv" | "json" | "html" | "htm" | "xml" | "docx" | "xlsx" | "pptx"
        ) {
            warnings.push(format!("Bỏ qua định dạng chưa hỗ trợ trong ZIP: {name}"));
            continue;
        }

        let mut buf = Vec::new();
        entry
            .by_ref()
            .take(MAX_ZIP_TOTAL_UNCOMPRESSED)
            .read_to_end(&mut buf)
            .map_err(|e| format!("Lỗi giải nén {name}: {e}"))?;
        processed += 1;

        match convert_document_to_markdown(&buf, &name, "") {
            Ok(inner) => {
                sections.push(format!("## File: {name}\n\n{}", inner.markdown));
            }
            Err(err) => {
                warnings.push(format!("Không thể chuyển {name}: {err}"));
            }
        }
    }

    if sections.is_empty() {
        sections.push("_Không có tệp văn bản/tài liệu hỗ trợ bên trong ZIP._".to_string());
    }
    Ok((sections.join("\n\n---\n\n"), warnings, truncated))
}

pub fn convert_document_to_markdown(
    bytes: &[u8],
    file_name: &str,
    _mime_type: &str,
) -> Result<MarkdownConvertResult, String> {
    if bytes.is_empty() {
        return Err("Tệp rỗng (0 bytes).".to_string());
    }
    if bytes.len() > MAX_INPUT_BYTES {
        return Err("Tệp vượt quá giới hạn 15 MB cho bộ xử lý WASM cục bộ.".to_string());
    }
    let ext = extension_of(file_name);
    if BLOCKED_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "Từ chối tệp có nguy cơ chứa macro hoặc mã thực thi (.{ext})."
        ));
    }

    let mut warnings = Vec::new();
    let mut truncated = false;
    let markdown = match ext.as_str() {
        "md" => convert_plain_text(bytes, "Markdown")?,
        "txt" | "log" | "yaml" | "yml" => convert_plain_text(bytes, "Text")?,
        "csv" => convert_csv(bytes)?,
        "json" => convert_json(bytes)?,
        "html" | "htm" => convert_html(bytes)?,
        "xml" => {
            let (md, trunc) = convert_xml(bytes)?;
            truncated = trunc;
            md
        }
        "docx" => {
            let (md, trunc) = convert_docx(bytes)?;
            truncated = trunc;
            md
        }
        "xlsx" => {
            let (md, trunc) = convert_xlsx(bytes)?;
            truncated = trunc;
            md
        }
        "pptx" => {
            let (md, trunc) = convert_pptx(bytes)?;
            truncated = trunc;
            md
        }
        "zip" => {
            let (md, w, trunc) = convert_zip(bytes)?;
            warnings.extend(w);
            truncated = trunc;
            md
        }
        "" => return Err("Không xác định được phần mở rộng tệp.".to_string()),
        other => {
            return Err(format!(
                "Định dạng .{other} không thuộc bộ xử lý WASM cục bộ (hãy dùng Cloudflare Workers AI cho .pdf/.xls)."
            ))
        }
    };

    Ok(MarkdownConvertResult {
        markdown,
        format: ext,
        engine: "wasm-local".to_string(),
        engine_label: "Rust WASM Local".to_string(),
        warnings,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn make_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zw = ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default();
            for (name, data) in entries {
                zw.start_file(*name, opts).unwrap();
                zw.write_all(data).unwrap();
            }
            zw.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn converts_pptx_slides_bullets_tables_links_vietnamese() {
        let slide1 = r#"<?xml version="1.0"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld><p:spTree>
    <p:sp><p:txBody>
      <a:p><a:r><a:t>Kế hoạch Quý 4</a:t></a:r></a:p>
      <a:p><a:r><a:rPr><a:hlinkClick r:id="rId1"/></a:rPr><a:t>Trang chủ</a:t></a:r></a:p>
    </p:txBody></p:sp>
    <a:tbl>
      <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Mục</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Trạng thái</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
      <a:tr><a:tc><a:txBody><a:p><a:r><a:t>RAG</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Xong</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
    </a:tbl>
  </p:spTree></p:cSld>
</p:sld>"#;
        let rels1 = br#"<?xml version="1.0"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://obsidian.md" TargetMode="External"/>
</Relationships>"#;
        let bytes = make_zip(&[
            ("ppt/slides/slide1.xml", slide1.as_bytes()),
            ("ppt/slides/_rels/slide1.xml.rels", rels1),
        ]);
        let res = convert_document_to_markdown(&bytes, "deck.pptx", "").unwrap();
        assert_eq!(res.engine, "wasm-local");
        assert!(res.markdown.contains("## Slide 1: Kế hoạch Quý 4"));
        assert!(res.markdown.contains("[Trang chủ](https://obsidian.md)"));
        assert!(res.markdown.contains("| Mục | Trạng thái |"));
    }

    #[test]
    fn converts_docx_headings_and_tables() {
        let doc = r#"<?xml version="1.0"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Báo cáo Obsidian</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cột A</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  </w:body>
</w:document>"#;
        let bytes = make_zip(&[("word/document.xml", doc.as_bytes())]);
        let res = convert_document_to_markdown(&bytes, "bao-cao.docx", "").unwrap();
        assert!(res.markdown.contains("# Báo cáo Obsidian"));
        assert!(res.markdown.contains("| Cột A |"));
    }

    #[test]
    fn converts_csv_with_quotes_and_vietnamese() {
        let csv = "\"Tên\",\"Ghi chú, chi tiết\"\n\"Thắng Đỗ\",\"Đồng bộ thư mục & PDF\"\n";
        let res = convert_document_to_markdown(csv.as_bytes(), "data.csv", "text/csv").unwrap();
        assert!(res.markdown.contains("| Tên | Ghi chú, chi tiết |"));
        assert!(res.markdown.contains("| Thắng Đỗ | Đồng bộ thư mục & PDF |"));
    }

    #[test]
    fn converts_html_strips_scripts_and_preserves_links() {
        let html = b"<h1>Xin chao</h1><script>alert(1)</script><p>Xem <a href=\"https://example.com\">tai day</a></p><ul><li>Muc 1</li></ul>";
        let res = convert_document_to_markdown(html, "page.html", "text/html").unwrap();
        assert!(!res.markdown.contains("alert(1)"));
        assert!(res.markdown.contains("# Xin chao"));
        assert!(res.markdown.contains("[tai day](https://example.com)"));
        assert!(res.markdown.contains("- Muc 1"));
    }

    #[test]
    fn rejects_zip_path_traversal_and_converts_valid_zip() {
        let bad = make_zip(&[("../evil.txt", b"hack")]);
        assert!(convert_document_to_markdown(&bad, "bad.zip", "").is_err());

        let good = make_zip(&[("docs/readme.md", b"# OK")]);
        let res = convert_document_to_markdown(&good, "good.zip", "").unwrap();
        assert!(res.markdown.contains("## File: docs/readme.md"));
        assert!(res.markdown.contains("# OK"));
    }

    #[test]
    fn rejects_macro_or_spoofed_files() {
        assert!(convert_document_to_markdown(b"hello", "macro.xlsm", "").is_err());
        assert!(convert_document_to_markdown(b"NOT_A_ZIP", "fake.docx", "").is_err());
    }
}
