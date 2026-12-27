// The observational memory plugin on a session's worker: a part of the `Observational memory` settings thing. The
// nearest held thing's settings decide when the observer, reflector and dropper run, and the compaction summary's cap;
// the part gives the memory task, the hooks that run it after a run and that summarize from the ledger at compaction,
// and the recall_observations tool. With no thing held the defaults apply.

import { defineFacet, obj, opt, str, described } from "@earendil-works/pi-roam/v1";
import { CompactionTask, defineExtension, GenerationTask, hook, hookTask } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, defineTool, HarnessPlugins, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { withTicks } from "@earendil-works/pi-roam/v1";
import { DEFAULTS, parseModel } from "./config.ts";
import { ConsolidateTask, type MemoryInput } from "./consolidate.ts";
import { ObservationalSettingsKind } from "./contract.ts";
import { LedgerDoc, observationLine, recall, reflectionLine, renderSummary } from "./ledger.ts";
import { observationalPlugin } from "./plugin.ts";

/** The recall tool's output cap. */
const RECALL_MAX_CHARS = 30_000;

/** The agents' tool: recall stored observations and reflections by id or text. */
function recallTool() {
	return defineTool({
		name: "recall_observations",
		direct: true,
		description:
			"Recalls this session's observational memory: the timestamped observations and durable reflections recorded so far. Pass an observation or reflection id, or words to search for; without a query it lists the memory. Use it when a compaction summary mentions a memory id or when exact earlier context is needed.",
		parameters: obj({
			query: opt(described(str({ max: 400 }), "An observation or reflection id, or words to search for. Omitted: list the memory.")),
		}),
		execute: async ({ query }, api, context) => {
			const ledger = await api.snapshot(LedgerDoc, api.conversationId, context);
			if (ledger === undefined || (ledger.observations.length === 0 && ledger.reflections.length === 0)) {
				return { output: [{ type: "text" as const, text: "No observational memory recorded for this conversation yet." }] };
			}
			const found = recall(ledger, query);
			const dropped = new Set(ledger.droppedObservationIds);
			const lines: string[] = [];
			if (found.reflections.length > 0) lines.push("## Reflections", ...found.reflections.map(reflectionLine));
			if (found.observations.length > 0) {
				lines.push(
					"## Observations",
					...found.observations.map((observation) =>
						dropped.has(observation.id) ? `${observationLine(observation)} [dropped]` : observationLine(observation),
					),
				);
			}
			if (lines.length === 0) {
				const total = recall(ledger, undefined).observations.length;
				lines.push(`No memory matches "${query ?? ""}". The memory holds ${total} observations.`);
			}
			const text = lines.join("\n");
			return {
				output: [
					{
						type: "text" as const,
						text: text.length > RECALL_MAX_CHARS ? `${text.slice(0, RECALL_MAX_CHARS)}\n… [truncated]` : text,
					},
				],
			};
		},
	});
}

export default defineFacet((_host, self) => {
	thingHarness(self, ObservationalSettingsKind, (things) => {
		const nearest = things.at(-1);
		const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
		const settings = read === undefined
			? DEFAULTS
			: {
					observeAfterTokens: read.observeAfterTokens.value,
					reflectAfterTokens: read.reflectAfterTokens.value,
					observationsPoolMaxTokens: read.observationsPoolMaxTokens.value,
					observationsPoolTargetTokens: read.observationsPoolTargetTokens.value,
					agentMaxTokens: read.agentMaxTokens.value,
					passive: read.passive.value,
					model: read.model.value,
				};
		const model = parseModel(settings.model);
		const input: MemoryInput = {
			observeAfterTokens: settings.observeAfterTokens,
			reflectAfterTokens: settings.reflectAfterTokens,
			observationsPoolMaxTokens: settings.observationsPoolMaxTokens,
			observationsPoolTargetTokens: settings.observationsPoolTargetTokens,
			agentMaxTokens: settings.agentMaxTokens,
			...(model === undefined ? {} : { model }),
		};
		return {
			tools: [recallTool()],
			tasks: [ConsolidateTask],
			hooks: [
				hook(GenerationTask, {
					// After a run answers, the memory task checks whether the observer, reflector or dropper is due.
					afterRun: () => (settings.passive ? undefined : { tasks: [hookTask(ConsolidateTask, input)] }),
				}),
				hook(CompactionTask, {
					// Compaction summarizes from the ledger (reflections then active observations) instead of re-summarizing
					// the raw history. When the ledger has not observed every entry the compaction would drop, or has
					// nothing to say, it declines so the default summarizer keeps that history.
					beforeCompact: async (compaction, api, context) => {
						const ledger = await api.snapshot(LedgerDoc, api.conversationId, context);
						if (ledger === undefined) return undefined;
						const newest = compaction.entries.reduce((max, entry) => (entry.id > max ? entry.id : max), 0);
						if (newest > ledger.observationCoverage) return undefined;
						const summary = renderSummary(ledger, settings.observationsPoolMaxTokens);
						return summary === "" ? undefined : { kind: "summary", summary };
					},
				}),
			],
			// A setting change gives the part again, so the next request runs with the new values.
			again:
				read === undefined
					? undefined
					: againWhen<unknown, unknown>(
							[
								read.observeAfterTokens,
								read.reflectAfterTokens,
								read.observationsPoolMaxTokens,
								read.observationsPoolTargetTokens,
								read.agentMaxTokens,
								read.passive,
								read.model,
							],
							(value) => value,
						),
		};
	});
});
