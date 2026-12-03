# Integrations

| Integration | Demonstrated scope |
| --- | --- |
| Claude Code, Codex | First-party runtimes connected over scoped MCP. Agent reports and cross-runtime context readback were recorded in a local test. |
| Gmail | Dedicated test mailbox read and unsent draft verified. |
| GitHub | Dedicated test reads and one approved title-only milestone update with separate readback. Integrated test used bounded GitHub CLI IO with the production adapter and decision engine. |
| Wispr Flow | Independent exact meeting-summary retrieval, native persistence and recorder-closed repeat deduplication. A founder separately confirmed the business context and approved a local resolution. |
| Viktor | Read-only adapter verified with controlled MCP responses. Live credentials and entitlement are unverified. |
| Happenstance, Grok Bot | Documented or proposed, with no verified connection. |

Direct reads are opt-in command-line operations with narrowly scoped configuration. The integrations view shows recorded workspace receipts and whether background synchronization is available. A recorded receipt provides historical evidence. The server has no current online status for the standalone direct adapters.

The public demo contacts no provider. The sample launch configures no external connector and exercises the authorization boundary with synthetic data. Optional Ollama extraction and opt-in hosted OpenAI or Anthropic adapters are separate from deterministic local and browser workflows.
