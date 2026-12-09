/**
 * 主机限定（Host Gate）：frontmatter 的 `hosts: [...]` 与当前设备名比较。
 *
 * 两侧走同一套归一化（小写、非法字符折成 `-`），和 `deviceName()` 的口径一致；
 * 设备名可能来自 `PI_DEVICE_NAME`，所以只做纯比较，不碰文件系统。
 */

import { normalizeDeviceName } from "./tool-manager-usage.js";

export function matchesDevice(hosts: readonly string[], device: string): boolean {
	const wanted = normalizeDeviceName(device);
	return hosts.some((host) => normalizeDeviceName(host) === wanted);
}
