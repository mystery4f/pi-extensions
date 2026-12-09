/**
 * context-files — 上下文文件的解析、扫描过滤与按门选择。
 *
 * Run: node --test src/extensions/__tests__/context-files.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { isScannableName, parseContextFile, selectContextFiles, stemOf, type ContextFileEntry } from "../context-files.ts";

const entry = (stem: string, extra: Partial<ContextFileEntry> = {}): ContextFileEntry => ({
	stem,
	body: `body of ${stem}`,
	hosts: null,
	projectOnly: false,
	...extra,
});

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

describe("parseContextFile", () => {
	test("a file without frontmatter loads unconditionally", () => {
		const parsed = parseContextFile("plain.md", "# 标题\n\n正文\n");
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.deepEqual(parsed.entry, { stem: "plain", body: "# 标题\n\n正文", hosts: null, projectOnly: false });
	});

	test("strips frontmatter from the injected body and reads both gates", () => {
		const parsed = parseContextFile(
			"kf.md",
			"---\nhosts: [desktop-3ubepm3, mcr-arch]\nproject: true\n---\n\n正文\n",
		);
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.equal(parsed.entry.body, "正文");
		assert.deepEqual(parsed.entry.hosts, ["desktop-3ubepm3", "mcr-arch"]);
		assert.equal(parsed.entry.projectOnly, true);
	});

	test("accepts quoted list items, comments and ignores unknown keys", () => {
		const parsed = parseContextFile("kf.md", '---\n# 注释\nhosts: ["desktop-3ubepm3"]\ntitle: 随便\n---\n正文\n');
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.deepEqual(parsed.entry.hosts, ["desktop-3ubepm3"]);
		assert.equal(parsed.entry.projectOnly, false);
	});

	test("a malformed gate skips the whole file, never guesses", () => {
		for (const [body, needle] of [
			["---\nhosts: desktop-3ubepm3\n---\n", "hosts"],
			["---\nhosts: []\n---\n", "hosts"],
			["---\nproject: yes\n---\n", "project"],
			["---\n没有冒号的一行\n---\n", "无法解析"],
		] as const) {
			const parsed = parseContextFile("bad.md", body);
			assert.equal(parsed.ok, false, body);
			if (parsed.ok) return;
			assert.match(parsed.warning, new RegExp(needle));
		}
	});

	test("an unclosed or inline --- stays body text", () => {
		const parsed = parseContextFile("odd.md", "---\nhosts: [a]\n正文没有闭合\n");
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;
		assert.equal(parsed.entry.hosts, null);
		assert.equal(parsed.entry.body, "---\nhosts: [a]\n正文没有闭合");
	});
});

describe("selectContextFiles", () => {
	test("orders by file name, case-insensitively", () => {
		const picked = selectContextFiles([entry("b"), entry("A"), entry("C")], "pc", []).files;
		assert.deepEqual(
			picked.map((e) => e.stem),
			["A", "b", "C"],
		);
	});

	test("hosts gate wins over the project list", () => {
		const picked = selectContextFiles([entry("kf", { hosts: ["desktop-3ubepm3"] })], "mcr-arch", ["kf"]).files;
		assert.deepEqual(picked, []);
	});

	test("project:true needs the project to name it; naming is case-insensitive", () => {
		const entries = [entry("java", { projectOnly: true }), entry("jb", { projectOnly: true }), entry("always")];
		assert.deepEqual(
			selectContextFiles(entries, "pc", []).files.map((e) => e.stem),
			["always"],
		);
		assert.deepEqual(
			selectContextFiles(entries, "pc", ["JAva"]).files.map((e) => e.stem),
			["always", "java"],
		);
	});

	test("names the project asked for but nobody provides", () => {
		const selection = selectContextFiles([entry("java")], "pc", ["java", "vetur"]);
		assert.deepEqual(selection.warnings, ["项目点名「vetur」找不到文件"]);
	});
});
