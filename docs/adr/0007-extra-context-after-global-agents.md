# ADR 0007 — `<extra-context>` 块排在全局 AGENTS.md 之后

- 状态：已采纳
- 日期：2026-12-11

## 背景

ADR 0006 的 2026-12-11 修订把 `<extra-context>` 块放到整份系统提示词最前面，理由是「最前面和最结尾优先级最高，中间的内容最容易被忽略」。实际请求是「块 → pi 开场白 → 工具 → 规则 → 文档 → 项目说明（全局与项目 AGENTS.md 都在这里）→ 技能 → 模型 → cwd」：块确实在最前，但全局 `~/.pi/agent/AGENTS.md`（语言规则）被挤到几万字符之后，与「全局规则优先」相悖。pi-cache-guardian 开着提示词重排时更乱：它把 pi 原始顺序冻结成 golden 并在每轮还原，块的位置随 guardian 是否先跑而变。

## 事实（约束与依据）

- pi 没有往指定段落后面插入内容的扩展接口。`before_agent_start` 处理器拿到渲染好的 `event.systemPrompt` 字符串，返回 `systemPrompt` 即整份替换（`dist/core/extensions/runner.js` 的 `emitBeforeAgentStart`，`forceSystemPrompt`）。
- pi 渲染每份 AGENTS.md 的格式固定：`<project_instructions path="<绝对路径>">\n<内容>\n</project_instructions>`（`dist/core/system-prompt.js` 的 `renderProjectContext`）；全局文件与祖先目录的项目文件装在同一个 `<project_context>` 里，只能按路径区分。
- 全局 AGENTS.md 的路径由本扩展的常量 `AGENT_DIR`（`~/.pi/agent`）拼出，与 pi 的 `getAgentDir()`（可用 `PI_CODING_AGENT_DIR` 或 `--agent-dir` 覆盖）不同源。
- `~/.pi/agent/.env` 设 `PI_CACHE_GUARD_NO_PROMPT_REWRITE=1`：pi-cache-guardian 只做冻结，不再重排；冻结的 golden 是首轮所有扩展处理完的最终文本，之后每轮还原，块的位置因此稳定。
- 提示词开头一旦变化（重载、重启、改提示词文件），服务商缓存的前缀对不上一次，该条请求整体重新计费（2026-12-11 实测 8.4 万 token）；这是「提示词变了」的费用，之后每轮不变。

## 决定

- **顺序**：全局 AGENTS.md 那一段提到整份提示词最前，`<extra-context>` 块紧跟其后，其余段落保持 pi 的原生顺序跟在后面。
- **锚点**：`<project_instructions path="<AGENT_DIR>/AGENTS.md">` 开标签，路径完全相等才算命中；闭标签取其后的第一个 `</project_instructions>`。
- **纯函数**：`src/extensions/context-files.ts` 的 `placeAfterGlobalAgents(systemPrompt, block, globalPath)`，只做字符串搬运，不读文件、不渲染内容。
- **找不到锚点**：返回 `undefined`，`src/extensions/extra-agents-files.ts` 退回 ADR 0006 的前插，并在 `/extra-files show` 里给出警告。不静默、不阻断会话。
- **副作用处理**：删掉该段后剩余文本里连续三个及以上的换行压成两个，紧挨 `</project_context>` 前的两个换行压成一个。

## 备选方案与放弃原因

- **关掉 pi-cache-guardian 重排就算完成**：块落在第 0 位，全局 AGENTS.md 仍在后面，没有解决「全局规则排最前」。
- **把规则文件注册成 pi 的 context file（放进 `<project_context>`）**：那一段排在 tools/rules/docs 之后，位置由 pi 定，仍不在最前。
- **用 `appendSystemPrompt`**：只能追加到末尾，位置同样不可控。
- **找不到锚点时不注入**：一个渲染格式变化就让规则整批消失，比「位置不对 + 一条警告」更难发现。

## 后果

- 每轮请求的开头固定为「全局 AGENTS.md → `<extra-context>` → pi 开场白 …」，pi-cache-guardian 的 golden 冻结之后每轮字节一致（2026-12-11 实测：三个会话、六次请求，开头 8018 字符哈希相同）。
- 匹配依赖 pi 的渲染格式：`<project_instructions>` 的写法一变就退回前插并报警告，不会静默错位。
- 会话记录（`~/.pi/agent/sessions/**`）的 system `sections` 只存 pi 原生分段，不含本块；查看器看不到块属于显示偏差，实际请求里有。
- 本决定取代 wiki 分析页《extra-context 注入位置与 --- 来源调查》里「保留 guardian 重排」的决策；该页标 superseded。
