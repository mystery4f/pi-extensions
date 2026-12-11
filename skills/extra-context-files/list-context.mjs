#!/usr/bin/env node
// List every Pi context file with its gate and description.
// Shows what exists before adding one, so a new file does not duplicate a topic.
//
//   node list-context.mjs                 table for this machine
//   node list-context.mjs --missing       only files without a description
//   node list-context.mjs --json          machine-readable
//   node list-context.mjs --dir <path>    scan another context directory

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";

const GROUPS = ["always", "project", "host"];

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name) => {
	const index = argv.indexOf(name);
	return index >= 0 ? argv[index + 1] : null;
};

const asJson = flag("--json");
const onlyMissing = flag("--missing");

const AGENT_DIR = join(homedir(), ".pi", "agent");

/** The context directory: `--dir`, else `extraContext.dir` from settings, else `context`. */
function contextDir() {
	const explicit = option("--dir");
	if (explicit) return explicit;
	try {
		const settings = JSON.parse(readFileSync(join(AGENT_DIR, "settings.json"), "utf8"));
		const dir = settings?.extraContext?.dir;
		if (typeof dir === "string" && dir.trim() !== "") {
			return dir.startsWith("~") ? join(homedir(), dir.slice(1)) : join(AGENT_DIR, dir);
		}
	} catch {
		// unreadable settings fall through to the default
	}
	return join(AGENT_DIR, "context");
}

/** Same scan rules as the extension: `.md` only, no hidden, no Syncthing leftovers. */
function scannable(name) {
	if (!name.toLowerCase().endsWith(".md")) return false;
	if (name.startsWith(".")) return false;
	const lower = name.toLowerCase();
	return !lower.includes(".sync-conflict") && !lower.startsWith("~syncthing~");
}

function walk(dir) {
	const out = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			// Only the three group directories are scanned; any other subdirectory is ignored by the loader too.
			if (!GROUPS.includes(entry)) continue;
			for (const child of readdirSync(full)) {
				if (scannable(child)) out.push(join(full, child));
			}
			continue;
		}
		if (scannable(entry)) out.push(full);
	}
	return out;
}

/** Minimal frontmatter read: one `key: value` per line, `[a, b]` lists, quoted strings. */
function frontmatter(raw) {
	const result = { hosts: null, description: null, badHosts: false, badDescription: false };
	if (!raw.startsWith("---")) return result;
	const end = raw.indexOf("\n---", 3);
	if (end < 0) return result;
	for (const line of raw.slice(3, end).split(/\r?\n/)) {
		const text = line.trim();
		if (text === "" || text.startsWith("#")) continue;
		const colon = text.indexOf(":");
		if (colon < 0) continue;
		const key = text.slice(0, colon).trim();
		const value = text.slice(colon + 1).trim();
		if (key === "hosts") {
			const list = /^\[(.*)\]$/.exec(value);
			const parsed = list
				? list[1]
						.split(",")
						.map((item) => item.trim())
						.filter(Boolean)
				: [];
			if (parsed.length > 0) result.hosts = parsed;
			else result.badHosts = true;
		}
		if (key === "description") {
			const quoted = /^"([^"]*)"$/.exec(value);
			if (quoted) result.description = quoted[1];
			else result.badDescription = true;
		}
	}
	return result;
}

const root = contextDir();
if (!existsSync(root)) {
	console.error(`context directory not found: ${root}`);
	process.exit(1);
}

const files = walk(root)
	.map((full) => {
		const rel = relative(root, full).split(sep).join("/");
		const head = rel.split("/")[0];
		const group = rel.includes("/") && GROUPS.includes(head) ? head : "always";
		const fm = frontmatter(readFileSync(full, "utf8"));
		const stem = rel.split("/").pop().replace(/\.md$/i, "");
		const gate =
			group === "host"
				? `hosts: [${(fm.hosts ?? []).join(", ")}]`
				: group === "project"
					? `load: ${stem}`
					: "always";
		return {
			path: rel,
			group,
			stem,
			gate,
			hosts: fm.hosts,
			description: fm.description,
			badHosts: fm.badHosts,
			badDescription: fm.badDescription,
		};
	})
	.sort((left, right) => left.path.localeCompare(right.path));

const rows = onlyMissing ? files.filter((file) => !file.description) : files;

if (asJson) {
	console.log(JSON.stringify({ dir: root, files: rows }, null, 2));
	process.exit(0);
}

const width = Math.max(...rows.map((file) => file.path.length), "path".length);
console.log(`context directory: ${root}`);
console.log(`${rows.length} file(s)${onlyMissing ? " without a description" : ""}\n`);
for (const file of rows) {
	const notes = [];
	if (file.badHosts) notes.push("BAD hosts");
	if (file.group === "host" && file.hosts === null && !file.badHosts) notes.push("MISSING hosts");
	if (file.badDescription) notes.push("BAD description (not double-quoted)");
	else if (!file.description) notes.push("MISSING description");
	if (notes.length > 0) notes.push("whole file is skipped");
	const suffix = notes.length > 0 ? `  (${notes.join(", ")})` : "";
	console.log(
		`${file.path.padEnd(width)}  ${file.gate.padEnd(34)}  ${file.description ?? "-"}${suffix}`,
	);
}
