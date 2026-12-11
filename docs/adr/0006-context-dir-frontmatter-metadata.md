# ADR 0006 — 额外上下文改由目录扫描 + 文件 frontmatter 自述

- 状态：已采纳
- 日期：2026-12-09

## 背景

「哪些额外上下文文件注入系统提示词」现在分三处，加一个文件要同时改文件系统和 JSON，列表与磁盘必然漂移：

- 全局 `~/.pi/agent/settings.json` 的 `extraContext.files` 与 `extraContext.hostRules`（`hostRules` 把 `desktop-3ubepm3 → [KF]`、`mcr-arch → [Niri]` 两台机器写进同一份文件）。
- 项目 `.pi/settings.json` 的 `extraContext.includes`：按标签激活全局文件。

## 事实（约束与依据）

- `~/.pi` 是 Syncthing 文件夹 `pi`（`sendreceive`，与 mcr-arch 双向同步）：`settings.json` 两台机器共用一个文件。
- 改造前有 12 个项目级 `.pi/settings.json` 在用 `extraContext`：十一个 kf 项目写 `includes: ["Java", "JB"]`（`AGENTS-Java.md`、`AGENTS-Jetbrains.md` 因此一直在注入），`VSCode` 标签没有被任何项目引用；`kf-erp-pdb` 与 `kf-erp-pdb-shopee-settlement` 另挂了一个项目根目录的 `AGENTS-individual.md`（被全局 `.gitignore_global` 忽略，两份内容 md5 相同）。
- 早先按 `C:`、`D:` 深度 4 扫过一遍、误判成「没有任何项目设过 `includes`」——项目在 `D:/Documents/work/code/<repo>/.pi/`，深度 5，那次探针探不到。实施时按真实配置重做了迁移。
- 改造前注入点在 `src/extensions/extra-agents-files.ts:331`（`session_start` 扫描一次）与 `:335`（`before_agent_start` 只用已有快照）；改文件要 `/extra-files reload` 或新会话才生效，这一点改造后不变。
- `/extra-files`（`:355`）约 600 行，全部在写 `settings.json`。
- 主机代码即文件名 `AGENTS-<code>.md`，`src/extensions/host-rules.ts:36` 的 `isSafeCode` 只为防代码拼出 `..` 逃出目录。
- 仓库公开，0 star / 0 fork。

## 决定

- **frontmatter 是唯一登记处**：全局 `extraContext.files` 与 `hostRules` 删除；硬切，不写兼容层。
- **目录 `~/.pi/agent/context/`**，平铺不递归，与 `agents/`、`skills/`、`prompts/` 平级；路径由 `"extraContext": { "dir": "context" }` 指向，默认 `context`，相对 `~/.pi/agent`。
- **文件名自由**，不再要求 `AGENTS-<code>.md`；代码不拼进文件名，`isSafeCode` 那层文件名防御删除。
- **frontmatter 字段**：
  - `hosts: [设备名 …]`：只在这些机器加载，按 `deviceName()` 归一化口径比较；缺省 = 任何机器。
  - `project: true`：只在项目白名单点名时加载；缺省 = 不看白名单，直接加载。
  - 两个字段正交，缺省都是「最宽松」。
- **无 frontmatter 的文件默认加载**：「放进 `context/` 就是要加载」。
- **frontmatter 坏了**（YAML 解析失败、字段类型不对）：整文件跳过，记入 `/extra-files show` 的警告列表，不阻断会话。
- **项目点名**：项目 `.pi/settings.json` 写 `"extraContext": { "load": ["java", "jb"] }`，按不带扩展名的文件名点名；标签（`tags` / `includes`）概念删除；点名但不存在的文件进警告列表。
- **注入顺序**：按文件名排序（顺序需要时用数字前缀）。
- **扫描只认 `.md`**：文件名含 `.sync-conflict`（大小写不敏感）或以 `~syncthing~` 开头的跳过——Syncthing 冲突副本与临时文件永不注入。
- **`/extra-files` 砍到只读 + 打开项目点名**：`show`、`reload` 保留；`add` 删除，改为 `load`——列出 `project/` 下所有 stem，循环勾选当前项目要启用的文件，写回该项目 `.pi/settings.json` 的 `extraContext.load`；`remove`、改标签、改 includes 全删。

## 文档

同批改动：`GLOSSARY.md` 三条术语重写（「主机规则」「设备代码」「主机上下文文件」→「上下文文件」「主机限定」「项目限定」）；`~/.pi/agent/AGENTS.md` 与 `~/.pi/AGENTS.md` 里描述 `hostRules` 的段落；仓库内 `skills/extra-context-files/SKILL.md` 与 `README.md`。

## 后果

- 两台机器不再争同一个 `settings.json` 的 `hostRules`；主机信息随文件同步。
- 十二个项目配置一次性改写：标签名映射为文件名（`Java → java`、`JB → jetbrains`），`files` 里的项目文件收进 `context/` 并加 `project: true`（`AGENTS-individual.md` → `context/individual.md`），项目根的重复副本删除；空配置的项目删掉 `extraContext` 键。原文件备份在 `%TEMP%/extracontext-migration/`。
- 迁移后 `kf-erp-pdb`、`kf-erp-wms` 等项目的加载集合与改造前一致（`java` + `jetbrains`/`individual` + `kf`），`vscode` 仍无项目点名。
- `isSafeCode` 及其测试删除，`host-rules.ts` 只剩设备名归一化与 `hosts` 匹配。

## 修订 2026-12-09 — 目录即门

首版把「总是/项目/主机」三档全压在 frontmatter 里，实施当天用户要求改成目录表达，`project: true` 退役：

- **`context/<组>/<名字>.md`** 三个固定子目录决定门：`always/` 任何设备任何项目、`project/` 项目点名、`host/` 按 `hosts` 设备过滤。根目录散放的 `.md` 仍按 `always` 处理，仅为兼容旧布局；其它子目录不扫描，由 `/extra-files show` 列出提示放错。
- **frontmatter 认两个键**：`hosts`（`host/` 下必填，缺了整文件跳过并警告）与 `description`（双引号字符串，只写用途、不列当前条目，只给人和模型维护时看，不注入）；`project: true` 写了也被忽略。
- **项目点名只写文件名**（`load: ["java"]`）：所有点名都指向 `project/`，前缀是冗余的；点名了但找不到文件的进警告列表。
- **注入顺序**改为「根 → `project/` → `host/`」，组内按文件名。`selectContextFiles` 的过滤逻辑不变：主机门优先，`project/` 文件还要被点名。
- 实盘迁移：`kf.md`、`niri.md` → `host/`；`java.md`、`jetbrains.md`、`vscode.md`、`individual.md` → `project/` 并删掉文件内的 `project: true`；11 个项目配置的 `load` 值保持裸文件名。
- 证据：`tsx --test src/extensions/__tests__/context-files.test.ts` 19 项通过；探针按真实目录跑 `kf-erp-pdb`（`individual` + `java` + `kf`）、`kf-erp-wms`（`java` + `jetbrains` + `kf`）、`oh-my-dota2`（只有 `kf`），零警告。

## 修订 2026-12-11 — 标记换成 XML 标签、插到 AGENTS.md 之后

- **包裹标记**改为 `<extra-context dir="~/.pi/agent/context">` … `</extra-context>`（原 `//region` / `//endregion`）：标签自带目录属性，不靠注释语法区分。
- **注入位置**：`before_agent_start` 直接把块放在 `event.systemPrompt` 最前面，让 `<extra-context>` 成为全局系统提示词的一部分、紧挨在 AGENTS.md 段之后，而不是落在 tools/rules/docs 后面；不再依赖 prompt 里 `</project_instructions>` 的位置。
- 证据：`npx tsc --noEmit` 退出 0；`src/extensions/__tests__/context-files.test.ts` 24 项通过。

## 修订 2026-12-11 — 全局 AGENTS.md 提到最前，块排第二

「块放整份提示词最前面」把全局 `~/.pi/agent/AGENTS.md` 挤到后面，与「全局规则优先」相悖。改为 `placeAfterGlobalAgents()` 把全局 AGENTS.md 段提到最前、块紧跟其后，其余段落保持 pi 原生顺序；找不到该段时退回上一版的前插并在 `/extra-files show` 警告。注入位置的决定移到 [ADR 0007](0007-extra-context-after-global-agents.md)，本文件不再修订位置。
