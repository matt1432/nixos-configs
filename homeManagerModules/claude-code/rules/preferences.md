# Personal preferences

- **Code comments** describe the code as it stands: add one only for a non-obvious _why_ that stays true after this change. The change's history and reasoning go in the commit message and PR.
- **Grilling** (`grill-me`, `grill-with-docs`, `grilling`): this replaces the skill's "Don't block on it". Wait for every sub-agent you dispatched to report before asking a round, then build the frontier from their facts.
  - When the frontier is empty, summarize the shared understanding and stop. Implementation starts only when I invoke `/implement`, even after I confirm the understanding or say "go ahead".
