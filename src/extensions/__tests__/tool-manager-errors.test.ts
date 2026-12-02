/**
 * tool-manager-errors — contract tests for the failure-signature files.
 *
 * Run: node --test src/extensions/__tests__/tool-manager-errors.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
	clearErrors,
	createErrorRecorder,
	errorKey,
	errorRows,
	errorsFile,
	extractErrorText,
	formatErrorTable,
	listErrorFiles,
	mergeErrorFiles,
	normalizeErrorSignature,
	readErrorRows,
	sampleErrorText,
} from "../tool-manager-errors.ts";

function tempDir(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "tool-manager-errors-"));
}

function writeFile(dir: string, name: string, lines: unknown[]): string {
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, name);
	fs.writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n") + "\n", "utf8");
	return file;
}

describe("normalizeErrorSignature", () => {
	test("folds windows and posix paths, urls, uuids, hex and long numbers", () => {
		assert.equal(
			normalizeErrorSignature("ENOENT: no such file or directory, open 'C:\\Users\\me\\notes.txt'"),
			"ENOENT: no such file or directory, open '<path>'",
		);
		assert.equal(
			normalizeErrorSignature("cannot open '/home/me/notes.txt'"),
			"cannot open '<path>'",
		);
		assert.equal(
			normalizeErrorSignature("fetch failed for https://x.test/a/b"),
			"fetch failed for <url>",
		);
		assert.equal(
			normalizeErrorSignature("trace 550e8400-e29b-41d4-a716-446655440000 aborted"),
			"trace <uuid> aborted",
		);
		assert.equal(normalizeErrorSignature("bad pointer 0xdeadbeef"), "bad pointer <hex>");
		assert.equal(normalizeErrorSignature("killed pid 123456"), "killed pid <n>");
	});

	test("keeps short numbers such as exit codes", () => {
		assert.equal(
			normalizeErrorSignature("Process exited with code 127"),
			"Process exited with code 127",
		);
		assert.equal(
			normalizeErrorSignature("Process exited with code 1"),
			"Process exited with code 1",
		);
	});

	test("strips ANSI, uses the first non-blank line and collapses whitespace", () => {
		assert.equal(normalizeErrorSignature("\n\x1b[31mError\x1b[0m:  boom\nat frame"), "Error: boom");
	});

	test("caps the signature and names an empty message", () => {
		assert.equal(normalizeErrorSignature("a".repeat(400)).length, 160);
		assert.equal(normalizeErrorSignature(" \n\t\n"), "<empty>");
	});
});

describe("sampleErrorText", () => {
	test("keeps the first line un-folded, capped at 300 characters", () => {
		assert.equal(
			sampleErrorText("ENOENT: open 'C:\\a.txt'\nsecond line"),
			"ENOENT: open 'C:\\a.txt'",
		);
		assert.equal(sampleErrorText("\x1b[31mboom\x1b[0m"), "boom");
		assert.equal(sampleErrorText("b".repeat(400)).length, 300);
	});
});

describe("extractErrorText", () => {
	test("reads plain strings, content blocks, a message field and JSON fallbacks", () => {
		assert.equal(extractErrorText("plain"), "plain");
		assert.equal(
			extractErrorText({
				content: [
					{ type: "text", text: "first" },
					{ type: "text", text: "second" },
				],
			}),
			"first\nsecond",
		);
		assert.equal(extractErrorText({ message: "boom" }), "boom");
		assert.equal(extractErrorText({ code: 7 }), '{"code":7}');
		assert.equal(extractErrorText(null), "");
	});
});

describe("createErrorRecorder", () => {
	test("aggregates one line per signature and appends again on the next flush", () => {
		const dir = tempDir();
		const clock = () => new Date("2026-12-01T08:00:00.000Z");
		const recorder = createErrorRecorder({ device: "pc", dir, clock });

		recorder.record("bash", "ENOENT: open 'C:\\a.txt'");
		recorder.record("bash", "ENOENT: open 'C:\\b.txt'");
		recorder.record("read", "[E_BAD_SHAPE] Read request field offset");
		assert.equal(recorder.pendingCount(), 2);

		recorder.flush();
		assert.equal(recorder.pendingCount(), 0);
		const lines = fs
			.readFileSync(errorsFile("pc", dir), "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		assert.equal(lines.length, 2);
		assert.deepEqual(lines[0], {
			v: 1,
			ts: "2026-12-01T08:00:00.000Z",
			device: "pc",
			tool: "bash",
			sig: "ENOENT: open '<path>'",
			sample: "ENOENT: open 'C:\\b.txt'",
			count: 2,
		});

		recorder.record("bash", "ENOENT: open 'C:\\c.txt'");
		recorder.flush();
		assert.equal(fs.readFileSync(errorsFile("pc", dir), "utf8").trim().split("\n").length, 3);
	});

	test("flush with nothing pending leaves no file behind", () => {
		const dir = tempDir();
		createErrorRecorder({ device: "pc", dir }).flush();
		assert.deepEqual(listErrorFiles(dir), []);
	});
});

describe("mergeErrorFiles", () => {
	test("sums counts per signature and keeps the newest sample", () => {
		const dir = tempDir();
		writeFile(dir, "errors-a.jsonl", [
			{
				v: 1,
				ts: "2026-11-01T10:00:00.000Z",
				device: "a",
				tool: "bash",
				sig: "boom",
				sample: "old",
				count: 2,
			},
			{ v: 1, ts: "2026-11-01T10:00:00.000Z", device: "a", tool: "bash", count: 9 },
		]);
		writeFile(dir, "errors-b.jsonl", [
			{
				v: 1,
				ts: "2026-12-01T10:00:00.000Z",
				device: "b",
				tool: "bash",
				sig: "boom",
				sample: "new",
				count: 3,
			},
		]);
		const errors = mergeErrorFiles(listErrorFiles(dir));
		assert.deepEqual(errors.get(errorKey("bash", "boom")), {
			count: 5,
			firstSeen: "2026-11-01T10:00:00.000Z",
			lastSeen: "2026-12-01T10:00:00.000Z",
			sample: "new",
		});
		assert.equal(errors.size, 1);
	});

	test("ignores lines missing a tool or signature, and non-positive counts", () => {
		const dir = tempDir();
		writeFile(dir, "errors-a.jsonl", [
			{ tool: "", sig: "x", count: 1 },
			{ tool: "bash", sig: "", count: 1 },
			{ tool: "bash", sig: "y", count: 0 },
			{ tool: "bash", sig: "z", count: 4 },
		]);
		const errors = mergeErrorFiles(listErrorFiles(dir));
		assert.equal(errors.size, 1);
		assert.equal(errors.get(errorKey("bash", "z"))?.count, 4);
	});
});

describe("errorRows", () => {
	test("orders by count desc, then tool and signature", () => {
		const rows = errorRows(
			new Map([
				[errorKey("read", "b"), { count: 2, sample: "" }],
				[errorKey("bash", "z"), { count: 9, sample: "" }],
				[errorKey("bash", "a"), { count: 2, sample: "" }],
			]),
		);
		assert.deepEqual(
			rows.map((row) => `${row.tool}:${row.sig}:${row.count}`),
			["bash:z:9", "bash:a:2", "read:b:2"],
		);
	});
});

describe("clearErrors", () => {
	test("removes only this device's file unless all is requested", () => {
		const dir = tempDir();
		writeFile(dir, "errors-pc.jsonl", [{ tool: "bash", sig: "x", count: 1 }]);
		writeFile(dir, "errors-laptop.jsonl", [{ tool: "read", sig: "y", count: 1 }]);

		assert.equal(clearErrors("pc", dir), 1);
		assert.deepEqual(
			listErrorFiles(dir).map((file) => path.basename(file)),
			["errors-laptop.jsonl"],
		);
		assert.equal(clearErrors("pc", dir, true), 1);
		assert.deepEqual(listErrorFiles(dir), []);
	});
});

describe("formatErrorTable", () => {
	test("prints the ranking with totals and an empty-state line", () => {
		const dir = tempDir();
		writeFile(dir, "errors-pc.jsonl", [
			{ ts: "2026-12-01T00:00:00.000Z", tool: "bash", sig: "exit code 127", count: 6 },
			{ ts: "2026-12-01T00:00:00.000Z", tool: "read", sig: "bad offset", count: 2 },
		]);
		const text = formatErrorTable(readErrorRows(dir)).join("\n");
		assert.match(text, /2 类问题，累计 8 次失败/);
		assert.ok(text.indexOf("bash") < text.indexOf("read"));
		assert.match(text, /合计\s+8/);
		assert.match(formatErrorTable([]).join("\n"), /暂无失败记录/);
	});
});
