---
type: source
title: "Observation: extra-context 块改为排在全局 AGENTS.md 之后（ADR 0007）"
tags:
  - pi-extensions
  - extra-context
  - system-prompt
  - adr-0007
status: observation
created: 2026-12-11
updated: 2026-12-11
slug: obs-2026-12-11-extra-context-块改为排在全局-agents-md-之后-adr-0007
relevance: high
observed_at: 2026-12-11T13:42:42.784Z
source_context: ADR 0007 落地与推送
---

# ⭐ Observation: extra-context 块改为排在全局 AGENTS.md 之后（ADR 0007）

pi-extensions 提交 8d5e148（已推送 origin/master）：extra-context 扩展改为 `placeAfterGlobalAgents()` 把全局 `~/.pi/agent/AGENTS.md` 段提到系统提示词最前、`<extra-context>` 块紧跟其后，其余段落保持 pi 原生顺序；找不到锚点时退回前插并在 `/extra-files show` 警告。

验收口径（本机实测 2026-12-11）：读 `~/.pi/agent/traces/<会话>/events.jsonl` 里 `llm_request` 的 system 消息，开头应为 `<project_instructions path="/home/shui4/.pi/agent/AGENTS.md">`，`<extra-context` 落在约 1394 字符处；trace 只留开头约 8000 字，会话 JSONL 的 `sections` 不含扩展注入块。

加载路径（pi 1.9.1 源码核对）：`/reload` 与 `/new` 都走 `DefaultResourceLoader.reload()`，包扩展会重新从磁盘读取；扩展实例每会话重新初始化（`initializeExtension` 重新跑 factory）。

*Relevance: high*
*Context: ADR 0007 落地与推送*
*Tags: pi-extensions extra-context system-prompt adr-0007*

---
*Observed: 2026-12-11T13:42:42.784Z*
