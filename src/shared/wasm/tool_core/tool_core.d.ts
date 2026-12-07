/* tslint:disable */
/* eslint-disable */

export function append_note_history_json(current_json: string, patch_json: string, max_entries: number, now_ms: number): string;

export function build_inherited_folder_share_json(folder_owner_email: string, folder_shared_with_json: string, folder_shared_permissions_json: string, creator_email: string): string;

export function build_zip_bytes(files_json: string): Uint8Array;

export function compress_image_json(input: Uint8Array | number[], mime_type: string, quality: number, max_dimension: number, format: string): string;

export function compute_folder_insert_order(sibling_orders_json: string, target_index: number, after: boolean, fallback_now: number): number;

export function convert_document_to_markdown_json(input: Uint8Array | number[], file_name: string, mime_type: string): string;

export function count_words(html: string): number;

export function extract_html_preview(html: string): string;

export function filter_and_sort_note_ids_json(notes_json: string, search: string, sort_by: string, now_ms: number): string;

export function format_bytes(bytes: number): string;

export function generate_agent_stack_json(options_json: string): string;

export function infer_mime_type(file_name: string, provided: string): string;

export function normalize_email(email: string): string;

export function normalize_share_payload_json(shared_with_json: string, shared_permissions_json: string, owner_email: string): string;

export function parse_github_skill_url_json(url: string): string;

export function part_count(size: number, part_size?: number | null): number;

export function password_strength(pw: string): number;

export function plan_chat_upload_target(size_bytes: number, threshold_bytes?: number | null): string;

export function plan_telegram_parts_json(size: number, part_size?: number | null): string;

export function preview_office_json(input: Uint8Array | number[], kind: string): string;

export function resolve_access_role(owner_id: string, shared_with_json: string, shared_permissions_json: string, user_id: string, user_email: string): string;

export function sanitize_file_name(name: string): string;

export function sanitize_relative_path(path: string): string;

export function sha256_hex(input: string): string;

export function sort_folder_ids_json(folders_json: string): string;

export function validate_manifest_json(raw: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly append_note_history_json: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly build_inherited_folder_share_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly build_zip_bytes: (a: number, b: number) => [number, number, number, number];
    readonly compress_image_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
    readonly compute_folder_insert_order: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly convert_document_to_markdown_json: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly count_words: (a: number, b: number) => number;
    readonly extract_html_preview: (a: number, b: number) => [number, number];
    readonly filter_and_sort_note_ids_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly format_bytes: (a: number) => [number, number];
    readonly generate_agent_stack_json: (a: number, b: number) => [number, number, number, number];
    readonly infer_mime_type: (a: number, b: number, c: number, d: number) => [number, number];
    readonly normalize_email: (a: number, b: number) => [number, number];
    readonly normalize_share_payload_json: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly parse_github_skill_url_json: (a: number, b: number) => [number, number];
    readonly part_count: (a: number, b: number, c: number) => number;
    readonly password_strength: (a: number, b: number) => number;
    readonly plan_chat_upload_target: (a: number, b: number, c: number) => [number, number];
    readonly plan_telegram_parts_json: (a: number, b: number, c: number) => [number, number];
    readonly preview_office_json: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly resolve_access_role: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number];
    readonly sanitize_file_name: (a: number, b: number) => [number, number];
    readonly sanitize_relative_path: (a: number, b: number) => [number, number, number, number];
    readonly sha256_hex: (a: number, b: number) => [number, number];
    readonly sort_folder_ids_json: (a: number, b: number) => [number, number];
    readonly validate_manifest_json: (a: number, b: number) => [number, number, number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
