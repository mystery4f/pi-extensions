/**
 * 上下文文件（Context File）的纯逻辑：识别、解析、按门过滤、排序。
 *
 * 目录决定门：
 *
 *   context/always/<名字>.md     任何设备、任何项目都加载
 *   context/host/<名字>.md       只在这些设备加载 —— frontmatter 的 hosts 必填
 *   context/project/<名字>.md    只在项目点名时加载 —— 项目写 load: ["<名字>"]
 *
 * 根目录下散放的 `.md` 也按「总是加载」处理，只为兼容旧布局。
 *
 * frontmatter 认两个键：
 *
 *   ---
 *   hosts: [desktop-3ubepm3, mcr-arch]      # host/ 下必填；缺省任何设备
 *   description: "这个文件放什么"            # 双引号字符串，只给人和模型维护时看，不注入
 *   ---
 *
 * 不做通用 YAML：只认 `key: value` 单行，值要么是 `[a, b]` 形式，要么是 true/false。
 * 别的键一律忽略——frontmatter 也是 markdown 的约定，其它工具会往里写自己的键。
 */

import { matchesDevice } from "./host-rules.js";

export type ContextGroup = "always" | "project" | "host";

export interface ContextFileEntry {
	/** 相对 `context/` 的路径，例如 `project/java.md`。 */
	relativePath: string;
	/** 目录决定的门。 */
	group: ContextGroup;
	/** 文件名去掉 `.md`；也是项目点名表里的名字。 */
	stem: string;
	/** 注入系统提示词的正文，frontmatter 已剥离。 */
	body: string;
	/** 只在这些设备加载；null = 任何设备。 */
	hosts: string[] | null;
	/** frontmatter 里 `description: "..."` 的内容；只给人和模型看，不注入。 */
	description: string | null;
}

export type ParseResult = { ok: true; entry: ContextFileEntry } | { ok: false; warning: string };

export interface Selection {
	files: ContextFileEntry[];
	/** 点名了却不存在的文件，或点名写法不对。 */
	warnings: string[];
}

/** 扫描时跳过的文件名：非 `.md`、隐藏文件、Syncthing 冲突副本与临时文件。 */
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

/** `project/java.md` → project；`always/kf.md` → always；`java.md` → always；其它目录 → null（不认识）。 */
export function groupOf(relativePath: string): ContextGroup | null {
	const segments = relativePath.split("/");
	if (segments.length === 1) return "always";
	if (segments.length !== 2) return null;
	const head = segments[0].toLowerCase();
	if (head === "always" || head === "project" || head === "host") return head;
	return null;
}

export function parseContextFile(relativePath: string, raw: string): ParseResult {
	const group = groupOf(relativePath);
	if (group === null)
		return {
			ok: false,
			warning: `${relativePath}: 不认识的子目录（只认 always/、project/ 与 host/）`,
		};

	const name = relativePath.split("/").pop() ?? relativePath;
	const stem = stemOf(name);
	const front = splitFrontmatter(raw);
	let hosts: string[] | null = null;
	let description: string | null = null;

	if (front) {
		for (const line of front.raw.split("\n")) {
			const trimmed = line.trim();
			if (trimmed === "" || trimmed.startsWith("#")) continue;

			const colon = trimmed.indexOf(":");
			if (colon === -1)
				return { ok: false, warning: `${relativePath}: 无法解析 frontmatter 行「${trimmed}」` };

			const key = trimmed.slice(0, colon).trim();
			const value = trimmed.slice(colon + 1).trim();

			if (key === "hosts") {
				const list = parseFlowList(value);
				if (list === null || list.length === 0) {
					return {
						ok: false,
						warning: `${relativePath}: hosts 必须是非空列表，如 [desktop-3ubepm3]`,
					};
				}
				hosts = list;
			}

			if (key === "description") {
				const quoted = /^"([^"]*)"$/.exec(value);
				if (quoted === null)
					return {
						ok: false,
						warning: `${relativePath}: description 必须是双引号字符串，如 "项目 Java 约定"`,
					};
				description = quoted[1];
			}
		}
	}

	if (group === "host" && hosts === null) {
		return { ok: false, warning: `${relativePath}: host/ 下的文件必须写 hosts` };
	}

	return {
		ok: true,
		entry: {
			relativePath,
			group,
			stem,
			body: (front ? front.body : raw).trim(),
			hosts,
			description,
		},
	};
}

/**
 * 按主机门与项目点名表过滤，并排序：根目录 → project → host，同组按文件名。
 * 主机门优先：一台机器没带这个文件，点名表也不该把它拉进来。
 */
export function selectContextFiles(
	entries: readonly ContextFileEntry[],
	device: string,
	load: readonly string[],
): Selection {
	const ordered = [...entries].sort(byPrecedence);
	// 点名表就是 project/ 下的文件名，统一小写比较
	const wanted = new Set(load.map((name) => name.toLowerCase()));
	const warnings: string[] = [];

	for (const name of load) {
		const lower = name.toLowerCase();
		if (!ordered.some((entry) => entry.group === "project" && entry.stem.toLowerCase() === lower)) {
			warnings.push(`项目点名「${name}」找不到文件`);
		}
	}

	const files = ordered.filter((entry) => {
		if (entry.hosts && !matchesDevice(entry.hosts, device)) return false;
		if (entry.group === "project" && !wanted.has(entry.stem.toLowerCase())) return false;
		return true;
	});

	return { files, warnings };
}

/** 拼成注入系统提示词的那一块：`<extra-context dir="<目录>">` 起、`</extra-context>` 收；段标题是相对 `context/` 的路径。 */
export function composeContextBlock(
	files: readonly { relativePath: string; content: string }[],
	label: string,
): string {
	const sections = files.map((file) => `# ${file.relativePath}\n\n${file.content}`).join("\n\n");
	return `<extra-context dir="${label}">\n\n${sections}\n\n</extra-context>`;
}

/**
 * 把 `<extra-context>` 块排到全局 AGENTS.md 之后：全局 AGENTS.md 那一段提到整份提示词最前，块紧随其后，其余段落原样跟在后面。
 *
 * 锚点是 pi 渲染的 `<project_instructions path="<globalPath>">` 开标签，路径必须完全相等——同一个 `<project_context>` 里还有项目自己的 AGENTS.md，不能靠「第一个」猜。
 * 找不到锚点返回 `undefined`，由调用方决定怎么退。
 */
export function placeAfterGlobalAgents(
	systemPrompt: string,
	block: string,
	globalPath: string,
): string | undefined {
	const openTag = `<project_instructions path="${globalPath}">`;
	const start = systemPrompt.indexOf(openTag);
	if (start === -1) return undefined;
	const endTag = `</project_instructions>`;
	const end = systemPrompt.indexOf(endTag, start);
	if (end === -1) return undefined;
	const stop = end + endTag.length;

	const globalSection = systemPrompt.slice(start, stop);
	const rest = (systemPrompt.slice(0, start) + systemPrompt.slice(stop))
		.replace(/\n{3,}/g, "\n\n")
		.replace(/\n\n(<\/project_context>)/g, "\n$1");
	return `${globalSection}\n\n${block}\n\n${rest}`;
}

export interface ContextDumpInput {
	/** 与 `composeContextBlock` 同一批条目，顺序即注入顺序。 */
	files: readonly {
		relativePath: string;
		content: string;
		hosts: string[] | null;
		description: string | null;
	}[];
	/** 目录的显示写法，如 `~/.pi/agent/context`。 */
	dirLabel: string;
	cwd: string;
	device: string;
	/** 项目点名表，原样列出。 */
	load: readonly string[];
	warnings: readonly string[];
	/** ISO 时间戳。 */
	generatedAt: string;
}

/** `/extra-files context` 的转储：注入原文在前，来源表与警告在后。 */
export function composeContextDump(input: ContextDumpInput): string {
	const lines: string[] = [
		"# extra-files context",
		"",
		`生成时间: ${input.generatedAt}`,
		`cwd: ${input.cwd}`,
		`device: ${input.device}`,
		`目录: ${input.dirLabel}`,
		`点名表: ${input.load.length > 0 ? `[${input.load.join(", ")}]` : "空"}`,
		"",
		"## 注入原文",
		"",
		composeContextBlock(input.files, input.dirLabel),
		"",
		"## 文件来源",
		"",
		"| 段标题 | 描述 | 来源 | 生效条件 |",
		"|---|---|---|---|",
	];

	for (const file of input.files) {
		const group = groupOf(file.relativePath) ?? "always";
		const name = file.relativePath.split("/").pop() ?? file.relativePath;
		const stem = stemOf(name);
		const gate =
			file.hosts !== null
				? `hosts: [${file.hosts.join(", ")}]`
				: group === "project"
					? `load: ${stem}`
					: "总是加载";
		const description = (file.description ?? "").replace(/\|/g, "\\|");
		lines.push(
			`| ${file.relativePath} | ${description} | ${input.dirLabel}/${file.relativePath} | ${gate} |`,
		);
	}

	lines.push(
		"",
		"## 警告",
		"",
		input.warnings.length > 0 ? input.warnings.map((line) => `- ${line}`).join("\n") : "无",
	);
	return `${lines.join("\n")}\n`;
}

const RANK: Record<ContextGroup, number> = { always: 0, project: 1, host: 2 };

function byPrecedence(a: ContextFileEntry, b: ContextFileEntry): number {
	if (RANK[a.group] !== RANK[b.group]) return RANK[a.group] - RANK[b.group];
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

/** `[a, b]` → ["a","b"]；不是流式列表就返回 null。 */
function parseFlowList(value: string): string[] | null {
	if (!value.startsWith("[") || !value.endsWith("]")) return null;
	const inner = value.slice(1, -1).trim();
	if (inner === "") return [];
	return inner
		.split(",")
		.map((item) => item.trim().replace(/^['"]/, "").replace(/['"]$/, ""))
		.filter((item) => item !== "");
}
