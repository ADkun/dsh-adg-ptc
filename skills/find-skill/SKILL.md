---
name: find-skill
description: Find the right skill for a task among every installed skill, including skills the model cannot see. Type /find-skill with what you want to do (Adg PTC mode).
disable-model-invocation: true
---

# Find skill

In Adg PTC mode, call `list_all_skills` first, then pick the best skill or skills for the task from its result and load them with the `skill` tool. In other modes `list_all_skills` is not available.
