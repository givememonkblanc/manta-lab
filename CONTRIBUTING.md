# Contributing

Open an issue to ask a question, suggest a change or share a reproducible experiment. 한국어와 영어 기여를 환영합니다.

Keep changes focused and include a regression test for behavioral changes. Describe the expected behavior, the actual result and the exact checks you ran. Keep lockfiles local to the component.

| Directory | Checks from that directory |
|---|---|
| llmops, tide | `cargo test --locked && bun install --frozen-lockfile && bun run typecheck && bun test` |
| manta-arena | `cargo test --locked && bun test && bun verify.js` |
| manta-coral | `cargo test --locked && bun test && bun test ./tests/arena-integration.js && bun sources.js` |

Clone Fin into `fin/` first (see README). Coral, Arena and Tide read sibling directories, so keep the repository layout intact.

Keep the license boundaries in [NOTICE](NOTICE) and the data exclusions in [SECURITY.md](SECURITY.md) intact. Review the actual file list and any new binary assets before publishing.
