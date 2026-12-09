/**
 * 上下文文件（Context File）的纯逻辑：识别、解析、按门过滤、排序。
 *
 * 文件自述格式，只需要两个键，缺省即最宽松：
 *
 *   ---
 *   hosts: [desktop-3ubepm3, mcr-arch]   # 只在这些设备加载
 *   project: true                       # 只在项目点名时加载
 *   ---
 *
 * 不做通用 YAML：只认 `key: value` 单行，值要么是 `[a, b]` 形式，要么是 true/false。
 * 别的键一律忽略——frontmatter 也是 markdown 的约定，其它工具会往里写自己的键。
 */

import { matchesDevice } from "./host-rules.js";

export interface ContextFileEntry {
	/** 文件名去掉 `.md`，也是项目点名用的名字。 */
	stem: string;
	/** 注入系统提示词的正文，frontmatter 已剥离。 */
	body: string;
	/** 只在这些设备加载；null = 任何设备。 */
	hosts: string[] | null;
	/** true = 只在项目点名时加载。 */
	projectOnly: boolean;
}

export type ParseResult = { ok: true; entry: ContextFileEntry } | { ok: false; warning: string };

export interface Selection {
	files: ContextFileEntry[];
	/** 点名了却不存在的文件。 */
	warnings: string[];
}

/** 扫描时跳过的名字：非 `.md`、隐藏文件、Syncthing 冲突副本与临时文件。 */
export function isScannableName(name: string): boolean {
	const lower = name.toLowerCase();
	if (!lower.endsWith(".md")) return false;
	if (name.startsWith(".")) return false;
	if (lower.includes(".sync-conflict")) return false;
	if (name.startsWith("~syncthing~")) return false;
	return true;
}

/** `AGENTS-KF.md` → `AGENTS-KF`。 */
export function stemOf(name: string): string {
	return name.slice(0, name.length - ".md".length);
}

export function parseContextFile(name: string, raw: string): ParseResult {
	const stem = stemOf(name);
	const front = splitFrontmatter(raw);
	let hosts: string[] | null = null;
	let projectOnly = false;

	if (front) {
		for (const line of front.raw.split("\n")) {
			const trimmed = line.trim();
			if (trimmed === "" || trimmed.startsWith("#")) continue;

			const colon = trimmed.indexOf(":");
			if (colon === -1) return { ok: false, warning: `${name}: 无法解析 frontmatter 行「${trimmed}」` };

			const key = trimmed.slice(0, colon).trim();
			const value = trimmed.slice(colon + 1).trim();

			if (key === "hosts") {
				const list = parseFlowList(value);
				if (list === null || list.length === 0) {
					return { ok: false, warning: `${name}: hosts 必须是非空列表，如 [desktop-3ubepm3]` };
				}
				hosts = list;
			} else if (key === "project") {
				if (value !== "true" && value !== "false") {
					return { ok: false, warning: `${name}: project 只接受 true / false` };
				}
				projectOnly = value === "true";
			}
		}
	}

	return { ok: true, entry: { stem, body: (front ? front.body : raw).trim(), hosts, projectOnly } };
}

/**
 * 按主机门与项目点名表过滤，并按文件名排序。
 * 主机门优先：一台机器没带这个文件，点名表也不该把它拉进来。
 */
export function selectContextFiles(
	entries: readonly ContextFileEntry[],
	device: string,
	load: readonly string[],
): Selection {
	const ordered = [...entries].sort(byStem);
	const stems = new Set(ordered.map((e) => e.stem.toLowerCase()));
	const wanted = new Set(load.map((n) => n.toLowerCase()));

	const warnings = load.filter((name) => !stems.has(name.toLowerCase())).map((name) => `项目点名「${name}」找不到文件`);

	const files = ordered.filter((entry) => {
		if (entry.hosts && !matchesDevice(entry.hosts, device)) return false;
		if (entry.projectOnly && !wanted.has(entry.stem.toLowerCase())) return false;
		return true;
	});

	return { files, warnings };
}

function byStem(a: ContextFileEntry, b: ContextFileEntry): number {
	const left = a.stem.toLowerCase();
	const right = b.stem.toLowerCase();
	if (left !== right) return left < right ? -1 : 1;
	return a.stem < b.stem ? -1 : a.stem > b.stem ? 1 : 0;
}

interface Frontmatter {
	raw: string;
	body: string;
}

/** 开头 `---` 到下一个单独成行的 `---`；没有就不算 frontmatter，整篇是正文。 */
function splitFrontmatter(text: string): Frontmatter | null {
	const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
	if (!match) return null;
	return { raw: match[1].replace(/\r\n/g, "\n"), body: text.slice(match[0].length) };
}

/** `[a, b]` → ["a", "b"]；不是流式列表就返回 null。 */
function parseFlowList(value: string): string[] | null {
	if (!value.startsWith("[") || !value.endsWith("]")) return null;
	const inner = value.slice(1, -1).trim();
	if (inner === "") return [];
	return inner
		.split(",")
		.map((item) => item.trim().replace(/^['"]/, "").replace(/['"]$/, ""))
		.filter((item) => item !== "");
}
