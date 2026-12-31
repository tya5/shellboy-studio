# Studio agent pointer

Studio writes a short pointer in its data directory (one neutral line naming the `studio-guide` Docs source) as a Core instruction layer; the agent guide and enrolled answers are installed with the other guides through `docs_source::generated_outputs`, so `shellboy docs search` reaches them. The desktop launcher passes the pointer via `serve --instructions` and the available guide and recipe folders via `--docs-source` only when it starts its own Core. The bridge-owned opt-out applies to the next managed launch and does not remove saved registrations. Studio does not write its guide settings to `config.toml` or change an owner it did not start. See the [user guide](../guides/user-guide.md) for manual setup and cleanup.

Historical validation (before launch inputs): isolated tests used a temporary Core owner and loopback mock provider to verify the retired `config.set` registration flow. Those runs are not evidence for the current launch contract.
