/**
 * Tool failure accounting for the `/tools` picker.
 *
 * Layout (see docs/adr/0004-tool-error-signatures.md):
 *   ~/.pi/agent/tool-manager/data/errors-<device>.jsonl — per-device failure records
 *
 * One JSONL line is an aggregated delta for one error signature, not a single call:
 *   {"v":1,"ts":"<iso>","device":"<device>","tool":"bash","sig":"...","sample":"...","count":3}
 *
 * `sig` is the first error line with volatile parts folded to placeholders
 * (`<path>`, `<url>`, `<uuid>`, `<hex>`, `<n>` for 4+ digit runs), so a recurring
 * mistake groups into one row; `sample` keeps the un-folded first line for humans.
 * Reading merges every `errors-*.jsonl` by summing counts per (tool, sig).
 *
 * Error text can hold private paths; it stays in this local file and is only
 * truncated, never sent anywhere.
 *
 * @author mystery4f
 */

import * as fs from "node:fs";
import * as path from "node:path";

import {
	DATA_DIR,
	deviceName,
	displayWidth,
	padLeft,
	padRight,
	parseJsonLines,
	shortDate,
	toCount,
} from "./tool-manager-usage.js";

/** Current failure-record schema version. */
export const ERRORS_VERSION = 1;

/** Longest stored signature, in characters. */
export const SIG_MAX = 160;
/** Longest stored raw sample, in characters. */
export const SAMPLE_MAX = 300;
/** Error text beyond this is ignored before folding (huge dumps carry no signature). */
const RAW_SCAN_MAX = 4000;
/** Signature column width in the plain-text table. */
const SIG_COL = 72;

/** One parsed JSONL line; every field is optional because files may be edited. */
export type ErrorLine = {
	v?: number;
	ts?: string;
	device?: string;
	tool?: string;
	sig?: string;
	sample?: string;
	count?: number;
};

export type ErrorEntry = {
	count: number;
	/** Earliest `ts` seen for this signature across every device file. */
	firstSeen?: string;
	/** Latest `ts` seen for this signature across every device file. */
	lastSeen?: string;
	/** Un-folded first line of the most recent occurrence. */
	sample: string;
};

/** Keyed by {@link errorKey}: `tool\u0000sig`. */
export type ErrorMap = Map<string, ErrorEntry>;

export type ErrorRow = {
	tool: string;
	sig: string;
	count: number;
	firstSeen?: string;
	lastSeen?: string;
	sample: string;
};

const KEY_SEPARATOR = "\u0000";

/** Map key for one (tool, signature) pair; a plain `|` join could collide. */
export function errorKey(tool: string, sig: string): string {
	return tool + KEY_SEPARATOR + sig;
}

/** Inverse of {@link errorKey}. */
export function splitErrorKey(key: string): { tool: string; sig: string } {
	const at = key.indexOf(KEY_SEPARATOR);
	if (at < 0) return { tool: key, sig: "" };
	return { tool: key.slice(0, at), sig: key.slice(at + 1) };
}

/** Absolute path of one device's failure file. */
export function errorsFile(device = deviceName(), dir = DATA_DIR): string {
	return path.join(dir, `errors-${device}.jsonl`);
}

/** Every existing `errors-*.jsonl` file, sorted for deterministic merges. */
export function listErrorFiles(dir = DATA_DIR): string[] {
	try {
		return fs
			.readdirSync(dir)
			.filter((name) => name.startsWith("errors-") && name.endsWith(".jsonl"))
			.map((name) => path.join(dir, name))
			.sort();
	} catch {
		return [];
	}
}

const ANSI_PATTERN = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\r/g;

function stripAnsi(text: string): string {
	return text.replace(ANSI_PATTERN, "");
}

/** First non-blank line of a multi-line error, or "" when none exists. */
function firstNonBlankLine(text: string): string {
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (trimmed) return trimmed;
	}
	return "";
}

/**
 * Fold one error line into a stable signature: volatile parts (paths, URLs,
 * UUIDs, hex literals, 4+ digit runs such as PIDs and line numbers) become
 * placeholders, whitespace collapses, and the result is capped at {@link SIG_MAX}.
 * Exit codes stay readable because only 4+ digit runs are folded.
 */
export function normalizeErrorSignature(text: string): string {
	const line = firstNonBlankLine(stripAnsi(text));
	const folded = line
		.replace(/https?:\/\/[^\s'"]+/g, "<url>")
		.replace(/[A-Za-z]:\\[^\s'"]*/g, "<path>")
		.replace(/(?<![A-Za-z0-9._~/\\-])(?:~|\.{1,2})?\/[^\s'"]*/g, "<path>")
		.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
		.replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
		.replace(/\b\d{4,}\b/g, "<n>")
		.replace(/\s+/g, " ")
		.trim();
	return (folded || "<empty>").slice(0, SIG_MAX);
}

/** Un-folded first line of the error, capped at {@link SAMPLE_MAX}, for humans. */
export function sampleErrorText(text: string): string {
	return firstNonBlankLine(stripAnsi(text)).slice(0, SAMPLE_MAX);
}

function textOfContentBlock(item: unknown): string {
	if (typeof item === "string") return item;
	if (item && typeof item === "object") {
		const text = (item as { text?: unknown }).text;
		if (typeof text === "string") return text;
	}
	return "";
}

/**
 * Best-effort error message out of a tool result: content blocks first, then a
 * `message` field, then JSON — capped at {@link RAW_SCAN_MAX} before folding.
 */
export function extractErrorText(result: unknown): string {
	if (result == null) return "";
	if (typeof result === "string") return result.slice(0, RAW_SCAN_MAX);
	if (typeof result === "object") {
		const content = (result as { content?: unknown }).content;
		if (Array.isArray(content)) {
			const parts = content.map(textOfContentBlock).filter((text) => text.length > 0);
			if (parts.length > 0) return parts.join("\n").slice(0, RAW_SCAN_MAX);
		}
		const message = (result as { message?: unknown }).message;
		if (typeof message === "string" && message) return message.slice(0, RAW_SCAN_MAX);
		try {
			return JSON.stringify(result).slice(0, RAW_SCAN_MAX);
		} catch {
			return "";
		}
	}
	return String(result).slice(0, RAW_SCAN_MAX);
}

/** Parse JSONL text, dropping blank and malformed lines. */
export function parseErrorLines(text: string): ErrorLine[] {
	// SAFETY: parseJsonLines keeps only JSON objects, and every ErrorLine field is
	// optional and re-validated by the fold.
	return parseJsonLines(text) as unknown as ErrorLine[];
}

/** Fold one parsed line into the merged map. */
function foldErrorLine(errors: ErrorMap, line: ErrorLine): void {
	const tool = typeof line.tool === "string" ? line.tool : "";
	const sig = typeof line.sig === "string" ? line.sig : "";
	if (!tool || !sig) return;
	const count = toCount(line.count);
	if (count <= 0) return;
	const ts = typeof line.ts === "string" ? line.ts : undefined;
	const sample = typeof line.sample === "string" ? line.sample : "";

	const key = errorKey(tool, sig);
	const entry = errors.get(key) ?? { count: 0, sample: "" };
	entry.count += count;
	if (ts && (!entry.firstSeen || ts < entry.firstSeen)) entry.firstSeen = ts;
	if (ts && (!entry.lastSeen || ts >= entry.lastSeen)) {
		entry.lastSeen = ts;
		if (sample) entry.sample = sample;
	}
	if (!entry.sample && sample) entry.sample = sample;
	errors.set(key, entry);
}

/** Merge the given files by summing per (tool, signature). */
export function mergeErrorFiles(files: string[]): ErrorMap {
	const errors: ErrorMap = new Map();
	for (const file of files) {
		let text: string;
		try {
			text = fs.readFileSync(file, "utf8");
		} catch {
			continue;
		}
		for (const line of parseErrorLines(text)) foldErrorLine(errors, line);
	}
	return errors;
}

/** Merged view over every device failure file in the data directory. */
export function readMergedErrors(dir = DATA_DIR): ErrorMap {
	return mergeErrorFiles(listErrorFiles(dir));
}

/** Rows sorted most-frequent first, then by tool and signature. */
export function errorRows(errors: ErrorMap): ErrorRow[] {
	return [...errors.entries()]
		.map(([key, entry]) => ({ ...splitErrorKey(key), ...entry }))
		.sort(
			(a, b) => b.count - a.count || a.tool.localeCompare(b.tool) || a.sig.localeCompare(b.sig),
		);
}

/** Merged rows across every device file. */
export function readErrorRows(dir = DATA_DIR): ErrorRow[] {
	return errorRows(readMergedErrors(dir));
}

export type ErrorRecorder = {
	/** Count one failed call together with its error text. */
	record(tool: string, errorText: string): void;
	/** Append the accumulated deltas; keeps them queued if the write fails. */
	flush(): void;
	/** Signatures waiting to be written (0 when nothing is pending). */
	pendingCount(): number;
};

export type ErrorRecorderOptions = {
	device?: string;
	dir?: string;
	/** Injectable clock so tests get deterministic `ts` values. */
	clock?: () => Date;
};

/**
 * In-memory failure counter that appends one aggregated line per signature.
 * Failed writes keep the batch pending so the next flush retries it.
 */
export function createErrorRecorder(options: ErrorRecorderOptions = {}): ErrorRecorder {
	const dir = options.dir ?? DATA_DIR;
	const device = options.device ?? deviceName();
	const clock = options.clock ?? (() => new Date());
	let pending = new Map<string, { tool: string; sig: string; count: number; sample: string }>();

	return {
		record(tool, errorText) {
			if (!tool) return;
			const sig = normalizeErrorSignature(errorText);
			const key = errorKey(tool, sig);
			const agg = pending.get(key) ?? { tool, sig, count: 0, sample: "" };
			agg.count += 1;
			agg.sample = sampleErrorText(errorText);
			pending.set(key, agg);
		},
		flush() {
			if (pending.size === 0) return;
			const ts = clock().toISOString();
			const batch = pending;
			const lines = [...batch.values()]
				.sort((a, b) => a.tool.localeCompare(b.tool) || a.sig.localeCompare(b.sig))
				.map((agg) =>
					JSON.stringify({
						v: ERRORS_VERSION,
						ts,
						device,
						tool: agg.tool,
						sig: agg.sig,
						sample: agg.sample,
						count: agg.count,
					}),
				);
			try {
				fs.mkdirSync(dir, { recursive: true });
				fs.appendFileSync(errorsFile(device, dir), lines.join("\n") + "\n", "utf8");
				pending = new Map();
			} catch {
				// keep `pending` (and merge nothing new) for the next attempt
			}
		},
		pendingCount: () => pending.size,
	};
}

/** Delete failure files: this device only, or every device. Returns the count. */
export function clearErrors(device = deviceName(), dir = DATA_DIR, all = false): number {
	const targets = all ? listErrorFiles(dir) : [errorsFile(device, dir)];
	let removed = 0;
	for (const file of targets) {
		try {
			fs.unlinkSync(file);
			removed += 1;
		} catch {
			// absent already — nothing to remove
		}
	}
	return removed;
}

/** Truncate to `width` display columns (CJK counts as two), appending "…" when cut. */
function truncateDisplay(text: string, width: number): string {
	if (displayWidth(text) <= width) return text;
	let used = 0;
	let out = "";
	for (const ch of text) {
		const step = displayWidth(ch);
		if (used + step > width - 1) break;
		used += step;
		out += ch;
	}
	return out + "…";
}

/**
 * Plain-text table of the merged rows, most frequent first. Returned as lines so
 * callers can notify or print it without building strings inline.
 */
export function formatErrorTable(rows: ErrorRow[], limit = 20): string[] {
	const shown = rows.slice(0, limit);
	const total = rows.reduce((sum, row) => sum + row.count, 0);
	const lines: string[] = [
		`工具失败统计 — 全设备合并（${rows.length} 类问题，累计 ${total} 次失败）`,
	];
	if (shown.length === 0) {
		lines.push("暂无失败记录。");
		return lines;
	}
	const nameWidth = Math.max(6, ...shown.map((row) => displayWidth(row.tool)));
	const rule = "─".repeat(nameWidth + 2 + 6 + 2 + 10 + 2 + SIG_COL);
	lines.push(`${padRight("工具", nameWidth)}  ${padLeft("次数", 6)}  最后发生   问题`);
	lines.push(rule);
	for (const row of shown) {
		lines.push(
			`${padRight(row.tool, nameWidth)}  ${padLeft(String(row.count), 6)}  ${shortDate(row.lastSeen).padEnd(10)}  ${truncateDisplay(row.sig, SIG_COL)}`,
		);
	}
	if (rows.length > shown.length) {
		lines.push(`… 另有 ${rows.length - shown.length} 类问题未显示`);
	}
	lines.push(rule);
	lines.push(`${padRight("合计", nameWidth)}  ${padLeft(String(total), 6)}`);
	return lines;
}
