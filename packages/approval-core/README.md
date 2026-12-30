# Approval core

Shared approval gate for Pi Roam plugins that gate writes on a person's approval. One deep module over the native approval request; a plugin supplies only its policy.

## Interface

```ts
import { approvalGate, approved, decisionOf } from "@estebanforge/pi-roam-approval-core";
import { defineApprovalRequest } from "@estebanforge/pi-roam-approval-core/plugin";

export const MyApproval = defineApprovalRequest(myPlugin, {
  title: "Approve a My Service write",
  waiting: "Waiting for a person to approve the My Service write",
});

export const gate = approvalGate(
  {
    plugin: "my-plugin",
    asked: myPlugin.id("asked"),
    request: MyApproval,
    why: "The agent wants to write to My Service as you.",
    noun: "My Service write",
    questionFor: (name, args, cwd) => /* { tool, title, summary, draft?, draftLabel?, field? } | undefined */,
    applyEdit: (question, args, text) => ({ ...args, text }),
    stateFingerprint: (name, args, cwd) => /* optional external state */,
  },
  harness,
);
```

The plugin facets come from the kit:

- `@estebanforge/pi-roam-approval-core/plugin-server`: `defineApprovalServerFacet(MyApproval)` (or `serveApprovalRequests(self, MyApproval)` beside other server wiring).
- `@estebanforge/pi-roam-approval-core/plugin-web`: `defineApprovalWebFacet({ request: MyApproval, resultTools })` (or `serveApprovalWeb(self, options)` beside other page wiring).
- `@estebanforge/pi-roam-approval-core/plugin-worker`: `defineApprovalWorkerFacet({ plugin, section, guidance, tools, gate, extraHooks? })`.

The shared card is `ApprovalForm` from `@estebanforge/pi-roam-approval-core/form` and the result card is `ApprovalResultCard` from `@estebanforge/pi-roam-approval-core/result`; the web facet wires both.

## Development

Edit the TypeScript files in `packages/approval-core/`, then run `npm run sync:packages` at the repo root to build `dist/` and copy it into the consuming plugins' `node_modules`. Run the tests with `npm run test:approval-core`.

## License

MIT
