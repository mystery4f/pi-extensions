---
type: analysis
title: extra-context 注入位置与 --- 来源调查
tags:
  - pi
  - system-prompt
  - cache
  - extra-context
created: 2026-12-11
updated: 2026-12-11
updated: 2026-12-11
superseded: 2026-12-11
superseded_by: ADR 0007 — extra-context-after-global-agents

# extra-context 注入位置与 `---` 来源调查

## 问题

用户观察到系统提示词里 `<extra-context>` 前面有一条 `---`，并要求这块内容成为全局系统提示词的一部分、紧跟 `~/.pi/agent/AGENTS.md`，而不是落在 `<memory_index>` 之后。

## 结论

- `---` 不是本仓库 extra-context 生成的，也不是 persona：来源是 **pi-cache-guardian**（npm 包，1.0.7）的 `optimizePrompt()`。
- 它在新会话第一轮把稳定候选（customPrompt、tool snippets、guidelines、文件名命中 `agents.md` / `claude.md` / `gemini.md` / `cursor.md` 的 contextFiles、技能索引）提到最前，用 `\n\n---\n\n` 拼上剩余段，然后把这一份冻结为整会话的 golden prompt。
- `context/` 目录里的文件（`behavior.md`、`host/kf.md` 等）不命中 `isStableFile()`，不会被提升；extra-context 是**前插**的，所以块落在剩余段最前面，即 `---` 紧后面。
- 位置观感同理：扩展返回 `block + "\n\n" + event.systemPrompt`，块本来在最前；guardian 重排把稳定段（AGENTS.md 正文）提到块前面，于是看起来“块在 AGENTS.md 之后”。

## 关键代码

- `src/extensions/extra-agents-files.ts:262-267` — `before_agent_start` 前插 `<extra-context>` 块。
- `src/extensions/extra-agents-files.ts:88-95` — `contextDir()` 读 `extraContext.dir`，缺省 `context`，支持 `~` 与相对 `~/.pi/agent`。
- `src/extensions/context-files.ts` — 扫描、frontmatter 解析（`hosts` / `description`）、门控与 `composeContextBlock()` 拼 `<extra-context dir="…">`。
- `pi-cache-guardian/extensions/cache-guardian.ts:160-180` — `optimizePrompt()`（候选提取 + `---` 拼接）；`:189-217` — 首轮重排并冻结；`isStableFile()` 只认四个文件名。

## 证据方法

- 临时日志：`before_agent_start` 把收到的提示词与返回的提示词各 400 字写入 `~/.pi/agent/tmp/extra-context-debug.log`。结果：received=144823 字符（正常完整提示词），returned 以 `<extra-context>` 开头 —— 证明扩展行为正确。
- provider 请求记录（`~/.pi/agent/traces/*/events.jsonl`）只保留前约 8KB（含 CJK 多字节），所以 `1.md` 看似只有 `AGENTS.md + --- + 块`，实际后面还有完整段。

## 误诊记录

- persona 的 append 模式也会拼 `` `${event.systemPrompt}\n\n---\n\n${personaPrompt}` ``，一度被当成元凶。
- settings 中 persona 条目的语义：裸字符串 = 加载该包全部资源；`{"source": …, "extensions": []}` = 不加载扩展。两种形态来回出现过，导致“已禁用”与“还在跑”混淆。最终由 debug 日志排除。

## 决策

- 已被取代（2026-12-11，`docs/adr/0007-extra-context-after-global-agents.md`）：`~/.pi/agent/.env` 现设 `PI_CACHE_GUARD_NO_PROMPT_REWRITE=1`，guardian 只做冻结；本仓库扩展把全局 AGENTS.md 段提到最前、`<extra-context>` 块紧跟其后。
- 若以后既要去掉 `---` 又想保留技能压缩，需要改 pi-cache-guardian 源码（npm 包，升级会覆盖）或推动上游加「只关重排」的开关。
