---
name: extra-context-files
description: Add, edit or debug Pi's extra prompt context files — ~/.pi/agent/context/ with its always/, project/ and host/ subdirectories, the host frontmatter gate, the project-side extraContext.load list, the extraContext.dir key and /extra-files. Use when adding a rule file that must apply every session, gating one to a machine or a project, moving or renaming a context file, or working out why a context file is not loaded.
metadata:
  author: mystery4f
  version: "3.1"
created: 2026-12-05T16:30
updated: 2026-12-09T14:28
---

# Extra Context Files

Pi loads Markdown files from one directory into the system prompt. The subdirectory a file sits in decides when it loads; `settings.json` only points at the directory, and a project only names the files it wants. Implementation: `src/extensions/extra-agents-files.ts` (IO, command) and `src/extensions/context-files.ts` (parsing and gates).

## Where files live

- Directory: `~/.pi/agent/context/`, from global `~/.pi/agent/settings.json`: `"extraContext": { "dir": "context" }`, relative to `~/.pi/agent`, `~` allowed. Omitted means `context`.
- Three subdirectories, exactly one level deep: `always/`, `project/`, `host/`. Any other subdirectory is skipped and listed by `/extra-files show`.
- Only `.md` files, case-insensitive. Hidden files, Syncthing conflict copies (`*.sync-conflict*`) and Syncthing temp files (`~syncthing~*`) are never scanned.
- File names are free. The name without `.md` is the stem, and the stem is exactly what a project lists in `extraContext.load`.

## The directory decides the gate

| Path | Loads when |
|---|---|
| `always/<stem>.md` | always — every machine, every project |
| `project/<stem>.md` | the project's `.pi/settings.json` lists `<stem>` |
| `host/<stem>.md` | frontmatter `hosts` matches this machine (required in this subdirectory) |

A stray `.md` directly under `context/` loads like `always/`; that is legacy layout compatibility, not a place to put new files.

## Frontmatter

```markdown
---
hosts: [desktop-3ubepm3, mcr-arch]
---

正文…
```

- `hosts` — load only on these machines. Compared after the same normalization `deviceName()` applies (lowercase, unsafe characters become `-`); `PI_DEVICE_NAME` wins over the OS name. Omitted means every machine; **required** under `host/`.
- `project: true` is retired and ignored — the `project/` subdirectory carries that gate now.
- Unsupported syntax: block lists, nested maps, multi-line values. A value must be a one-line `[a, b]` list. Unknown keys are ignored, so other tools may keep their own keys here.
- Frontmatter is stripped before injection. The whole set is appended as one block between `//region ~/.pi/agent/context` and `//endregion`; each file inside is a `# <relative path>` section — `# host/kf.md`, `# project/java.md`, `# always/<name>.md`.
- A malformed file — `hosts: pc` without brackets, or a `host/` file with no `hosts` — is skipped whole and shows up in `/extra-files` as a warning. It never blocks startup and is never guessed.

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

- Write the file into one of the three subdirectories. Add frontmatter only when it is a `host/` file (it needs `hosts`).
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
