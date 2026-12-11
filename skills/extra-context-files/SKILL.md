---
name: extra-context-files
description: "Add, edit or debug Pi context files — context/ with always/, project/, host/ gates, extraContext.dir and /extra-files. Use when a rule file must load every session."
metadata:
  author: mystery4f
  version: "3.4"
created: 2026-12-05T16:30
updated: 2026-12-11T21:40
---

# Extra Context Files

Pi loads Markdown files from one directory into the system prompt. The subdirectory a file sits in decides when it loads; `settings.json` only points at the directory, and a project only names the files it wants. Implementation: `src/extensions/extra-agents-files.ts` (IO, command) and `src/extensions/context-files.ts` (parsing and gates).

## Where files live

- Directory: `~/.pi/agent/context/`, from global `~/.pi/agent/settings.json`: `"extraContext": { "dir": "context" }`, relative to `~/.pi/agent`, `~` allowed. Omitted means `context`.
- Three subdirectories, exactly one level deep: `always/`, `project/`, `host/`. Any other subdirectory is skipped and listed by `/extra-files show`.
- Put a file in the narrowest gate that still covers everyone who needs it.
- Only `.md` files, case-insensitive. Hidden files, Syncthing conflict copies (`*.sync-conflict*`) and Syncthing temp files (`~syncthing~*`) are never scanned.
- File names are free. The name without `.md` is the stem, and the stem is exactly what a project lists in `extraContext.load`.

## The directory decides the gate

| Path | What belongs here | Loads when |
|---|---|---|
| `always/<stem>.md` | rules the model must follow in every session, in every project, on every machine | always |
| `project/<stem>.md` | stack or repo conventions that matter only inside the repositories that ask for them | the project's `.pi/settings.json` lists `<stem>` |
| `host/<stem>.md` | facts true only on named machines — paths, services, hardware, local quirks | frontmatter `hosts` matches this machine (required in this subdirectory) |

A stray `.md` directly under `context/` loads like `always/`; that is legacy layout compatibility, not a place to put new files.

## List what exists before adding

`skills/extra-context-files/list-context.mjs` prints every context file with its gate and description, so a new file does not duplicate an existing topic:

```bash
node ~/.pi/agent/git/github.com/mystery4f/pi-extensions/skills/extra-context-files/list-context.mjs
```

Run it before creating a file and again after editing one. `--missing` lists only files without a description, `--json` is for scripts, `--dir <path>` scans another directory. Files under `host/` without `hosts` and files without `description` are flagged in place.

## Frontmatter

```markdown
---
hosts: [desktop-3ubepm3, mcr-arch]
description: "Company KF environment rules"
---

正文…
```

- `hosts` — load only on these machines. Compared after the same normalization `deviceName()` applies (lowercase, unsafe characters become `-`); `PI_DEVICE_NAME` wins over the OS name. Omitted means every machine; **required** under `host/`.
- `description` — a double-quoted one-liner saying what the file is **for**. Never an inventory of what it currently contains: a list makes a later reader believe nothing else belongs there. Shown by `/extra-files show` and in the `context` dump; never injected.
- `project: true` is retired and ignored — the `project/` subdirectory carries that gate now.
- Unsupported syntax: block lists, nested maps, multi-line values. A value must be a one-line `[a, b]` list. Unknown keys are ignored, so other tools may keep their own keys here.
- Frontmatter is stripped before injection. The whole set is wrapped in `<extra-context dir="~/.pi/agent/context">` … `</extra-context>`; each file inside is a `# <relative path>` section — `# host/kf.md`, `# project/java.md`, `# always/<name>.md`.
- Placement: the global `~/.pi/agent/AGENTS.md` project-instructions block is moved to the very front of the system prompt and the `<extra-context>` block follows it; everything else keeps pi's native order. When that block cannot be found the extension falls back to putting the set at the very front and `/extra-files show` lists a warning. Every turn re-applies the same placement, so the prompt head is byte-identical across turns (`docs/adr/0007-extra-context-after-global-agents.md`).
- A malformed file — `hosts: pc` without brackets, `description` without double quotes, or a `host/` file with no `hosts` — is skipped whole and shows up in `/extra-files` as a warning. It never blocks startup and is never guessed.

## Gate a file to a project

Project `.pi/settings.json`:

```json
{
  "extraContext": {
    "load": ["java", "jetbrains"]
  }
}
```

- Values are stems of files in `project/`, without the directory and without `.md`. Matching is case-insensitive; a name nobody provides is reported as a warning.
- The gates are independent: a named `project/` file may still carry `hosts` and must match this machine.

## Add or change a file

- Write the file into one of the three subdirectories. Frontmatter is optional: `hosts` is required under `host/`, and `description` is worth adding everywhere (double-quoted, not injected).
- Start the body at `##`, never `#`: the injected block already heads each file with `# <relative path>`, so a body `#` produces a second top-level title.
- To change a gate, move the file into another subdirectory (or edit its `hosts` in `host/`). To delete a rule, delete the file — nothing lists it, so nothing is left behind.
- To make a project file load in one more project, run `/extra-files load` in that project: it lists every stem under `project/` and toggles which ones the project's `.pi/settings.json` `extraContext.load` names. You can also edit that file by hand; nothing in `~/.pi/agent` changes.
- Keep the file short and navigational: rules that must apply every session, no background essays, no secrets, tokens, private URLs or customer data.

## Inspect and troubleshoot

- `/extra-files` (or `/extra-files show`) lists what is loaded, the directory in use, ignored subdirectories and every warning.
- Scanning happens once at `session_start`; after editing a file run `/extra-files reload`. A running session keeps the snapshot it started with.
- File not loaded — check in this order: is it `.md` and not a conflict copy, is it in one of `always/`, `project/`, `host/`, does its frontmatter parse, for `host/` does `hosts` match this machine, and for `project/` does the project's `extraContext.load` name its stem.
- `/extra-files context` writes `<cwd>/.tmp/context.md`: the exact injected block first, then a source table (section heading, file path, which gate let it in) and every warning. Use it when `/extra-files` shows a file but you want to see what the model actually reads.
- Nothing loads at all — check `extraContext.dir` in `~/.pi/agent/settings.json`; a wrong value points the scan at a directory that does not exist, which `/extra-files` reports.
- Two machines share `~/.pi` through Syncthing. Never write machine-specific data into `settings.json`; put it in `hosts` inside `host/`. Conflict copies are ignored by the scanner, so delete them instead of editing them.
