# ADR 0005 — auto-add-dir 提醒状态按 session 文件记账

- 状态：已采纳
- 日期：2026-12-06

## 背景

`auto-add-dir` 在 42ea1b0 之后只有一条通道：关键词命中 → `pi.sendMessage(..., nextTurn)` 提醒模型调用 `add_directory`（`src/extensions/auto-add-dir.ts:6-11`）。去重表是进程内存 `discoveredDirs`，每次 `session_start` 清空（改造前 `src/extensions/auto-add-dir.ts:334-337`、`366-368`）。

观测到的失败（session `01a247c7-a7c4-7572-8119-d07235e02ff5`，2026-12-05）：

- `/tmp/auto-add-dir.log` 55-57 与 68-70 行：同一目录 `/home/shui4/work/undercurrent` 两次 `discover` + `input: reminder`，两次之间是一串 `=== extension loading ===`。
- 会话 JSONL 第 8、38 行各一条 `custom_message auto-add-dir-reminder`；整个文件 `add_directory` 调用 0 次。
- 第 36 行 `session-inspector:tracking-start`（19:58:53.423）是 extension 重新绑定，session 文件与 branch 未变。
- 提醒消息与用户消息同一轮落盘：19:57:15.566 与 568 相差 2ms，20:18:28.096 且为同毫秒，都早于 assistant；`sendMessage` 是排队、随本轮用户消息写入，不是调用即写。

平台事实（决定所依据的原始证据）：

- `tool_result` 带 `toolName`、`details`、`isError`：`dist/core/agent-session.js:420-433`。
- `pi.appendEntry` 同步写文件，写失败回滚内存：`dist/core/session-manager.js:845-859`；绑定本身无状态限制：`dist/core/agent-session.js:2919-2925`。
- `/fork`、`/clone` 通过 `createBranchedSession` 把所选 branch 复制进新 session 文件：`dist/core/agent-session-runtime.js:239-250`、`dist/core/session-manager.js:1246-1300`。
- `/tree` 会切换 branch，重建状态应走 `getBranch()` 而不是全部 entries：`docs/extensions.md:2171-2173`、`2193`。
- `pi-add-dir` 的 `add_directory` 在目录含 skills 时自动 `/reload`（`~/.pi/agent/npm/node_modules/pi-add-dir/extensions/pi-add-dir/index.ts:815-827`），成功添加本身也会触发清空；工具结果 `details.directory` 见同文件 `829-839`。

历史：`git log -- src/extensions/auto-add-dir.ts` 13 次提交、半年内 5 次语义改写（3abe04b、8b63e2c、a807188、42ea1b0、1dfb0a1），`docs/adr/` 里 0 条相关记录。

## 决定

- **抑制集合记「已处理目录」**：提醒已写入会话 ∪ `add_directory` 成功（`details.directory` 且 `isError === false`）。不是只记添加成功。
  - 观测会话里一次 `add_directory` 都没发生，只记成功修不掉这次的重复。
  - 提醒随本轮用户消息落盘、早于 assistant；状态在 `input` 处理器里立刻写（20:18:27.495，比提醒早 0.6s），二者之间有一个毫秒级窗口。窗口内 reload 会留下「已处理但没提醒」——已接受：改到下一轮再写，reload 时会重复提醒。
  - 发现但未发送不写状态：reload 后还能重新排队。
- **状态用 `pi.appendEntry("auto-add-dir:state", { dirs })`**，每次写全量快照，读取时最后一条生效；目录用 `path.resolve` 归一化，按字典序存放。写入点只有两个：提醒发送后、`add_directory` 成功后。
- **不按 `session_start.reason` 分支，一律从 `ctx.sessionManager.getBranch()` 重建**；`session_tree` 同样重建。
  - 唯一要回答的问题是「当前 branch 的上下文里是否已有这个目录」，`getBranch()` 就是它的定义。
  - 5 种 reason 的实际效果：`startup` 打开的文件有什么就恢复什么（`--continue` 有、新进程没有）；`reload` 同文件同 branch，恢复（本次缺陷）；`resume` 目标文件的 branch；`new` 空 branch，自然为空；`fork` 复制过来的 branch，复制到哪就恢复到哪（`createBranchedSession`）。
  - `/tree` 切回状态之前的分支时，提醒已不在上下文，重新提醒是正确行为；切到仍含状态的分支则不提醒。
- **`/auto-add-dir reload` 只重载配置，不清已处理集合**；`pendingReminder` 清空后由 `discoverUnconditional()` 重新排队。删除规则时把该目录移出集合并持久化（对齐改造前 `discoveredDirs.delete` 的行为）。
- **README 口径**：`README.md:221` 的「自动加入」与 42ea1b0 后的单通道代码不符，以代码为准——只提醒模型、不自动加入；`README.md:230` 的「同一 session 中每个目录只触发一次」作为语义基准，本 ADR 把它落到 session 文件级。README 正文本次不改。

## 备选方案与放弃原因

- **只记「添加成功」**：观测会话 0 次 `add_directory`，重复提醒原样存在。
- **按 reason 白名单恢复（reload/resume 恢复，new/fork 清空）**：branch 已表达事实；fork 的 branch 是复制来的，清空会在复制出的提醒之下再提醒一次。
- **在发现时立即持久化**：提醒尚未发送，reload 会留下「已处理但从未提醒」的目录，本 session 不再补提醒。
- **用 `auto-add-dir-reminder` 消息本身推导抑制集合**：要解析提醒正文取路径；`add_directory` 成功又没有对应提醒消息。
- **`/auto-add-dir reload` 清空集合**：该命令只改配置；实测中用户改完关键词重载（`settings.json` mtime 03:58:30）会立刻二次提醒。
- **保持进程内存并加一条 UI 提示**：没有解决「同一 session 文件计数 >1」。

## 后果

- 每个 session 文件多出最多「提醒批次 + 成功添加」条 custom entry；不显示、不进模型上下文，体积与目录数成正比。
- 验收口径成立：同一 session 文件内同一目录的 `auto-add-dir-reminder` 计数 ≤1。
- `input` 处理器到提醒落盘之间有一个毫秒级窗口（实测 0.6s）：窗口内 reload 会丢一条提醒且本 session 不再补发。
- `/tree` 回退到状态之前的分支会让提醒重新出现（设计如此）；fork 不会重复。
- 关键词匹配、cwd 跳过、无条件规则的行为不变。
- 遗留的文档与配置不一致（本次只记录、不修）：`~/.pi/agent/settings.json:227` 的 `autoAddDir.mode: "hint"` 是死配置（`parseConfig` 只读 `basePath`/`rules`，`src/extensions/auto-add-dir.ts:150-166`）；`README.md:228-229` 仍写 42ea1b0 已删除的 system prompt 注入与 AGENTS.md 保底机制。
