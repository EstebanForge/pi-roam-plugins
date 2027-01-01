import assert from "node:assert/strict";
import test from "node:test";
import { ArchiveBoard, ArchiveBoardView } from "../contract.ts";
import { archivePlugin } from "../plugin.ts";

test("the archive board thing and view are named for the plugin", () => {
	assert.equal(archivePlugin.name, "estebanforge.archive");
	assert.equal(ArchiveBoard.name, "estebanforge.archive.board");
	assert.equal(ArchiveBoard.kind, "thing");
	assert.equal(ArchiveBoardView, "estebanforge.archive.board");
});
