/**
 * Extra Context Files Extension
 *
 * 上下文文件放 `~/.pi/agent/context/`（目录由全局 `settings.json` 的
 * `extraContext.dir` 指向，缺省 `context`）。目录决定门：
 *
 *   context/always/<名字>.md     任何设备、任何项目都加载
 *   context/host/<名字>.md       只在这些设备加载，frontmatter 的 hosts 必填
 *   context/project/<名字>.md    只在项目点名时加载（机器门仍可叠加）
 *
 * 只认 `.md`，Syncthing 冲突副本（`.sync-conflict`）与临时文件（`~syncthing~`）跳过；
 * 根目录下的 `.md` 也按「任何设备、任何项目」加载（兼容旧布局），新文件一律进三个子目录；
 * `always`、`project`、`host` 之外的子目录不扫描，在 `/extra-files show` 里列一行。
 *
 * frontmatter 认 `hosts` 与 `description` 两个键，正文才是注入的内容：
 *
 *   ---
 *   hosts: [desktop-3ubepm3]        # 只在这些设备加载；缺省任何设备（host/ 下必填）
 *   description: "这个文件放什么"    # 双引号字符串，只给人和模型维护时看，不注入
 *   ---
 *
 * 写坏 = 整文件跳过并进警告列表。
 *
 * 项目点名：项目 `.pi/settings.json` 写 `"extraContext": { "load": ["java"] }`，
 * 名字是 `project/` 下的文件名、不带 `.md`，大小写不敏感；
 * 点名了却不存在的文件进警告列表。
 *
 * 命令：
 *   /extra-files            → 查看当前加载了什么（含警告）
 *   /extra-files show       → 同上
 *   /extra-files load        → 勾选当前项目要启用哪些文件，写回 `.pi/settings.json`
 *   /extra-files reload     → 重新扫描
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionCommandContext, Theme } from "@earendil-works/pi-coding-agent";
import {
	Key,
	matchesKey,
	truncateToWidth,
	visibleWidth,
	type Component,
} from "@earendil-works/pi-tui";

import {
	composeContextBlock,
	composeContextDump,
	isScannableName,
	parseContextFile,
	placeAfterGlobalAgents,
	selectContextFiles,
	type ContextFileEntry,
} from "./context-files.js";
import { isJsonObject, readSettings, writeSettings, type JsonObject } from "./settings-store.js";
import { deviceName } from "./tool-manager-usage.js";

const AGENT_DIR = path.join(os.homedir(), ".pi", "agent");
const SETTINGS_PATH = path.join(AGENT_DIR, "settings.json");
const DEFAULT_CONTEXT_DIR = "context";

interface ExtraFile {
	/** 相对 `context/` 的路径，如 `host/kf.md`；注入时的段标题，`/extra-files` 列表再加上目录名。 */
	relativePath: string;
	content: string;
	/** 命中的主机列表；null = 不按设备过滤。写进 `context` 转储的来源表。 */
	hosts: string[] | null;
	/** frontmatter 的 description，只给人和模型维护时看，不注入。 */
	description: string | null;
}

interface ContextSnapshot {
	files: ExtraFile[];
	/** 坏 frontmatter、点名了却不存在的文件。 */
	warnings: string[];
	dir: string;
	/** `project`、`host` 之外的子目录名，只用来提示放错位置。 */
	ignoredDirs: string[];
	/** `context/project/` 下所有可用文件名，`/extra-files load` 的候选。 */
	projectStems: string[];
}
function extraContext(raw: JsonObject | null): JsonObject | null {
	const value = raw?.extraContext;
	return isJsonObject(value) ? value : null;
}

/** 目录的显示写法：在 home 下缩成 `~/…`，否则用绝对路径，反斜杠统一成 `/`。 */
function contextLabel(dir: string): string {
	const slash = (value: string) => value.split(path.sep).join("/");
	const home = slash(os.homedir());
	const target = slash(dir);
	return target === home || target.startsWith(`${home}/`)
		? `~${target.slice(home.length)}`
		: target;
}
function contextDir(raw: JsonObject | null): string {
	const value = extraContext(raw)?.dir;
	const dir = typeof value === "string" && value.trim() !== "" ? value.trim() : DEFAULT_CONTEXT_DIR;
	if (dir.startsWith("~")) return path.join(os.homedir(), dir.slice(1));
	return path.resolve(AGENT_DIR, dir);
}

/** 当前项目点名的文件名（不带 `.md`）。 */
function projectLoad(cwd: string): string[] {
	const load = extraContext(readSettings(path.join(cwd, ".pi", "settings.json")))?.load;
	if (!Array.isArray(load)) return [];
	return load
		.filter((name): name is string => typeof name === "string")
		.map((name) => name.trim())
		.filter(Boolean);
}

const GROUP_DIRS = ["always", "project", "host"];

interface ContextLayout {
	names: string[];
	ignoredDirs: string[];
}

/** 扫描 `context/`：根目录文件 + `always/`、`project/`、`host/` 各一层；其它子目录记进 ignoredDirs。 */
function listContextFiles(dir: string): ContextLayout {
	const names: string[] = [];
	const ignoredDirs: string[] = [];

	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.isFile()) {
			if (isScannableName(entry.name)) names.push(entry.name);
			continue;
		}

		if (!entry.isDirectory() || entry.name.startsWith(".")) continue;

		if (!GROUP_DIRS.includes(entry.name)) {
			ignoredDirs.push(entry.name);
			continue;
		}

		for (const file of fs.readdirSync(path.join(dir, entry.name), { withFileTypes: true })) {
			if (file.isFile() && isScannableName(file.name)) names.push(`${entry.name}/${file.name}`);
		}
	}

	return { names, ignoredDirs };
}

function collect(cwd: string): ContextSnapshot {
	const settings = readSettings(SETTINGS_PATH);
	const dir = contextDir(settings);

	let layout: ContextLayout;
	try {
		layout = listContextFiles(dir);
	} catch {
		return {
			files: [],
			warnings: [`上下文目录不存在：${dir}`],
			ignoredDirs: [],
			projectStems: [],
			dir,
		};
	}

	const warnings: string[] = [];
	const entries: ContextFileEntry[] = [];

	for (const name of layout.names) {
		let raw: string;
		try {
			raw = fs.readFileSync(path.join(dir, name), "utf-8");
		} catch {
			warnings.push(`${name}: 读取失败`);
			continue;
		}

		const parsed = parseContextFile(name, raw);
		if (!parsed.ok) {
			warnings.push(parsed.warning);
			continue;
		}
		entries.push(parsed.entry);
	}

	const selected = selectContextFiles(entries, deviceName(), projectLoad(cwd));
	const files = selected.files.map((entry) => ({
		relativePath: entry.relativePath,
		content: entry.body,
		hosts: entry.hosts,
		description: entry.description,
	}));

	const projectStems = [
		...new Set(entries.filter((entry) => entry.group === "project").map((entry) => entry.stem)),
	].sort((left, right) => left.toLowerCase().localeCompare(right.toLowerCase()));

	return {
		files,
		warnings: [...warnings, ...selected.warnings],
		ignoredDirs: layout.ignoredDirs,
		projectStems,
		dir,
	};
}

/**
 * `context/project/` 文件复选框清单：空格切换、回车保存、Esc 取消。
 * 所有勾选在一次弹框内完成，按键只重绘清单，不重开对话框。
 */
class ProjectStemChecklist implements Component {
	private cursor = 0;
	private cachedLines: string[] | undefined;

	constructor(
		private readonly stems: readonly string[],
		private readonly checked: Set<string>,
		private readonly theme: Theme,
		private readonly done: (result: Set<string> | undefined) => void,
		private readonly requestRender: () => void,
	) {}

	private refresh(): void {
		this.cachedLines = undefined;
		this.requestRender();
	}

	render(width: number): string[] {
		if (this.cachedLines) return this.cachedLines;
		const renderWidth = Math.max(1, width);
		const lines: string[] = [];
		lines.push(this.theme.fg("border", "─".repeat(renderWidth)));
		lines.push(
			this.theme.fg("accent", truncateToWidth("这个项目要启用哪些上下文文件？", renderWidth)),
		);
		lines.push("");
		for (let i = 0; i < this.stems.length; i++) {
			const stem = this.stems[i];
			const checkbox = this.checked.has(stem) ? "[x]" : "[ ]";
			const cursorMark = i === this.cursor ? ">" : " ";
			const prefix = `${cursorMark} ${checkbox} `;
			const visibleStem = truncateToWidth(stem, Math.max(1, renderWidth - visibleWidth(prefix)));
			const label = this.theme.fg(this.checked.has(stem) ? "success" : "text", visibleStem);
			const pad = " ".repeat(
				Math.max(0, renderWidth - visibleWidth(prefix) - visibleWidth(visibleStem)),
			);
			const row = `${prefix}${label}${pad}`;
			lines.push(i === this.cursor ? this.theme.bg("selectedBg", row) : row);
		}
		lines.push("");
		lines.push(
			this.theme.fg(
				"dim",
				truncateToWidth(
					`↑↓ 移动 · 空格切换 · 回车保存 · Esc 取消（已选 ${this.checked.size} 项）`,
					renderWidth,
				),
			),
		);
		lines.push(this.theme.fg("border", "─".repeat(renderWidth)));
		this.cachedLines = lines;
		return lines;
	}

	handleInput(data: string): void {
		if (matchesKey(data, Key.up) || data === "k") {
			this.cursor = Math.max(0, this.cursor - 1);
			this.refresh();
		} else if (matchesKey(data, Key.down) || data === "j") {
			this.cursor = Math.min(this.stems.length - 1, this.cursor + 1);
			this.refresh();
		} else if (matchesKey(data, Key.space)) {
			const stem = this.stems[this.cursor];
			if (this.checked.has(stem)) this.checked.delete(stem);
			else this.checked.add(stem);
			this.refresh();
		} else if (matchesKey(data, Key.enter)) {
			this.done(new Set(this.checked));
		} else if (matchesKey(data, Key.escape)) {
			this.done(undefined);
		}
	}

	invalidate(): void {
		this.cachedLines = undefined;
	}
}

export default function extraAgentsFilesExtension(pi: ExtensionAPI) {
	let snapshot: ContextSnapshot = {
		files: [],
		warnings: [],
		ignoredDirs: [],
		projectStems: [],
		dir: "",
	};
	/** 本轮注入位置是否退回了前插；只给 `/extra-files show` 看。 */
	let placementWarning: string | undefined;

	const reload = (cwd: string) => {
		snapshot = collect(cwd);
	};

	pi.on("session_start", async (_event, ctx) => {
		reload(ctx.cwd);
	});

	pi.on("before_agent_start", async (event) => {
		if (snapshot.files.length === 0) return;

		const block = composeContextBlock(snapshot.files, contextLabel(snapshot.dir));
		const placed = placeAfterGlobalAgents(
			event.systemPrompt,
			block,
			path.join(AGENT_DIR, "AGENTS.md"),
		);
		placementWarning =
			placed === undefined
				? `没在提示词里找到全局 AGENTS.md（${path.join(AGENT_DIR, "AGENTS.md")}），已退回整份提示词最前面`
				: undefined;
		return { systemPrompt: placed ?? `${block}\n\n${event.systemPrompt}` };
	});

	pi.registerCommand("extra-files", {
		description: "查看/重载上下文文件，勾选当前项目启用的项目文件",
		getArgumentCompletions: (prefix: string) => {
			const subs = [
				{ label: "show", desc: "查看已加载与警告" },
				{ label: "context", desc: "把注入原文与来源写到 .tmp/context.md" },
				{ label: "load", desc: "勾选当前项目启用的文件（写 .pi/settings.json）" },
				{ label: "reload", desc: "重新扫描" },
			];
			const matched = subs.filter((sub) => sub.label.startsWith(prefix));
			return matched.length > 0
				? matched.map((sub) => ({ value: sub.label, label: sub.label, description: sub.desc }))
				: null;
		},
		handler: async (args: string, ctx: ExtensionCommandContext) => {
			const sub = args.trim().split(/\s+/)[0]?.toLowerCase() || "";

			if (sub === "reload") {
				reload(ctx.cwd);
				ctx.ui.notify(`[extra-files] 🔄 已重载（${snapshot.files.length} 个文件）`, "info");
				return;
			}
			if (sub === "load") {
				await cmdLoad(ctx);
				return;
			}
			if (sub === "context") {
				cmdContext(ctx);
				return;
			}
			cmdShow(ctx);
		},
	});

	function cmdShow(ctx: ExtensionCommandContext) {
		const warningLines = [...snapshot.warnings, ...(placementWarning ? [placementWarning] : [])];
		const warnings = warningLines.length ? `\n⚠️ ${warningLines.join("\n⚠️ ")}` : "";
		const level = warningLines.length ? "warning" : "info";
		const where = `目录: ${snapshot.dir}`;
		const ignored = snapshot.ignoredDirs.length
			? `\n忽略的目录: ${snapshot.ignoredDirs.join(", ")}（只扫描 always/、project/、host/）`
			: "";
		if (snapshot.files.length === 0) {
			ctx.ui.notify(`[extra-files] 当前未加载任何文件\n${where}${ignored}${warnings}`, level);
			return;
		}

		const prefix = path.basename(snapshot.dir);
		const list = snapshot.files
			.map(
				(file) =>
					`  • ${prefix}/${file.relativePath}${file.description ? ` — ${file.description}` : ""}`,
			)
			.join("\n");
		ctx.ui.notify(
			`[extra-files] 已加载 ${snapshot.files.length} 个:\n${list}\n${where}${ignored}${warnings}`,
			level,
		);
	}
	/** 把当前注入原文与来源写到 `<cwd>/.tmp/context.md`，供人工对照调试。 */
	function cmdContext(ctx: ExtensionCommandContext) {
		if (snapshot.files.length === 0) {
			ctx.ui.notify("[extra-files] 当前未加载任何文件，没有可写的内容", "warning");
			return;
		}

		const target = path.join(ctx.cwd, ".tmp", "context.md");
		const dump = composeContextDump({
			files: snapshot.files,
			dirLabel: contextLabel(snapshot.dir),
			cwd: ctx.cwd.split(path.sep).join("/"),
			device: deviceName(),
			load: projectLoad(ctx.cwd),
			warnings: snapshot.warnings,
			generatedAt: new Date().toISOString(),
		});

		try {
			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.writeFileSync(target, dump, "utf-8");
		} catch (error) {
			ctx.ui.notify(`[extra-files] ❌ 写入失败：${String(error)}`, "error");
			return;
		}

		ctx.ui.notify(`[extra-files] ✅ 已写入 ${target}（${snapshot.files.length} 个文件）`, "info");
	}

	async function saveProjectLoad(
		ctx: ExtensionCommandContext,
		projectSettingsPath: string,
		settings: JsonObject,
		load: string[],
	) {
		const base = settings.extraContext;
		if (isJsonObject(base)) {
			base.load = load;
		} else if (load.length > 0) {
			settings.extraContext = { load };
		} else if (Object.prototype.hasOwnProperty.call(settings, "extraContext")) {
			delete settings.extraContext;
		}

		if (!writeSettings(projectSettingsPath, settings)) {
			ctx.ui.notify(`[extra-files] ❌ 写入失败：${projectSettingsPath}`, "error");
			return;
		}
		reload(ctx.cwd);
		ctx.ui.notify(
			`[extra-files] ✅ 已保存项目点名表：${load.length > 0 ? load.join(", ") : "（空）"}\n  ${projectSettingsPath}`,
			"info",
		);
	}

	/** 让用户勾选 `context/project/` 下的文件并写回当前项目的 `extraContext.load`。 */
	async function cmdLoad(ctx: ExtensionCommandContext) {
		const projectSettingsPath = path.join(ctx.cwd, ".pi", "settings.json");

		if (snapshot.projectStems.length === 0) {
			ctx.ui.notify("[extra-files] context/project/ 下没有任何文件，没有可选的项目文件", "warning");
			return;
		}

		const settings = readSettings(projectSettingsPath);
		if (settings === null) {
			ctx.ui.notify(`[extra-files] ❌ 无法解析 ${projectSettingsPath}，请先修复再试`, "error");
			return;
		}

		const chosen = await ctx.ui.custom<Set<string> | undefined>(
			(tui, theme, _keybindings, done) => {
				const checked = new Set(projectLoad(ctx.cwd));
				return new ProjectStemChecklist(snapshot.projectStems, checked, theme, done, () =>
					tui.requestRender(),
				);
			},
		);

		if (chosen === undefined) {
			ctx.ui.notify("[extra-files] 已取消，未做任何修改", "info");
			return;
		}

		await saveProjectLoad(ctx, projectSettingsPath, settings, [...chosen].sort());
	}
}
