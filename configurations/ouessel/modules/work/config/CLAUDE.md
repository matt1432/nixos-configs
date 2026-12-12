# Personal preferences

These override the installed LANDR skills, which are reinstalled from LANDR.AgenticWorkflow and can't carry local edits.

- **QA description:** wrap the whole ticket in one fenced ```markdown code block so I can copy the raw Markdown into JIRA. The block holds only the ticket and starts with `**Context**`. This replaces the skill's "raw, unfenced Markdown" check.
- **Branch names** follow the convention for every branch you create or push, not only in `open-pr`: the repo's own documented convention when it has one (AGENTS.md, CONTRIBUTING, PR template), otherwise LANDR's `<prefix>/<TICKET>-<slug>` from `open-pr` (`fix/CORE-1234-retry-on-expired-token`). Ask me for the ticket rather than invent one. A worktree or session branch with a generated name gets renamed (`git branch -m`) before its first push.
- **Grilling:** the LANDR grilling skills say "Don't block on it". My grilling preference in `~/.claude/rules/preferences.md` replaces that.
