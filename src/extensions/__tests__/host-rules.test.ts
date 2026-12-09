/**
 * host-rules — 主机限定的匹配测试。
 *
 * Run: node --test src/extensions/__tests__/host-rules.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { matchesDevice } from "../host-rules.ts";

describe("matchesDevice", () => {
	test("folds both sides the same way deviceName() does", () => {
		assert.equal(matchesDevice(["desktop-3ubepm3"], "DESKTOP-3UBEPM3"), true);
		assert.equal(matchesDevice([" Work PC "], "work-pc"), true);
		assert.equal(matchesDevice(["DESKTOP-3UBEPM3"], "desktop-3ubepm3"), true);
	});

	test("is many-to-many: any listed host is enough", () => {
		assert.equal(matchesDevice(["desktop-3ubepm3", "mcr-arch"], "mcr-arch"), true);
		assert.equal(matchesDevice(["desktop-3ubepm3", "mcr-arch"], "pc-z"), false);
	});

	test("an empty list matches nothing", () => {
		assert.equal(matchesDevice([], "desktop-3ubepm3"), false);
	});
});
