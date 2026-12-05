---
name: extra-context-files
description: Configure Pi extra prompt context files — ~/.pi/agent/settings.json extraContext.files/includes/hostRules, per-machine AGENTS-*.md injection, tags, and /extra-files troubleshooting. Use when adding or debugging extra AGENTS context, host-specific prompts, prompt-context files, 额外提示词, 按机器加载提示词, extraContext, hostRules, AGENTS-*.md, or /extra-files.
metadata:
  author: mystery4f
  version: "1.0"
created: 2026-12-05T16:30
updated: 2026-12-05T16:30
---

# Extra Context Files

Pi can load extra Markdown files into the system prompt. This skill covers the `extra-agents-files` extension in this repository and the `extraContext` settings it reads.

## What gets loaded

- Global `~/.pi/agent/settings.json` → `extraContext.files`
- Per-machine `~/.pi/agent/AGENTS-<code>.md` selected by global `extraContext.hostRules`
- Project `.pi/settings.json` → `extraContext.files` and `extraContext.includes`

Load order is global files, then host files, then project files. The same path is loaded once.

## Global files with tags

```json
{
  "extraContext": {
    "files": [
      "AGENTS-general.md",
      { "path": "AGENTS-Java.md", "tags": ["Java"] },
      { "path": "AGENTS-frontend.md", "tags": ["frontend"] }
    ]
  }
}
```

- A plain string loads unconditionally.
- `{ "path": "...", "tags": [...] }` loads only when at least one tag is active.
- Paths are relative to `~/.pi/agent`.

Activate tags in the project's `.pi/settings.json`:

```json
{
  "extraContext": {
    "includes": ["Java", "JB"]
  }
}
```

Project files are declared under the project's own `extraContext.files`; they are not tag-filtered.

## Per-machine files

`hostRules` lives only in the global settings. It maps a normalized hostname to one or more device codes:

```json
{
  "extraContext": {
    "hostRules": [
      { "host": "desktop-3ubepm3", "codes": ["KF"] },
      { "host": "mcr-arch", "codes": ["Niri"] }
    ]
  }
}
```

- A code loads `~/.pi/agent/AGENTS-<code>.md`.
- Host matching lowercases and replaces unsafe characters with `-`, the same normalization as `deviceName()`.
- `PI_DEVICE_NAME` overrides the OS hostname when set.
- A host may carry several codes; a code may be used by several hosts.
- Codes may contain letters, digits, dots, underscores and hyphens, but not path separators or `..`.
- A missing `AGENTS-<code>.md` does not block startup; `/extra-files show` reports it as a warning.

Use host rules for machine-specific instructions that should not travel to every machine through a synced `AGENTS.md`.

## Add a new context file

- Decide whether the rule is global or machine-specific.
- Global: add a file entry under `extraContext.files`, with tags if it should load only for certain projects.
- Machine-specific: add a code to the matching `hostRules` entry and create `~/.pi/agent/AGENTS-<code>.md`.
- Keep the file short and navigational. Put durable facts in the knowledge base; put rules that must apply every session here.
- Never put secrets, tokens, private URLs or customer data in a context file.

Example machine-specific file:

```markdown
# Niri

- Keyboard shortcuts live in `~/.config/niri/dms/binds.kdl`.
- Validate with `niri validate -c ~/.config/niri/config.kdl`.
```

## Inspect and troubleshoot

- Run `/extra-files show` in Pi to list loaded, skipped and missing files.
- Run `/extra-files` with no argument to see the command help.
- File not loaded: check the path, whether its tags are in `includes`, and whether the setting is in the correct global or project file.
- Host file not loaded: run `uname -n` (or check `PI_DEVICE_NAME`), compare it with `hostRules[].host`, and confirm `~/.pi/agent/AGENTS-<code>.md` exists.
- Changes take effect on the next session or after `/reload`; editing a file already loaded does not rewrite the current system prompt mid-turn.
- The source of truth is `src/extensions/extra-agents-files.ts` and `src/extensions/host-rules.ts`. Read those before changing the format.
