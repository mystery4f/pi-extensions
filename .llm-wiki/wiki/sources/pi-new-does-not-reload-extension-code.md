---
type: source
title: pi /new 不重读扩展代码，/reload 才会
status: insight
category: pi-extensions
created: 2026-12-11
updated: 2026-12-11
slug: pi-new-does-not-reload-extension-code
---

# pi /new 不重读扩展代码，/reload 才会

pi 1.9.1（`@earendil-works/pi-coding-agent`，dist/core）重新加载扩展的两条路径不一样：

- `/reload`：`AgentSession.reload()` 用同一个 `DefaultResourceLoader` 实例调 `reload()`；该实例 `loaded === true`，于是 `clearExtensionCache()` → `extensionCacheGeneration++` → 扩展重新从磁盘求值。
- `/new`：`newSession()` → `createRuntime()` → `createAgentSessionServices()` 新建一个 `DefaultResourceLoader`，构造时 `loaded = false`，它的 `reload()` 不清缓存；随后 `loadExtensionsCached()` → `useExtensionCacheCwd(cwd)` 同一 cwd 时命中模块级 `extensionCache` 里的旧 factory，**磁盘上改过的扩展代码不会被重读**。扩展实例会重新初始化（`initializeExtension` 重跑 factory），但跑的是旧代码。

本机实测对照（2026-12-11）：19:27 启动的窗口改完代码后只 `/new` 或 `resume`，提示词顺序仍是旧的；`/reload` 之后才换成新顺序。结论：改了扩展代码，用 `/reload` 或重启，不要指望 `/new`。另一个同源事实：`clearExtensionCache()` 在整个 dist 里只有 `resource-loader.js` 这一处调用。

*Category: pi-extensions*

---
*Captured: 2026-12-11*

## Related

_Add links to related pages._
