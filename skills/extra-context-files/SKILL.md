---
name: extra-context-files
description: Add, edit or debug Pi's extra prompt context files — ~/.pi/agent/context/*.md, their frontmatter gates (hosts, project), the project-side extraContext.load list, the extraContext.dir key and /extra-files. Use when adding a rule file that must apply every session, gating one to a machine or a project, moving or renaming a context file, or working out why a context file is not loaded.
metadata:
  author: mystery4f
  version: "2.0"
created: 2026-12-05T16:30
updated: 2026-12-09T11:00
---

# Extra Context Files

Pi loads every scannable Markdown file in one directory into the system prompt. Each file describes itself in YAML frontmatter; settings.json only points at the directory. Implementation: `src/extensions/extra-agents-files.ts` (IO, command) and `src/extensions/context-files.ts` (parsing and gates).

## Where files live

- Directory: `~/.pi/agent/context/`, flat, no recursion.
- The path comes from global `~/.pi/agent/settings.json`: `"extraContext": { "dir": "context" }`, relative to `~/.pi/agent`, `~` allowed. Omitted means `context`.
- Only `.md` files, case-insensitive. Hidden files, Syncthing conflict copies (`*.sync-conflict*`) and Syncthing temp files (`~syncthing~*`) are never scanned.
- File names are free. The name without `.md` is the stem, and the stem is what a project names.

## Frontmatter

```markdown
---
hosts: [desktop-3ubepm3, mcr-arch]
project: true
---

正文…
```

- `hosts` — load only on these machines. Compared after the same normalization `deviceName()` applies (lowercase, unsafe characters become `-`); `PI_DEVICE_NAME` wins over the OS name. Omitted means every machine.
- `project` — `true` means load only when a project names the file; omitted means always load (still subject to `hosts`).
- A file with no frontmatter loads unconditionally: putting it in the directory is enough.
- Unsupported syntax: block lists, nested maps, multi-line values. A value must be a one-line `[a, b]` list or `true` / `false`. Unknown keys are ignored, so other tools may keep their own keys here.
- Frontmatter is stripped before injection. The body is what the model sees, under a `# context/<stem>.md` heading.
- A malformed gate (`hosts: pc` without brackets, `project: yes`) skips the whole file and shows up in `/extra-files` as a warning. It never blocks startup and is never guessed.

## Gate a file to a project

Project `.pi/settings.json`:

```json
{
  "extraContext": {
    "load": ["java", "jb"]
  }
}
```

- Values are stems, not file names: `java`, never `java.md`.
- Matching is case-insensitive. A name nobody provides is reported as a warning.
- The gates are independent: a named file still has to pass its `hosts` gate.

## Add or change a file

- Write `~/.pi/agent/context/<stem>.md` directly. Add frontmatter only when the file needs a gate.
- Or run `/extra-files add` in Pi: it asks for the stem, the `hosts` list and the project gate, then writes a skeleton. It refuses a stem that already exists or that could leave the directory.
- To change a gate, edit the frontmatter. To delete a rule, delete the file — no settings entry lists it, so nothing is left behind.
- To make a gated file load in one more project, add its stem to that project's `extraContext.load`; nothing in `~/.pi/agent` changes.
- Keep the file short and navigational: rules that must apply every session, no background essays, no secrets, tokens, private URLs or customer data.

## Inspect and troubleshoot

- `/extra-files` (or `/extra-files show`) lists what is loaded, the directory in use and every warning.
- `/extra-files reload` rescans; the extension also rescans on `session_start` and injects at `before_agent_start`, so an edited body takes effect on the next turn without a restart.
- File not loaded — check in this order: is it `.md` and not a conflict copy, is it in the directory `/extra-files` reports, does its frontmatter parse, does `hosts` match this machine, and if `project: true` does the project's `extraContext.load` name its stem.
- Nothing loads at all — check `extraContext.dir` in `~/.pi/agent/settings.json`; a wrong value points the scan at a directory that does not exist, which `/extra-files` reports.
- Two machines share `~/.pi` through Syncthing. Never write machine-specific data into `settings.json`; put it in a file's `hosts`. Conflict copies are ignored by the scanner, so delete them instead of editing them.
