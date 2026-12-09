# GLOSSARY

本项目的领域词汇。术语一旦确定即写入此处；这里只放概念，不放实现细节。

## 用量记录（Usage Record）

一次**已执行**工具调用计入统计的最小单位。被拦截、参数非法、从未运行的调用不构成用量记录。记录按工具名聚合后落盘，因此一条记录代表「某个工具在某个设备上的一批调用」，而不是单次调用。

## 设备文件（Device File）

`~/.pi/agent/tool-manager/data/` 下的 `usage-<设备名>.jsonl`。一台机器一个文件，文件名只做分区；记录内部的 `device` 字段才是权威。机器改名会产出另一个设备文件，两者仍然合并计数。

## 合并视图（Merged View）

读取统计时把目录下所有设备文件按**精确工具名**求和得到的视图。它没有「当前设备」概念——所有设备一视同仁，因此 `/tools` 里的次数是跨设备总数。

## 工具名（Tool Name）

Pi 注册的工具标识符，大小写敏感。合并视图不做任何归一化：`Bash` 与 `bash` 是两个工具。

## 有效禁用集（Effective Disabled Set）

当前会话真正生效的禁用工具名集合，优先级为：会话选择 > 全局选择 > 运行时默认。

## 声明集（Declared Set）

settings.json 的 `packages` 数组。同步场景下的唯一权威：pi 启动时按它补装缺失的包，但从不因此反向删除。npm 来源写 `npm:名字`，git 来源写 `git:host/owner/repo[@分支]`。

## 孤儿包（Orphan Package）

磁盘上存在但不在声明集里的已安装包。npm 侧指 `npm/package.json` 中未被声明的依赖（及其独占的传递依赖）；git 侧指 `agent/git/` 下无对应声明的克隆目录。孤儿包是被移除的声明经过同步后遗留的产物。

## 上下文文件（Context File）

`~/.pi/agent/context/` 下的 Markdown（目录由全局 `settings.json` 的 `extraContext.dir` 指向，缺省 `context`）。子目录决定门：`always/`、`project/`、`host/` 各一层。文件名自由，正文注入系统提示词；frontmatter 只用来写 `hosts`，本身不注入。

## 主机限定（Host Gate）

frontmatter 的 `hosts: [设备名 …]`。设备名按 `deviceName()` 的归一化口径比较；命中才加载，未命中静默跳过。缺省 = 任何机器，`context/host/` 下的文件必填。

## 项目限定（Project Gate）

`context/project/` 子目录本身：放进去就只在项目点名时加载，不需要文件里再写任何键。旧的 `project: true` 已退役，写了也被忽略。

## 项目点名表（Project Load List）

项目 `.pi/settings.json` 的 `extraContext.load`：相对 `context/` 的路径数组，只认 `project/` 前缀，例如 `["project/java", "project/jetbrains"]`。写法不对或文件不存在都进警告列表；与 `hosts` 正交——点名也过主机门。

## 冲突副本（Conflict Copy）

Syncthing 在两侧同时改动时生成的文件：名字含 `.sync-conflict`，或临时文件以 `~syncthing~` 开头。扫描时一律跳过，永不注入。

## 回收目录（Trash Directory）

`agent/git/.trash/`。git 侧孤儿包的移入地，不做自动删除——克隆里可能有未推送的本地改动，最终清理由用户手动完成。
