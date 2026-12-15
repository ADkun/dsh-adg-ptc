---
name: simple-this-time
description: "For this request only, take the shortest simple path and skip verification."
disable-model-invocation: true
---

# Simple, this time

This applies only to the one user request whose message carries `/simple-this-time`: from that message until you give your final answer to it. The mode then ends. Any later user message—even a follow-up, correction, or addition to the same task—is a new request, and every normal rule applies again. If you delegate any part of this request to subagents, tell each one in its brief to follow these same rules.

This skill governs how you do the work, not how you reply. Keep the final reply exactly what you would normally give, so the user can judge the quality of the result.

For this request:

- Take the shortest, simplest path that gets the requested result. Do only what is needed to produce it: no extra exploration, opportunistic refactors, unrequested improvements, polish, or decoration.
- Do not verify. Run no tests, checks, or self-reviews; spawn no verification or adversarial subagents; do no real-world acceptance pass; and skip the pre-delivery checklist.
- Skip repository process and bookkeeping that does not directly produce the requested result, including index lookups and write-backs, documentation checks, and syncing counts or docs.
- These rules override verification gates and process ceremony for this request. They do not lower the bar for the result: correctness, safety, hard red lines, and the user's explicit requirements still hold. If a path would produce a wrong or broken result, take the correct path; just do not verify after the fact. If the user's actual request is to verify or check something, do it—that is the task, not post-hoc verification. If the user explicitly invokes another skill as well, keep its core substance; only verification and ceremony are waived here.
