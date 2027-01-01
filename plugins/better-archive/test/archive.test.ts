import assert from "node:assert/strict";
import test from "node:test";
import { ArchiveBoard, ArchiveBoardView } from "../contract.ts";
import { betterArchivePlugin } from "../plugin.ts";

test("the archive board thing and view are named for the plugin", () => {
	assert.equal(betterArchivePlugin.name, "estebanforge.betterarchive");
	assert.equal(ArchiveBoard.name, "estebanforge.betterarchive.board");
	assert.equal(ArchiveBoard.kind, "thing");
	assert.equal(ArchiveBoardView, "estebanforge.betterarchive.board");
});
