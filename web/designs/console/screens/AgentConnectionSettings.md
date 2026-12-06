# External agent Settings (#388)

Follows the approved Connections setup and check patterns: existing Field native selects and single-line input, SettingRow for the check and explicit quota action, Notice for failure, and FactList for read-only results. Reference comparisons: [Zed External Agents](https://zed.dev/docs/ai/external-agents) and [JetBrains Agent Client Protocol](https://www.jetbrains.com/help/ai-assistant/acp.html); see the issue's approved mocks for the Console layout.

Use these controls for an External agent connection only. Templates replace the full Command draft as a convenience, not a saved provider setting. Do not parse handler flags, add credentials, probe for adapters, or use the results as evidence that another configuration has been checked. The owner-backed connection surface supplies state and actions; this renderer never starts work from a render or effect.

Pending in #388: wire the controls into Settings > Connections after the Core branch publishes its contract. The component-level fixtures are not an IPC compatibility proof. Picker rows are a separate slice.

Studio #388 task checkpoint: a saved agent uses only its published stage-one owner facts. The primary check never sends a prompt. The optional reply action remains renderer-only until Core publishes the explicit operation. Closed or replaced owner contexts cannot display old check receipts.
