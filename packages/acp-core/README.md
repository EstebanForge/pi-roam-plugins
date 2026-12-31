# ACP core

Shared ACP core for Pi Roam model providers. One deep module over the ACP client, the loopback MCP tool bridge, the text-only and bridged streams, tool parking and steering, empty-answer continuation, transient startup retry, usage and session lifecycle.

## Interface

```ts
import { createAcpProvider, type AcpAdapter } from "@estebanforge/pi-roam-acp-core";

const adapter: AcpAdapter<MyDiscoveredModel> = {
  name: "My Provider",
  spawn: (env) => ({ command, args, env }),       // how to run the CLI
  toolsNote: "\n\nTools: use the MCP tools…",      // told to the agent when tools are bridged
  isBridgeTool: (name) => name.startsWith("mcp__pi_roam__"),
  permissionOutcome: (params) => …,                // allow the bridge tool, reject native tools
  modelOption: (model, options) => …,              // { id: "model", value }
  effortOption: (options) => …,                    // { id: "effort", value } | undefined
  emptyAnswer: { maxRetries: 2, nudge, errorText },// continuation of a thoughts-only prompt
  transient: { detect, maxRetries, pauseMs, errorText }, // optional startup retry
  promptBudgetBytes: 300_000,                     // flattened prompt cap for live turns
  compactionPromptBudget: (model) => windowPromptBudgetBytes(model.contextWindow, 2.5), // optional: compaction prompts
};

const provider = createAcpProvider(adapter);
provider.stream(model, context, { ...options, discovered });
```

The package also exports `AcpClient` and `parseConfigOptions` (for a plugin's discovery), and the protocol helpers (`mapUpdate`, `redactText`, `synthesizeUsage`, `applyModelOptions`, `JsonRpcSession`, …) for tests.

## Compaction prompts

A compaction request (`<conversation>…</conversation>` with pi-durable's summarization instructions) that exceeds the
prompt budget is folded rather than clipped: `compaction-fold.ts` splits the serialized conversation into ordered parts
and each step re-sends the earlier summary, the next part and the same instructions (the summarization prompt asks the
model to fold an earlier summary in); only the last step streams. `windowPromptBudgetBytes` sizes that budget from the
model's context window for adapters whose CLI was probed to accept window-sized prompts (Claude, Codex); agy keeps its
160,000-byte cap.

## Development

Edit the TypeScript files in `packages/acp-core/`, then run `npm run sync:packages` at the repo root to build `dist/` and copy it into the consuming plugins' `node_modules`. Run the core tests with `npm run test:packages`.

## License

MIT
