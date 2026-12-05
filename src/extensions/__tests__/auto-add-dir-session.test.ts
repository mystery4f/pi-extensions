/**
 * auto-add-dir — reminder state is scoped to the session file, not the process.
 *
 * Replays the sequence recorded in session 01a247c7 on 2026-12-05
 * (/tmp/auto-add-dir.log lines 55-57 and 68-70): keyword hit → reminder →
 * /reload → same keyword → reminder again, with zero add_directory calls in
 * between. The same directory must produce at most one
 * `auto-add-dir-reminder` per session file, and a successful add_directory
 * must also settle it.
 *
 * Run: node --import tsx --test src/extensions/__tests__/auto-add-dir-session.test.ts
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// The extension resolves its settings/log paths from the environment at import
// time, so the sandbox must be in place before the dynamic import below.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "pi-auto-add-dir-session-"));
const NOTES = path.join(ROOT, "notes");
const WORK = path.join(ROOT, "work");
const AGENT = path.join(ROOT, ".pi", "agent");
const TEMP = path.join(ROOT, "tmp");
for (const dir of [NOTES, WORK, AGENT, TEMP]) fs.mkdirSync(dir, { recursive: true });
process.env.HOME = ROOT;
process.env.USERPROFILE = ROOT;
process.env.TEMP = TEMP;
process.env.TMP = TEMP;
fs.writeFileSync(
	path.join(AGENT, "settings.json"),
	JSON.stringify({
		autoAddDir: {
			rules: [{ dir: NOTES, description: "Notes vault", keywords: ["obsidian"] }],
		},
	}),
);

const {
	default: autoAddDir,
	readHandledDirs,
	STATE_CUSTOM_TYPE,
} = await import("../auto-add-dir.ts");

interface Entry {
	type: string;
	customType?: string;
	data?: unknown;
	content?: unknown;
}

interface Harness {
	/** The session branch shared by every runtime of one session file. */
	branch: Entry[];
	fire: (event: string, payload: unknown) => Promise<void>;
	reminderCount: () => number;
	stateEntries: () => Entry[];
}

const KEYWORD = { source: "user", text: "obsidian" };

/** Boot one extension runtime bound to `branch`, as a reload would. */
function boot(branch: Entry[]): Harness {
	const handlers = new Map<string, Array<(event: any, ctx: any) => unknown>>();
	const harness: Harness = {
		branch,
		fire: async (event, payload) => {
			for (const handler of handlers.get(event) ?? []) {
				await handler(payload, {
					cwd: WORK,
					ui: { notify() {} },
					sessionManager: { getBranch: () => harness.branch },
				});
			}
		},
		reminderCount: () =>
			harness.branch.filter(
				(entry) => entry.type === "custom_message" && entry.customType === "auto-add-dir-reminder",
			).length,
		stateEntries: () =>
			harness.branch.filter(
				(entry) => entry.type === "custom" && entry.customType === "auto-add-dir:state",
			),
	};
	const pi = {
		on(event: string, handler: (event: any, ctx: any) => unknown) {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
		sendMessage(message: { customType: string; content: string }) {
			// pi writes a custom message into the session file right away.
			harness.branch.push({
				type: "custom_message",
				customType: message.customType,
				content: message.content,
			});
		},
		appendEntry(customType: string, data?: unknown) {
			harness.branch.push({ type: "custom", customType, data });
		},
		registerCommand() {},
		registerMessageRenderer() {},
	} as unknown as ExtensionAPI;
	autoAddDir(pi);
	return harness;
}

describe("auto-add-dir session state", () => {
	test("one reminder per directory across a reload (recorded sequence)", async () => {
		const branch: Entry[] = [];
		const first = boot(branch);
		await first.fire("session_start", { reason: "startup" });
		await first.fire("input", KEYWORD);
		assert.equal(first.reminderCount(), 1);

		// /reload rebinds the extension runtime; the session file is unchanged.
		const second = boot(branch);
		await second.fire("session_start", { reason: "reload" });
		await second.fire("input", KEYWORD);
		assert.equal(second.reminderCount(), 1);
	});

	test("a successful add_directory settles the directory for later runtimes", async () => {
		const branch: Entry[] = [];
		const first = boot(branch);
		await first.fire("session_start", { reason: "startup" });
		await first.fire("tool_result", {
			toolName: "add_directory",
			isError: false,
			details: { directory: NOTES },
		});
		const state = first.stateEntries().at(-1);
		assert.deepEqual((state?.data as { dirs?: string[] })?.dirs, [NOTES]);

		const second = boot(branch);
		await second.fire("session_start", { reason: "reload" });
		await second.fire("input", KEYWORD);
		assert.equal(second.reminderCount(), 0);
	});

	test("a failed add_directory is not recorded", async () => {
		const h = boot([]);
		await h.fire("session_start", { reason: "startup" });
		await h.fire("tool_result", {
			toolName: "add_directory",
			isError: true,
			details: { directory: NOTES },
		});
		await h.fire("tool_result", {
			toolName: "add_directory",
			isError: false,
			details: {},
		});
		assert.equal(h.stateEntries().length, 0);
	});

	test("a new session reminds again; a fork keeps the copied state", async () => {
		const branch: Entry[] = [];
		const first = boot(branch);
		await first.fire("session_start", { reason: "startup" });
		await first.fire("input", KEYWORD);
		assert.equal(first.reminderCount(), 1);

		const forked = branch.map((entry) => ({ ...entry }));
		const forkRun = boot(forked);
		await forkRun.fire("session_start", { reason: "fork" });
		await forkRun.fire("input", KEYWORD);
		assert.equal(forkRun.reminderCount(), 1, "the copied reminder must not repeat");

		const fresh = boot([]);
		await fresh.fire("session_start", { reason: "new" });
		await fresh.fire("input", KEYWORD);
		assert.equal(fresh.reminderCount(), 1);
	});

	test("switching the tree back before the state re-enables the reminder", async () => {
		const branch: Entry[] = [];
		const h = boot(branch);
		await h.fire("session_start", { reason: "startup" });
		const cut = branch.length;
		await h.fire("input", KEYWORD);
		assert.equal(h.reminderCount(), 1);

		// /tree rewinds the branch to before the reminder; that context is gone.
		h.branch = branch.slice(0, cut);
		await h.fire("session_tree", {});
		await h.fire("input", KEYWORD);
		assert.equal(h.reminderCount(), 1);
	});

	test("state entries: the last snapshot wins and malformed data is ignored", () => {
		const state = (data: unknown) => ({ type: "custom", customType: STATE_CUSTOM_TYPE, data });
		assert.deepEqual(
			[...readHandledDirs([state({ dirs: [NOTES, WORK] }), state({ dirs: [NOTES] })])],
			[NOTES],
		);
		assert.equal(readHandledDirs([state({ dirs: [NOTES] }), state({ dirs: "nope" })]).size, 1);
		assert.equal(readHandledDirs([state({ dirs: [NOTES] }), state({ dirs: [] })]).size, 0);
	});
});
