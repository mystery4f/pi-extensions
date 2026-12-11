---
type: source
title: 验证提示词注入要看 trace，不看会话查看器
status: insight
category: pi-extensions
created: 2026-12-11
updated: 2026-12-11
slug: verify-system-prompt-injection-via-trace
---

# 验证提示词注入要看 trace，不看会话查看器

验证「扩展到底往系统提示词里加了什么」有两个查看偏差，都会让人误判内容丢了：

- `~/.pi/agent/traces/<会话>/events.jsonl` 的 `llm_request` 事件里，`input.messages[role=system].content` 只保留开头约 8000 字，尾巴带 `[truncated N]` 标记。只能直接核对开头 8000 字以内的段落位置，更靠后的段落看不到。
- 会话记录 `~/.pi/agent/sessions/**` 的 system 消息只存 pi 原生 `sections`（preamble、tools、rules、docs、project_context、skills、model、cwd…），不含扩展在 `before_agent_start` 里注入的内容；`/context` 一类查看器读的就是它。

正确的验收方法：读 trace 的 `llm_request`，取 system 开头，按「哪一段在第 0 位、目标块出现在第几个字符」判断；多轮之间比较开头哈希确认稳定。2026-12-11 用户在 `/home/shui4/work` 的新会话里看到「AGENTS.md 内容没了」，实际是查看器不显示注入块，请求里全局 AGENTS.md 在第 0 位、块在 1394 字符处，三个会话六次请求逐字节一致。

*Category: pi-extensions*

---
*Captured: 2026-12-11*

## Related

_Add links to related pages._
