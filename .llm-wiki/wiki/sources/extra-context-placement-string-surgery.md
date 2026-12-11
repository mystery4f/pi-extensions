---
type: source
title: 固定提示词段落顺序只能靠字符串搬运
status: insight
category: pi-extensions
created: 2026-12-11
updated: 2026-12-11
slug: extra-context-placement-string-surgery
---

# 固定提示词段落顺序只能靠字符串搬运

pi 的 `before_agent_start` 只给扩展一份渲染好的整份提示词文本，返回即整份替换，没有「插到某段后面」的接口。要把一段内容固定排在全局 AGENTS.md 之后，只能用纯函数做字符串搬运：`pi-extensions/src/extensions/context-files.ts` 的 `placeAfterGlobalAgents(systemPrompt, block, globalPath)` 以 `<project_instructions path="<绝对路径>">` 精确路径为锚，把该段提到最前、块紧随其后、其余原样跟在后面。

三个落地的取舍：

- 锚点必须按路径精确匹配。全局与项目的 AGENTS.md 装在同一个 `<project_context>` 里，靠「第一个」会命中错文件。
- 找不到锚点时退回前插并在 `/extra-files show` 警告，不选择「不注入」：渲染格式一变就让规则整批消失，比位置不对更难发现。
- pi-cache-guardian 的执行顺序在本仓库扩展之前，它冻结的 golden 不含本仓库后加的块；块位置稳定靠的是算法确定，不是冻结。

验收只能看 provider 请求记录 `~/.pi/agent/traces/<会话>/events.jsonl` 的 `llm_request`：开头是带路径外壳的全局 AGENTS.md 段、其后紧跟 `<extra-context`（本机 1394 字符处），跨轮逐字节一致。决定与备选方案见 [ADR 0007](../../../docs/adr/0007-extra-context-after-global-agents.md)，相关调查见 [extra-context 注入位置与 --- 来源调查](/analyses/extra-context-注入位置与-来源调查.md)。

*Category: pi-extensions*

---
*Captured: 2026-12-11*

## Related

_Add links to related pages._
