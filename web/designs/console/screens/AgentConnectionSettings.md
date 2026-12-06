# External agent Settings (#388)

Follows the approved Connections setup and check patterns: existing Field native selects and single-line input, SettingRow for the check and explicit quota action, Notice for failure, and FactList for read-only results. Reference comparisons: [Zed External Agents](https://zed.dev/docs/ai/external-agents) and [JetBrains Agent Client Protocol](https://www.jetbrains.com/help/ai-assistant/acp.html); see the issue's approved mocks for the Console layout.

Use these controls for an External agent connection only. Templates replace the full Command draft and suggest an add name only when empty. They are not saved provider settings. Add and detail edit share the Console field stack and action band. Do not parse handler flags, add credentials, probe for adapters, or use the results as evidence that another configuration has been checked. The owner-backed connection surface supplies state and actions; this renderer never starts work from a render or effect.

The Conversation picker uses Core’s declared catalogue. Synthetic component fixtures are not an IPC compatibility proof.

Studio #388 task checkpoint: a saved agent uses only its published stage-one owner facts. The primary check never sends a prompt. After a successful handshake, the separate reply action sends one explicit check; it never retries automatically. Closed or replaced owner contexts cannot display old check receipts.

Both check rows keep their action before feedback in reading order. Reply results are plain facts, with failure emphasis and no frame. Stage-one failures display the typed Core launch diagnosis in the existing check fact, falling back to generic copy when unavailable. Only a missing bare `shellboy-acp-client` command suggests installing Shellboy Services. Stage two has no typed reply-failure reason; show the reported reply disposition. An unconfirmed Try warns that quota may already have been used.

The admitted reply stays visible through handshake invalidation on the same owner and target. Add completion follows the config editor’s owner-qualified receipt and matching exact command readback, not a local hash or route state.
