/**
 * Extra Context Files Extension
 *
 * 上下文文件放 `~/.pi/agent/context/`（目录由全局 `settings.json` 的
 * `extraContext.dir` 指向，缺省 `context`），平铺不递归；只认 `.md`，
 * Syncthing 冲突副本（`.sync-conflict`）与临时文件（`~syncthing~`）跳过。
 *
 * 每个文件用 frontmatter 自述，正文才是注入的内容：
 *
 *   ---
 *   hosts: [desktop-3ubepm3]   # 只在这些设备加载；缺省任何设备
 *   project: true              # 只在项目点名时加载；缺省总是加载
 *   ---
 *
 * 没写 frontmatter = 放进目录就加载。frontmatter 写坏 = 整文件跳过并进警告列表。
 *
 * 项目点名：项目 `.pi/settings.json` 写 `"extraContext": { "load": ["java", "jb"] }`，
 * 名字是不带 `.md` 的文件名；点名了却不存在的文件进警告列表。
 *
 * 命令：
 *   /extra-files            → 查看当前加载了什么（含警告）
 *   /extra-files show       → 同上
 *   /extra-files add        → 在 context/ 生成一个带 frontmatter 骨架的空文件
 *   /extra-files reload     → 重新扫描
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

import { isScannableName, parseContextFile, selectContextFiles, type ContextFileEntry } from "./context-files.js";
import { isJsonObject, readSettings, type JsonObject } from "./settings-store.js";
import { deviceName } from "./tool-manager-usage.js";

const AGENT_DIR = path.join(os.homedir(), ".pi", "agent");
const SETTINGS_PATH = path.join(AGENT_DIR, "settings.json");
const DEFAULT_CONTEXT_DIR = "context";

interface ExtraFile {
	/** 相对 `~/.pi/agent` 的路径，作为注入段的标题。 */
	displayPath: string;
	content: string;
}

interface ContextSnapshot {
	files: ExtraFile[];
	/** 坏 frontmatter、点名了却不存在的文件。 */
	warnings: string[];
	dir: string;
}

function extraContext(raw: JsonObject | null): JsonObject | null {
	const value = raw?.extraContext;
	return isJsonObject(value) ? value : null;
}

/** 扫描目录：`settings.json` 的 `extraContext.dir`，相对 `~/.pi/agent`，支持 `~`。 */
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
	return load.filter((name): name is string => typeof name === "string").map((name) => name.trim()).filter(Boolean);
}

function collect(cwd: string): ContextSnapshot {
	const settings = readSettings(SETTINGS_PATH);
	const dir = contextDir(settings);

	let names: string[];
	try {
		names = fs
			.readdirSync(dir, { withFileTypes: true })
			.filter((entry) => entry.isFile())
			.map((entry) => entry.name);
	} catch {
		return { files: [], warnings: [`上下文目录不存在：${dir}`], dir };
	}

	const warnings: string[] = [];
	const entries: ContextFileEntry[] = [];

	for (const name of names.filter(isScannableName)) {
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
		displayPath: path.join(path.basename(dir), `${entry.stem}.md`).split(path.sep).join("/"),
		content: entry.body,
	}));

	return { files, warnings: [...warnings, ...selected.warnings], dir };
}

export default function extraAgentsFilesExtension(pi: ExtensionAPI) {
	let snapshot: ContextSnapshot = { files: [], warnings: [], dir: "" };

	const reload = (cwd: string) => {
		snapshot = collect(cwd);
	};

	pi.on("session_start", async (_event, ctx) => {
		reload(ctx.cwd);
	});

	pi.on("before_agent_start", async (event) => {
		if (snapshot.files.length === 0) return;

		const sections = snapshot.files.map((file) => `# ${file.displayPath}\n\n${file.content}`).join("\n");
		return { systemPrompt: event.systemPrompt + `\n${sections}` };
	});

	pi.registerCommand("extra-files", {
		description: "查看/重载上下文文件，或在 context/ 里生成骨架",
		getArgumentCompletions: (prefix: string) => {
			const subs = [
				{ label: "show", desc: "查看已加载与警告" },
				{ label: "add", desc: "生成骨架文件" },
				{ label: "reload", desc: "重新扫描" },
			];
			const matched = subs.filter((sub) => sub.label.startsWith(prefix));
			return matched.length > 0 ? matched.map((sub) => ({ value: sub.label, label: sub.label, description: sub.desc })) : null;
		},
		handler: async (args: string, ctx: ExtensionCommandContext) => {
			const sub = args.trim().split(/\s+/)[0]?.toLowerCase() || "";

			if (sub === "reload") {
				reload(ctx.cwd);
				ctx.ui.notify(`[extra-files] 🔄 已重载（${snapshot.files.length} 个文件）`, "info");
				return;
			}
			if (sub === "add") {
				await cmdAdd(ctx);
				return;
			}
			cmdShow(ctx);
		},
	});

	function cmdShow(ctx: ExtensionCommandContext) {
		const warnings = snapshot.warnings.length ? `\n⚠️ ${snapshot.warnings.join("\n⚠️ ")}` : "";
		const level = snapshot.warnings.length ? "warning" : "info";
		const where = `目录: ${snapshot.dir}`;

		if (snapshot.files.length === 0) {
			ctx.ui.notify(`[extra-files] 当前未加载任何文件\n${where}${warnings}`, level);
			return;
		}

		const list = snapshot.files.map((file) => `  • ${file.displayPath}`).join("\n");
		ctx.ui.notify(`[extra-files] 已加载 ${snapshot.files.length} 个:\n${list}\n${where}${warnings}`, level);
	}

	async function cmdAdd(ctx: ExtensionCommandContext) {
		const input = await ctx.ui.input("文件名（不带 .md）", "如 java");
		if (!input?.trim()) {
			ctx.ui.notify("[extra-files] 已取消", "info");
			return;
		}

		const name = input.trim().replace(/\.md$/i, "");
		if (name.includes("..") || /[\\/]/.test(name) || name.startsWith(".")) {
			ctx.ui.notify(`[extra-files] ❌ 文件名不合法：${name}`, "error");
			return;
		}

		const dir = contextDir(readSettings(SETTINGS_PATH));
		const target = path.join(dir, `${name}.md`);
		if (fs.existsSync(target)) {
			ctx.ui.notify(`[extra-files] ❌ 文件已存在：${target}`, "error");
			return;
		}

		const hosts = await ctx.ui.input("hosts（逗号分隔，留空=任何设备）", `当前设备: ${deviceName()}`);
		const gate = await ctx.ui.select("加载条件", ["总是加载", "仅项目点名时加载（project: true）"]);
		if (gate === undefined) {
			ctx.ui.notify("[extra-files] 已取消", "info");
			return;
		}

		const hostList = hosts?.split(/[,，]/).map((host) => host.trim()).filter(Boolean) ?? [];
		const keys = [];
		if (hostList.length > 0) keys.push(`hosts: [${hostList.join(", ")}]`);
		if (gate.startsWith("仅项目")) keys.push("project: true");
		const content = keys.length > 0 ? ["---", ...keys, "---", "", ""].join("\n") : "";

		try {
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(target, content, "utf-8");
		} catch (error) {
			ctx.ui.notify(`[extra-files] ❌ 写入失败：${String(error)}`, "error");
			return;
		}

		reload(ctx.cwd);
		ctx.ui.notify(`[extra-files] ✅ 已创建空文件，填正文后即可注入\n  ${target}`, "info");
	}
}
