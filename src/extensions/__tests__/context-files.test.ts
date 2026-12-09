/**
 * context-files — 上下文文件的解析、扫描过滤与按门选择。
 *
 * Run: node --test src/extensions/__tests__/context-files.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { composeContextBlock, groupOf, isScannableName, parseContextFile, selectContextFiles, stemOf, type ContextFileEntry } from "../context-files.ts";

const entry = (relativePath: string, extra: Partial<ContextFileEntry> = {}): ContextFileEntry => {
	const segments = relativePath.split("/");
	const name = segments[segments.length - 1] ?? relativePath;
	return {
		relativePath,
		group: groupOf(relativePath) ?? "always",
		stem: stemOf(name),
		body: `body of ${relativePath}`,
		hosts: null,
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
	test("wraps every section between region markers; headings are relative to context/", () => {
		const block = composeContextBlock(
			[
				{ relativePath: "host/kf.md", content: "KF" },
				{ relativePath: "project/java.md", content: "Java" },
			],
			"~/.pi/agent/context",
		);
		assert.equal(block, "//region ~/.pi/agent/context\n# host/kf.md\n\nKF\n# project/java.md\n\nJava\n//endregion");
	});
});
