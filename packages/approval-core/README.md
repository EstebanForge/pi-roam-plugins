# Approval core

Shared approval gate for Pi Roam plugins that gate writes on a person's approval. One deep module over the native approval request; a plugin supplies only its policy.

## Interface

```ts
import { approvalGate, approved, decisionOf, ApprovalInputSchema, ApprovalAnswerSchema } from "@estebanforge/pi-roam-approval-core";

export const MyApproval = myPlugin.request("approval", {
  version: 2,
  input: ApprovalInputSchema,
  answer: ApprovalAnswerSchema,
  // …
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

The web card is `ApprovalForm` from `@estebanforge/pi-roam-approval-core/form`, registered with `requestForm(self, MyApproval, ApprovalForm, { keepDraft: true })`.

## Development

Edit the TypeScript files in `packages/approval-core/`, then run `npm run sync:packages` at the repo root to build `dist/` and copy it into the consuming plugins' `node_modules`. Run the tests with `npm run test:approval-core`.

## License

MIT
