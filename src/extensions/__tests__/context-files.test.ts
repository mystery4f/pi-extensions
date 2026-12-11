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
	insertAfterProjectContext,
	isScannableName,
	parseContextFile,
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
		for (const name of ["kf.md", "Java.MD", "01-habits.md"]) assert.equal(isScannableName(name), true, name);
	});

	test("skips Syncthing conflict copies and temp files", () => {
		for (const name of ["kf.sync-conflict-20261209-101010-ABCDE.md", "KF.SYNC-CONFLICT-x.md", "~syncthing~kf.md"]) {
			assert.equal(isScannableName(name), false, name);
		}
	});

	test("skips hidden files and everything that is not markdown", () => {
		for (const name of [".hidden.md", "notes.txt", "kf.md.bak", "md"]) assert.equal(isScannableName(name), false, name);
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
		const parsed = parseContextFile("host/kf.md", "---\nhosts: [desktop-3ubepm3, mcr-arch]\n---\n\n正文\n");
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
		const parsed = parseContextFile("host/kf.md", '---\n# 注释\nhosts: ["desktop-3ubepm3"]\ntitle: 随便\n---\n正文\n');
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.deepEqual(parsed.entry.hosts, ["desktop-3ubepm3"]);
	});

	test("keeps a quoted description out of the injected body", () => {
		const parsed = parseContextFile("project/java.md", '---\ndescription: "Java 约定"\n---\n正文\n');
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.equal(parsed.entry.description, "Java 约定");
		assert.equal(parsed.entry.body, "正文");
	});

	test("a description without double quotes skips the whole file", () => {
		const parsed = parseContextFile("project/java.md", '---\ndescription: Java 约定\n---\n正文\n');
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
			[entry("host/kg.md", { hosts: ["pc"] }), entry("project/jz.md"), entry("b.md"), entry("always/A.md")],
			"pc",
			["jz"],
		).files;
		assert.deepEqual(
			picked.map((e) => e.relativePath),
			["always/A.md", "b.md", "project/jz.md", "host/kg.md"],
		);
	});

	test("the host gate wins over the project list", () => {
		const picked = selectContextFiles([entry("host/kf.md", { hosts: ["desktop-3ubepm3"] })], "mcr-arch", ["kf"]).files;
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
		assert.equal(block, '<extra-context dir="~/.pi/agent/context">\n\n# host/kf.md\n\nKF\n\n# project/java.md\n\nJava\n\n</extra-context>');
	});
});

describe("insertAfterProjectContext", () => {
	test("inserts the block right after the global agent AGENTS.md block", () => {
		const prompt = [
			"before",
			"<project_context>",
			'<project_instructions path="C:/Users/Administrator/.pi/agent/AGENTS.md">',
			"global",
			"</project_instructions>",
			'<project_instructions path="C:/repo/AGENTS.md">',
			"repo",
			"</project_instructions>",
			"</project_context>",
			"after",
		].join("\n");
		const expected = [
			"before",
			"<project_context>",
			'<project_instructions path="C:/Users/Administrator/.pi/agent/AGENTS.md">',
			"global",
			"</project_instructions>",
			"<extra-context/>",
			'<project_instructions path="C:/repo/AGENTS.md">',
			"repo",
			"</project_instructions>",
			"</project_context>",
			"after",
		].join("\n");
		assert.equal(insertAfterProjectContext(prompt, "<extra-context/>"), expected);
	});

	test("falls back to the end of project_context when the global file is absent", () => {
		const prompt = "before\n<project_context>\n<project_instructions path=\"x\">rules</project_instructions>\n</project_context>\nafter";
		assert.equal(
			insertAfterProjectContext(prompt, "<extra-context/>"),
			'before\n<project_context>\n<project_instructions path="x">rules</project_instructions>\n</project_context>\n<extra-context/>\nafter',
		);
	});

	test("appends when there is no project_context section", () => {
		assert.equal(insertAfterProjectContext("base", "<extra-context/>"), "base\n<extra-context/>");
	});
});

describe("composeContextDump", () => {
	test("starts with the injected block, then the source table and warnings", () => {
		const dump = composeContextDump({
			files: [
				{ relativePath: "host/kf.md", content: "KF", hosts: ["desktop-3ubepm3"], description: "KF 规则" },
				{ relativePath: "project/java.md", content: "Java", hosts: null, description: null },
			],
			dirLabel: "~/.pi/agent/context",
			cwd: "D:/code/p",
			device: "desktop-3ubepm3",
			load: ["java"],
			warnings: [],
			generatedAt: "2026-12-09T00:00:00.000Z",
		});
		assert.match(dump, /^# extra-files context\n\n生成时间: 2026-12-09T00:00:00.000Z\ncwd: D:\/code\/p\ndevice: desktop-3ubepm3\n/);
		assert.match(dump, /\n点名表: \[java\]\n\n## 注入原文\n\n<extra-context dir="~\/.pi\/agent\/context">\n\n# host\/kf\.md\n/);
		assert.match(dump, /\| host\/kf\.md \| KF 规则 \| ~\/.pi\/agent\/context\/host\/kf\.md \| hosts: \[desktop-3ubepm3\] \|/);
		assert.match(dump, /\| project\/java\.md \|  \| ~\/.pi\/agent\/context\/project\/java\.md \| load: java \|/);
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
