/**
 * context-files — 上下文文件的解析、扫描过滤与按门选择。
 *
 * Run: node --test src/extensions/__tests__/context-files.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
	composeContextBlock,
	composeContextDump,
	groupOf,
	isScannableName,
	parseContextFile,
	placeAfterGlobalAgents,
	selectContextFiles,
	stemOf,
	type ContextFileEntry,
} from "../context-files.ts";

const entry = (relativePath: string, extra: Partial<ContextFileEntry> = {}): ContextFileEntry => {
	const segments = relativePath.split("/");
	const name = segments[segments.length - 1] ?? relativePath;
	return {
		relativePath,
		group: groupOf(relativePath) ?? "always",
		stem: stemOf(name),
		body: `body of ${relativePath}`,
		hosts: null,
		description: null,
		...extra,
	};
};

describe("isScannableName", () => {
	test("accepts plain markdown files", () => {
		for (const name of ["kf.md", "Java.MD", "01-habits.md"])
			assert.equal(isScannableName(name), true, name);
	});

	test("skips Syncthing conflict copies and temp files", () => {
		for (const name of [
			"kf.sync-conflict-20261209-101010-ABCDE.md",
			"KF.SYNC-CONFLICT-x.md",
			"~syncthing~kf.md",
		]) {
			assert.equal(isScannableName(name), false, name);
		}
	});

	test("skips hidden files and everything that is not markdown", () => {
		for (const name of [".hidden.md", "notes.txt", "kf.md.bak", "md"])
			assert.equal(isScannableName(name), false, name);
	});
});

describe("stemOf", () => {
	test("drops exactly the .md suffix", () => {
		assert.equal(stemOf("java.md"), "java");
		assert.equal(stemOf("Java.MD"), "Java");
		assert.equal(stemOf("a.md.md"), "a.md");
	});
});

describe("groupOf", () => {
	test("the directory decides the gate", () => {
		assert.equal(groupOf("plain.md"), "always");
		assert.equal(groupOf("always/kf.md"), "always");
		assert.equal(groupOf("project/java.md"), "project");
		assert.equal(groupOf("host/kf.md"), "host");
	});

	test("group directory names are case-insensitive; unknown or nested directories are not scanned", () => {
		assert.equal(groupOf("PROJECT/java.md"), "project");
		assert.equal(groupOf("notes/kf.md"), null);
		assert.equal(groupOf("project/deep/java.md"), null);
	});
});

describe("parseContextFile", () => {
	test("a file in always/ needs no frontmatter at all", () => {
		const parsed = parseContextFile("always/plain.md", "# 标题\n\n正文\n");
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.deepEqual(parsed.entry, {
			relativePath: "always/plain.md",
			group: "always",
			stem: "plain",
			body: "# 标题\n\n正文",
			hosts: null,
			description: null,
		});
	});

	test("strips frontmatter from the injected body and reads the host gate", () => {
		const parsed = parseContextFile(
			"host/kf.md",
			"---\nhosts: [desktop-3ubepm3, mcr-arch]\n---\n\n正文\n",
		);
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.equal(parsed.entry.body, "正文");
		assert.deepEqual(parsed.entry.hosts, ["desktop-3ubepm3", "mcr-arch"]);
	});

	test("a file in project/ needs no gate of its own", () => {
		const parsed = parseContextFile("project/java.md", "正文\n");
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.equal(parsed.entry.group, "project");
		assert.equal(parsed.entry.hosts, null);
	});

	test("the retired project: true key is ignored, not rejected", () => {
		const parsed = parseContextFile("project/java.md", "---\nproject: true\n---\n正文\n");
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.equal(parsed.entry.body, "正文");
		assert.equal(parsed.entry.hosts, null);
	});

	test("a file in host/ without hosts is skipped", () => {
		const parsed = parseContextFile("host/kf.md", "只有正文，没有 hosts\n");
		assert.equal(parsed.ok, false);
		if (parsed.ok) return;
		assert.match(parsed.warning, /必须写 hosts/);
	});

	test("a file under an unknown directory is skipped", () => {
		const parsed = parseContextFile("notes/kf.md", "正文\n");
		assert.equal(parsed.ok, false);
		if (parsed.ok) return;
		assert.match(parsed.warning, /不认识的子目录/);
	});

	test("accepts quoted list items, comments and ignores unknown keys", () => {
		const parsed = parseContextFile(
			"host/kf.md",
			'---\n# 注释\nhosts: ["desktop-3ubepm3"]\ntitle: 随便\n---\n正文\n',
		);
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.deepEqual(parsed.entry.hosts, ["desktop-3ubepm3"]);
	});

	test("keeps a quoted description out of the injected body", () => {
		const parsed = parseContextFile(
			"project/java.md",
			'---\ndescription: "Java 约定"\n---\n正文\n',
		);
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.equal(parsed.entry.description, "Java 约定");
		assert.equal(parsed.entry.body, "正文");
	});

	test("a description without double quotes skips the whole file", () => {
		const parsed = parseContextFile("project/java.md", "---\ndescription: Java 约定\n---\n正文\n");
		assert.equal(parsed.ok, false);
		if (parsed.ok) return;
		assert.match(parsed.warning, /description 必须是双引号字符串/);
	});

	test("a malformed gate skips the whole file, never guesses", () => {
		for (const [body, needle] of [
			["---\nhosts: desktop-3ubepm3\n---\n", "hosts"],
			["---\nhosts: []\n---\n", "hosts"],
			["---\n没有冒号的一行\n---\n", "无法解析"],
		] as const) {
			const parsed = parseContextFile("host/bad.md", body);
			assert.equal(parsed.ok, false, body);
			if (parsed.ok) return;
			assert.match(parsed.warning, new RegExp(needle));
		}
	});

	test("an unclosed or inline --- stays body text", () => {
		const parsed = parseContextFile("always/odd.md", "---\nhosts: [a]\n正文没有闭合\n");
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.equal(parsed.entry.hosts, null);
		assert.equal(parsed.entry.body, "---\nhosts: [a]\n正文没有闭合");
	});
});

describe("selectContextFiles", () => {
	test("orders always → project → host, each by file name case-insensitively", () => {
		const picked = selectContextFiles(
			[
				entry("host/kg.md", { hosts: ["pc"] }),
				entry("project/jz.md"),
				entry("b.md"),
				entry("always/A.md"),
			],
			"pc",
			["jz"],
		).files;
		assert.deepEqual(
			picked.map((e) => e.relativePath),
			["always/A.md", "b.md", "project/jz.md", "host/kg.md"],
		);
	});

	test("the host gate wins over the project list", () => {
		const picked = selectContextFiles(
			[entry("host/kf.md", { hosts: ["desktop-3ubepm3"] })],
			"mcr-arch",
			["kf"],
		).files;
		assert.deepEqual(picked, []);
	});

	test("a project file needs the project to name its stem; naming is case-insensitive", () => {
		const entries = [entry("project/java.md"), entry("project/jb.md"), entry("kf.md")];
		assert.deepEqual(
			selectContextFiles(entries, "pc", []).files.map((e) => e.stem),
			["kf"],
		);
		assert.deepEqual(
			selectContextFiles(entries, "pc", ["JAva"]).files.map((e) => e.stem),
			["kf", "java"],
		);
	});

	test("flags a name nobody provides", () => {
		const selection = selectContextFiles([entry("project/java.md")], "pc", ["java", "vetur"]);
		assert.deepEqual(selection.warnings, ["项目点名「vetur」找不到文件"]);
	});
});

describe("composeContextBlock", () => {
	test("wraps every section in an extra-context tag; headings are relative to context/", () => {
		const block = composeContextBlock(
			[
				{ relativePath: "host/kf.md", content: "KF" },
				{ relativePath: "project/java.md", content: "Java" },
			],
			"~/.pi/agent/context",
		);
		assert.equal(
			block,
			'<extra-context dir="~/.pi/agent/context">\n\n# host/kf.md\n\nKF\n\n# project/java.md\n\nJava\n\n</extra-context>',
		);
	});
});

describe("placeAfterGlobalAgents", () => {
	const globalPath = "/home/.pi/agent/AGENTS.md";
	const global =
		'<project_instructions path="/home/.pi/agent/AGENTS.md">\n## Language Rules\n</project_instructions>';
	const project =
		'<project_instructions path="/repo/AGENTS.md">\nrepo rules\n</project_instructions>';
	const pc = (inner: string): string =>
		`<project_context>\nProject-specific instructions and guidelines:\n\n${inner}\n</project_context>`;
	const block =
		'<extra-context dir="~/.pi/agent/context">\n\n# always/behavior.md\n\nBODY\n\n</extra-context>';

	test("moves the global AGENTS.md section to the front and puts the block right after it", () => {
		const prompt = `You are pi.\n\n<tools>TOOLS</tools>\n\n${pc(`${global}\n\n${project}`)}\n\n<skills>SKILLS</skills>`;
		const placed = placeAfterGlobalAgents(prompt, block, globalPath);
		assert.equal(
			placed,
			`${global}\n\n${block}\n\nYou are pi.\n\n<tools>TOOLS</tools>\n\n${pc(project)}\n\n<skills>SKILLS</skills>`,
		);
	});

	test("matches the exact path, not the first project_instructions", () => {
		const placed = placeAfterGlobalAgents(pc(`${project}\n\n${global}`), block, globalPath);
		assert.equal(placed, `${global}\n\n${block}\n\n${pc(project)}`);
	});

	test("returns undefined when the global section is missing", () => {
		assert.equal(placeAfterGlobalAgents(pc(project), block, globalPath), undefined);
		assert.equal(placeAfterGlobalAgents("", block, globalPath), undefined);
	});

	test("returns undefined when the open tag has no closing tag", () => {
		assert.equal(
			placeAfterGlobalAgents(
				'<project_instructions path="/home/.pi/agent/AGENTS.md">dangling',
				block,
				globalPath,
			),
			undefined,
		);
	});

	test("the separator left behind where the section was removed is collapsed to one blank line", () => {
		const placed = placeAfterGlobalAgents(`${global}\n\n${global}`, block, globalPath);
		assert.equal(placed, `${global}\n\n${block}\n\n\n\n${global}`);
	});
});
describe("composeContextDump", () => {
	test("starts with the injected block, then the source table and warnings", () => {
		const dump = composeContextDump({
			files: [
				{
					relativePath: "host/kf.md",
					content: "KF",
					hosts: ["desktop-3ubepm3"],
					description: "KF 规则",
				},
				{ relativePath: "project/java.md", content: "Java", hosts: null, description: null },
			],
			dirLabel: "~/.pi/agent/context",
			cwd: "D:/code/p",
			device: "desktop-3ubepm3",
			load: ["java"],
			warnings: [],
			generatedAt: "2026-12-09T00:00:00.000Z",
		});
		assert.match(
			dump,
			/^# extra-files context\n\n生成时间: 2026-12-09T00:00:00.000Z\ncwd: D:\/code\/p\ndevice: desktop-3ubepm3\n/,
		);
		assert.match(
			dump,
			/\n点名表: \[java\]\n\n## 注入原文\n\n<extra-context dir="~\/.pi\/agent\/context">\n\n# host\/kf\.md\n/,
		);
		assert.match(
			dump,
			/\| host\/kf\.md \| KF 规则 \| ~\/.pi\/agent\/context\/host\/kf\.md \| hosts: \[desktop-3ubepm3\] \|/,
		);
		assert.match(
			dump,
			/\| project\/java\.md \|  \| ~\/.pi\/agent\/context\/project\/java\.md \| load: java \|/,
		);
		assert.match(dump, /\n## 警告\n\n无\n$/);
	});

	test("lists warnings one per line when there are any", () => {
		const dump = composeContextDump({
			files: [{ relativePath: "host/kf.md", content: "KF", hosts: ["pc"], description: null }],
			dirLabel: "~/.pi/agent/context",
			cwd: "D:/code/p",
			device: "pc",
			load: [],
			warnings: ["项目点名「vetur」找不到文件"],
			generatedAt: "2026-12-09T00:00:00.000Z",
		});
		assert.match(dump, /\n## 警告\n\n- 项目点名「vetur」找不到文件\n$/);
	});
});
