---
name: setup-pstack
description: Read-only DSH note for /setup-pstack. DSH chooses pstack models with the Adg settings submodel switch, not a model-rule file.
disable-model-invocation: true
---

# Setup pstack (DSH)

This is a read-only page. It writes no files and changes no settings.

Upstream pstack writes a model rule per role. DSH has no such rule. Use Adg 设置 → 子模型选择 instead.

- When the switch is on, a delegate call may name its own `provider`, `model`, and `reasoning_effort`. Use those fields only for that delegation and only for names your DSH install offers. Never invent a model.
- When the switch is off, every delegate inherits the parent model. Omit those fields.
- There is no per-role model table. Every skill reads none; a role without a choice inherits the parent.

DSH: 无此步。Upstream setup also offered to create verification skills after writing its rule. Invoke /create-verification-skill or /create-formal-verification-skill when you want one instead.
