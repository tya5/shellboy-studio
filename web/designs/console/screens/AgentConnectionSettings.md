# External agent Settings (#388)

Follows the approved Connections setup and check patterns: existing Field native selects and single-line input, SettingRow for the check and explicit quota action, Notice for failure, and FactList for read-only results. Reference comparisons: [Zed External Agents](https://zed.dev/docs/ai/external-agents) and [JetBrains Agent Client Protocol](https://www.jetbrains.com/help/ai-assistant/acp.html); see the issue's approved mocks for the Console layout.

Use these controls for an External agent connection only. Templates replace the full Command draft as a convenience, not a saved provider setting. Do not parse handler flags, add credentials, probe for adapters, or use the results as evidence that another configuration has been checked. The owner-backed connection surface supplies state and actions; this renderer never starts work from a render or effect.

Pending in #388: wire the controls into Settings > Connections after the Core branch publishes its contract. The component-level fixtures are not an IPC compatibility proof. Picker rows are a separate slice.

When #388 wires the form, use the Connections `ConfigEditor` admission owner (#380) for accepted owner/config scope, per-action reasons, and dispatch and settlement. Do not route an agent check through the model `connection.test` path or infer admission from a displayed connection name or a prior check result. Agent-specific operations remain unwired until their Core commands and facts are published.
