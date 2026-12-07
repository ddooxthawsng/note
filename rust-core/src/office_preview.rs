use serde::Serialize;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use zip::ZipArchive;

const MAX_SHEETS: usize = 10;
const MAX_ROWS: usize = 200;
const MAX_COLS: usize = 30;
const MAX_PARAGRAPHS: usize = 500;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficePreviewResult {
    pub kind: String,
    pub sheets: Vec<XlsxSheetPreview>,
    pub paragraphs: Vec<String>,
    pub truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSheetPreview {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    pub total_rows: usize,
    pub truncated: bool,
}

pub fn preview_office_bytes(input: &[u8], kind: &str) -> Result<OfficePreviewResult, String> {
    match kind.to_ascii_lowercase().as_str() {
        "xlsx" => parse_xlsx_bytes(input),
        "docx" => parse_docx_bytes(input),
        other => Err(format!("Unsupported office preview kind: {other}")),
    }
}

pub(crate) fn read_zip_entry_text(archive: &mut ZipArchive<Cursor<&[u8]>>, name: &str) -> Option<String> {
    let mut file = archive.by_name(name).ok()?;
    let mut buf = String::new();
    file.read_to_string(&mut buf).ok()?;
    Some(buf)
}

pub(crate) fn decode_xml_entities(raw: &str) -> String {
    if !raw.contains('&') {
        return raw.to_string();
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(amp_idx) = rest.find('&') {
        out.push_str(&rest[..amp_idx]);
        let after_amp = &rest[amp_idx + 1..];
        if let Some(semi_idx) = after_amp.find(';') {
            let entity = &after_amp[..semi_idx];
            let decoded_char = match entity {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                    u32::from_str_radix(&entity[2..], 16)
                        .ok()
                        .and_then(char::from_u32)
                }
                _ if entity.starts_with('#') => entity[1..]
                    .parse::<u32>()
                    .ok()
                    .and_then(char::from_u32),
                _ => None,
            };
            if let Some(ch) = decoded_char {
                out.push(ch);
                rest = &after_amp[semi_idx + 1..];
                continue;
            }
        }
        out.push('&');
        rest = after_amp;
    }
    out.push_str(rest);
    out
}

pub(crate) fn extract_attr<'a>(tag_header: &'a str, attr_name: &str) -> Option<&'a str> {
    let mut search_from = 0usize;
    while let Some(pos) = tag_header[search_from..].find(attr_name) {
        let idx = search_from + pos;
        let prev_ok = idx == 0
            || tag_header.as_bytes()[idx - 1].is_ascii_whitespace()
            || tag_header.as_bytes()[idx - 1] == b':';
        let after_idx = idx + attr_name.len();
        if prev_ok && tag_header[after_idx..].starts_with('=') {
            let after_eq = &tag_header[after_idx + 1..];
            let quote = after_eq.as_bytes().first().copied();
            if quote == Some(b'"') || quote == Some(b'\'') {
                let q_char = quote.unwrap() as char;
                if let Some(end_q) = after_eq[1..].find(q_char) {
                    return Some(&after_eq[1..1 + end_q]);
                }
            }
        }
        search_from = after_idx;
    }
    None
}

pub(crate) fn extract_tag_text_segments(xml: &str, tag_local: &str) -> String {
    let mut out = String::new();
    let open_pattern = format!("<{tag_local}");
    let close_pattern = format!("</{tag_local}>");
    let mut cursor = 0usize;
    while let Some(rel_start) = xml[cursor..].find(&open_pattern) {
        let start = cursor + rel_start;
        let after_name = start + open_pattern.len();
        let next_byte = xml.as_bytes().get(after_name).copied();
        if !matches!(next_byte, Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r') | Some(b'/')) {
            cursor = after_name;
            continue;
        }
        let Some(rel_gt) = xml[after_name..].find('>') else {
            break;
        };
        let gt_pos = after_name + rel_gt;
        if xml[start..gt_pos].trim_end().ends_with('/') {
            cursor = gt_pos + 1;
            continue;
        }
        let content_start = gt_pos + 1;
        let Some(rel_end) = xml[content_start..].find(&close_pattern) else {
            break;
        };
        out.push_str(&decode_xml_entities(&xml[content_start..content_start + rel_end]));
        cursor = content_start + rel_end + close_pattern.len();
    }
    out
}

fn parse_shared_strings(xml: &str) -> Vec<String> {
    let mut strings = Vec::new();
    let mut cursor = 0usize;
    while let Some(rel_start) = xml[cursor..].find("<si") {
        let start = cursor + rel_start;
        let after_name = start + 3;
        if !matches!(
            xml.as_bytes().get(after_name).copied(),
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')
        ) {
            cursor = after_name;
            continue;
        }
        let Some(rel_gt) = xml[after_name..].find('>') else {
            break;
        };
        let content_start = after_name + rel_gt + 1;
        let Some(rel_end) = xml[content_start..].find("</si>") else {
            break;
        };
        let inner = &xml[content_start..content_start + rel_end];
        let val = extract_tag_text_segments(inner, "t");
        strings.push(val);
        cursor = content_start + rel_end + 5;
    }
    strings
}

fn col_letters_to_index(cell_ref: &str) -> Option<usize> {
    let mut col: usize = 0;
    let mut seen_alpha = false;
    for b in cell_ref.bytes() {
        if b.is_ascii_alphabetic() {
            seen_alpha = true;
            let upper = b.to_ascii_uppercase();
            col = col.saturating_mul(26).saturating_add((upper - b'A') as usize + 1);
        } else {
            break;
        }
    }
    if seen_alpha && col > 0 {
        Some(col - 1)
    } else {
        None
    }
}

fn normalize_sheet_target(target: &str) -> String {
    let trimmed = target.trim_start_matches('/');
    if trimmed.starts_with("xl/") {
        trimmed.to_string()
    } else {
        format!("xl/{trimmed}")
    }
}

fn parse_workbook_sheets(archive: &mut ZipArchive<Cursor<&[u8]>>) -> Vec<(String, String)> {
    let mut rels_map: HashMap<String, String> = HashMap::new();
    if let Some(rels_xml) = read_zip_entry_text(archive, "xl/_rels/workbook.xml.rels") {
        let mut cursor = 0usize;
        while let Some(rel_start) = rels_xml[cursor..].find("<Relationship") {
            let start = cursor + rel_start;
            let Some(rel_gt) = rels_xml[start..].find('>') else {
                break;
            };
            let tag = &rels_xml[start..=start + rel_gt];
            if let (Some(id), Some(target)) = (extract_attr(tag, "Id"), extract_attr(tag, "Target")) {
                rels_map.insert(id.to_string(), normalize_sheet_target(target));
            }
            cursor = start + rel_gt + 1;
        }
    }

    let mut sheets = Vec::new();
    if let Some(wb_xml) = read_zip_entry_text(archive, "xl/workbook.xml") {
        let mut cursor = 0usize;
        let mut fallback_idx = 1usize;
        while let Some(rel_start) = wb_xml[cursor..].find("<sheet") {
            let start = cursor + rel_start;
            let after_name = start + 6;
            if !matches!(
                wb_xml.as_bytes().get(after_name).copied(),
                Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r') | Some(b'>') | Some(b'/')
            ) {
                cursor = after_name;
                continue;
            }
            let Some(rel_gt) = wb_xml[after_name..].find('>') else {
                break;
            };
            let tag = &wb_xml[start..=after_name + rel_gt];
            let name = extract_attr(tag, "name")
                .map(decode_xml_entities)
                .unwrap_or_else(|| format!("Sheet {fallback_idx}"));
            let path = extract_attr(tag, "r:id")
                .or_else(|| extract_attr(tag, "id"))
                .and_then(|rid| rels_map.get(rid).cloned())
                .unwrap_or_else(|| format!("xl/worksheets/sheet{fallback_idx}.xml"));
            sheets.push((name, path));
            fallback_idx += 1;
            cursor = after_name + rel_gt + 1;
        }
    }

    if sheets.is_empty() {
        let mut names: Vec<String> = (0..archive.len())
            .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_string()))
            .filter(|n| n.starts_with("xl/worksheets/sheet") && n.ends_with(".xml"))
            .collect();
        names.sort();
        for (i, path) in names.into_iter().enumerate() {
            sheets.push((format!("Sheet {}", i + 1), path));
        }
    }

    sheets
}

fn parse_sheet_rows(xml: &str, shared_strings: &[String]) -> (Vec<Vec<String>>, usize, bool) {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut total_rows = 0usize;
    let mut truncated = false;
    let mut cursor = 0usize;

    while let Some(rel_start) = xml[cursor..].find("<row") {
        let start = cursor + rel_start;
        let after_name = start + 4;
        if !matches!(
            xml.as_bytes().get(after_name).copied(),
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r') | Some(b'/')
        ) {
            cursor = after_name;
            continue;
        }
        let Some(rel_gt) = xml[after_name..].find('>') else {
            break;
        };
        let gt_pos = after_name + rel_gt;
        if xml[start..gt_pos].trim_end().ends_with('/') {
            cursor = gt_pos + 1;
            continue;
        }
        let content_start = gt_pos + 1;
        let Some(rel_end) = xml[content_start..].find("</row>") else {
            break;
        };
        let row_xml = &xml[content_start..content_start + rel_end];
        cursor = content_start + rel_end + 6;

        total_rows += 1;
        if rows.len() >= MAX_ROWS {
            truncated = true;
            continue;
        }

        let mut row_cells: Vec<String> = Vec::new();
        let mut cell_cursor = 0usize;
        let mut seq_col = 0usize;

        while let Some(c_rel_start) = row_xml[cell_cursor..].find("<c") {
            let c_start = cell_cursor + c_rel_start;
            let c_after_name = c_start + 2;
            if !matches!(
                row_xml.as_bytes().get(c_after_name).copied(),
                Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r') | Some(b'/')
            ) {
                cell_cursor = c_after_name;
                continue;
            }
            let Some(c_rel_gt) = row_xml[c_after_name..].find('>') else {
                break;
            };
            let c_gt_pos = c_after_name + c_rel_gt;
            let tag_header = &row_xml[c_start..=c_gt_pos];

            if row_xml[c_start..c_gt_pos].trim_end().ends_with('/') {
                seq_col = extract_attr(tag_header, "r")
                    .and_then(col_letters_to_index)
                    .unwrap_or(seq_col)
                    + 1;
                cell_cursor = c_gt_pos + 1;
                continue;
            }

            let c_body_start = c_gt_pos + 1;
            let Some(c_rel_end) = row_xml[c_body_start..].find("</c>") else {
                break;
            };
            let c_body = &row_xml[c_body_start..c_body_start + c_rel_end];
            cell_cursor = c_body_start + c_rel_end + 4;

            let col_idx = extract_attr(tag_header, "r")
                .and_then(col_letters_to_index)
                .unwrap_or(seq_col);
            seq_col = col_idx + 1;

            if col_idx >= MAX_COLS {
                truncated = true;
                continue;
            }

            let cell_type = extract_attr(tag_header, "t").unwrap_or("");
            let value = match cell_type {
                "s" => {
                    let raw_idx = extract_tag_text_segments(c_body, "v");
                    raw_idx
                        .trim()
                        .parse::<usize>()
                        .ok()
                        .and_then(|idx| shared_strings.get(idx).cloned())
                        .unwrap_or_default()
                }
                "inlineStr" => extract_tag_text_segments(c_body, "t"),
                "b" => {
                    let raw = extract_tag_text_segments(c_body, "v");
                    match raw.trim() {
                        "1" => "TRUE".to_string(),
                        "0" => "FALSE".to_string(),
                        other => other.to_string(),
                    }
                }
                _ => extract_tag_text_segments(c_body, "v"),
            };

            if row_cells.len() <= col_idx {
                row_cells.resize(col_idx + 1, String::new());
            }
            row_cells[col_idx] = value;
        }

        if row_cells.iter().any(|c| !c.is_empty()) {
            rows.push(row_cells);
        }
    }

    (rows, total_rows, truncated)
}

fn parse_xlsx_bytes(input: &[u8]) -> Result<OfficePreviewResult, String> {
    let cursor = Cursor::new(input);
    let mut archive = ZipArchive::new(cursor).map_err(|e| format!("Invalid XLSX zip: {e}"))?;
    let shared_strings = read_zip_entry_text(&mut archive, "xl/sharedStrings.xml")
        .map(|xml| parse_shared_strings(&xml))
        .unwrap_or_default();

    let sheet_defs = parse_workbook_sheets(&mut archive);
    if sheet_defs.is_empty() {
        return Err("No worksheets found in XLSX archive".to_string());
    }

    let mut global_truncated = sheet_defs.len() > MAX_SHEETS;
    let mut sheets = Vec::new();
    for (name, path) in sheet_defs.into_iter().take(MAX_SHEETS) {
        if let Some(sheet_xml) = read_zip_entry_text(&mut archive, &path) {
            let (rows, total_rows, sheet_truncated) = parse_sheet_rows(&sheet_xml, &shared_strings);
            if sheet_truncated {
                global_truncated = true;
            }
            sheets.push(XlsxSheetPreview {
                name,
                rows,
                total_rows,
                truncated: sheet_truncated,
            });
        }
    }

    Ok(OfficePreviewResult {
        kind: "xlsx".to_string(),
        sheets,
        paragraphs: Vec::new(),
        truncated: global_truncated,
    })
}

fn parse_docx_bytes(input: &[u8]) -> Result<OfficePreviewResult, String> {
    let cursor = Cursor::new(input);
    let mut archive = ZipArchive::new(cursor).map_err(|e| format!("Invalid DOCX zip: {e}"))?;
    let doc_xml = read_zip_entry_text(&mut archive, "word/document.xml")
        .ok_or_else(|| "Missing word/document.xml in DOCX archive".to_string())?;

    let mut paragraphs = Vec::new();
    let mut truncated = false;
    let mut cursor = 0usize;

    while let Some(rel_start) = doc_xml[cursor..].find("<w:p") {
        let start = cursor + rel_start;
        let after_name = start + 4;
        if !matches!(
            doc_xml.as_bytes().get(after_name).copied(),
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r') | Some(b'/')
        ) {
            cursor = after_name;
            continue;
        }
        let Some(rel_gt) = doc_xml[after_name..].find('>') else {
            break;
        };
        let gt_pos = after_name + rel_gt;
        if doc_xml[start..gt_pos].trim_end().ends_with('/') {
            cursor = gt_pos + 1;
            continue;
        }
        let body_start = gt_pos + 1;
        let Some(rel_end) = doc_xml[body_start..].find("</w:p>") else {
            break;
        };
        let p_xml = &doc_xml[body_start..body_start + rel_end];
        cursor = body_start + rel_end + 6;

        let text = extract_tag_text_segments(p_xml, "w:t");
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            if paragraphs.len() >= MAX_PARAGRAPHS {
                truncated = true;
                break;
            }
            paragraphs.push(trimmed.to_string());
        }
    }

    Ok(OfficePreviewResult {
        kind: "docx".to_string(),
        sheets: Vec::new(),
        paragraphs,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn build_zip(entries: &[(&str, &str)]) -> Vec<u8> {
        let buf = Vec::new();
        let cursor = Cursor::new(buf);
        let mut writer = ZipWriter::new(cursor);
        let opts = SimpleFileOptions::default();
        for (name, content) in entries {
            writer.start_file(*name, opts).unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    #[test]
    fn parses_xlsx_with_shared_strings_sparse_cols_and_inline() {
        let zip_bytes = build_zip(&[
            (
                "xl/workbook.xml",
                r#"<?xml version="1.0"?><workbook><sheets><sheet name="Doanh thu &amp; Chi" sheetId="1" r:id="rId1"/></sheets></workbook>"#,
            ),
            (
                "xl/_rels/workbook.xml.rels",
                r#"<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>"#,
            ),
            (
                "xl/sharedStrings.xml",
                r#"<?xml version="1.0"?><sst><si><t>Tên &lt;SP&gt;</t></si><si><t>Giá</t></si></sst>"#,
            ),
            (
                "xl/worksheets/sheet1.xml",
                r#"<?xml version="1.0"?><worksheet><sheetData>
                    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>
                    <row r="2"><c r="A2" t="inlineStr"><is><t>Gói Pro</t></is></c><c r="C2"><v>99000</v></c></row>
                </sheetData></worksheet>"#,
            ),
        ]);

        let parsed = preview_office_bytes(&zip_bytes, "xlsx").expect("parse xlsx");
        assert_eq!(parsed.kind, "xlsx");
        assert_eq!(parsed.sheets.len(), 1);
        assert_eq!(parsed.sheets[0].name, "Doanh thu & Chi");
        assert_eq!(
            parsed.sheets[0].rows[0],
            vec!["Tên <SP>", "", "Giá"]
        );
        assert_eq!(
            parsed.sheets[0].rows[1],
            vec!["Gói Pro", "", "99000"]
        );
    }

    #[test]
    fn parses_docx_paragraphs_and_entities() {
        let zip_bytes = build_zip(&[(
            "word/document.xml",
            r#"<?xml version="1.0"?><w:document><w:body>
                <w:p><w:r><w:t>Xin chào &amp; </w:t></w:r><w:r><w:t>thế giới</w:t></w:r></w:p>
                <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Mục &quot;2&quot;</w:t></w:r></w:p>
            </w:body></w:document>"#,
        )]);

        let parsed = preview_office_bytes(&zip_bytes, "docx").expect("parse docx");
        assert_eq!(parsed.kind, "docx");
        assert_eq!(parsed.paragraphs, vec!["Xin chào & thế giới", "Mục \"2\""]);
        assert!(!parsed.truncated);
    }

    #[test]
    fn rejects_unsupported_kind() {
        let err = preview_office_bytes(b"not-used", "pptx").unwrap_err();
        assert!(err.contains("Unsupported"));
    }
}
