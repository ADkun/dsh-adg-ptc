---
name: poteto-help
description: Guides users through pstack setup, /poteto-mode, and picking the skill, playbook, or principle for a task. Type /poteto-help with a question.
disable-model-invocation: true
---

# Poteto help

Answer the user's question about pstack, hand them a prompt they can send, and link the file the answer came from. For a help question, don't start the work. The user asked how, and a pstack run spends real tokens, so let them send the prompt.

A message that asks for work, such as "use pstack to fix this bug", is not a help question. First read `${DSH_HOME:-~/.dsh}/skills/poteto-mode/SKILL.md`, then do the work under it; mention once that DSH has no persistent mode and each new task starts with `/poteto-mode`.

This file maps questions to the skills that hold the answers. Those files own the details. Read the file you route to before you quote it, and trust it when it disagrees with this map. For a file outside this skill set, cite the pinned upstream source: `https://github.com/cursor/plugins/blob/6e5454d3122958dd6a90e7299668a37cf2440ec3/pstack/` followed by its path.

## Find out what they need

Infer the need from the message and the conversation. A named situation, such as "which skill reviews a PR?", goes straight to its section. If the need is still unclear, ask one multiple-choice question with these options, then answer only the section they pick:

- Get set up
- Start a task with `/poteto-mode`
- Pick a skill for a situation
- Fix a run that went wrong
- Make pstack my own

Check the state that changes the answer, and mention it only when it does:

- DSH has no model-rule file. Adg 设置 → 子模型选择 decides whether `delegate` calls may set `provider` / `model` / `reasoning_effort`. When it is off, every delegate inherits the parent model.
- No `verify-*` skill or other app harness in the project means agents have no scripted way to drive the app. Mention `/create-verification-skill` when the question is about proving a change works.
- No formal verification skill in the project means no property is checked past what tests reach. Mention `/create-formal-verification-skill` when the question is about a race, an invariant, or another case tests rarely hit. When one exists and the code it covers changed after the commit it records as last in sync, mention `/maintain-formal-verification-skill` if the question touches that code.

When Adg 设置 → 子模型选择 is off and model choice matters, mention once per chat that DSH delegates inherit the parent model until the user turns the switch on. `/setup-pstack` is a read-only note, not a setup step.

## Get set up

1. Install this repo's `skills/` folder to `${DSH_HOME:-~/.dsh}/skills/` with the repo installer. DSH has no plugin marketplace command.
2. First read `${DSH_HOME:-~/.dsh}/skills/setup-pstack/SKILL.md`, then follow it (/setup-pstack). It is a read-only note: DSH has no model-rule file. Model choice lives in Adg 设置 → 子模型选择.
3. Start a real task with `/poteto-mode`, a goal, and a check that can pass or fail.

Every skill is invoked manually: type `/name`, or tell the agent to load it with the `skill` tool. DSH does not load skills from the user's words; `/poteto-mode` loads the skills its playbook steps call.

If cost is the worry, pstack spends extra tokens on subagents and review panels. Turn Adg 设置 → 子模型选择 off to make every delegate inherit the parent model. Save `/poteto-mode` for work that needs rigor.

DSH: 无此步 for Custom Mode and `/loop`; start each task with `/poteto-mode` again. Upstream also installs in Cursor and Claude Code; those instructions do not apply to this DSH copy.

## Start a task with `/poteto-mode`

`/poteto-mode` matches the task to a playbook, copies its steps into `todo_write`, and reads the other skills as the steps need them. A good prompt states the goal and how to tell it's done. It doesn't list skills, because a hand-written sequence tends to drop or reorder steps the playbook would keep. Read [`references/prompting.md`](references/prompting.md) before you help word one.

`/poteto-mode` applies to one message in DSH; there is no persistent mode to start. Start each new task with `/poteto-mode` again.

`/poteto-mode` uses `delegate` for the subagents its playbook steps spawn. To give a subagent the same style, put the text of `${DSH_HOME:-~/.dsh}/skills/poteto-mode/poteto-agent.md` in `delegate.persona`, and make the first line of `delegate.prompt` exactly `Read ${DSH_HOME:-~/.dsh}/skills/poteto-mode/worker.md before anything else.`

## Pick a skill

The default answer is `/poteto-mode`, which runs most of the others when its steps need them. Name a skill directly when the user wants more or less of something than the playbook gives. Read the skill before you recommend it, and give one example prompt.

| The user wants to | Skill |
|---|---|
| Do any non-trivial task with rigor | First read `${DSH_HOME:-~/.dsh}/skills/poteto-mode/SKILL.md`, then follow it (/poteto-mode) |
| Check that the agent understood their goal and the problem before it starts | First read `${DSH_HOME:-~/.dsh}/skills/in-your-own-words/SKILL.md`, then follow it (/in-your-own-words) |
| Get a prompt rewritten deeper, not bigger, before sending it: what a top professional would add, their raw material and methods, and an outside check. It returns the prompt and doesn't do the task | First read `${DSH_HOME:-~/.dsh}/skills/sharpen/SKILL.md`, then follow it (/sharpen) |
| Learn the expert words for what they're building, including words borrowed from neighboring fields, with every cited source checked, and get their description rewritten with them | First read `${DSH_HOME:-~/.dsh}/skills/reframe/SKILL.md`, then follow it (/reframe) |
| Know how code works now, or where new code should live | First read `${DSH_HOME:-~/.dsh}/skills/how/SKILL.md`, then follow it (/how) |
| Know why code is shaped this way, or where a number came from | First read `${DSH_HOME:-~/.dsh}/skills/why/SKILL.md`, then follow it (/why) |
| Understand a change or subsystem, explained plainly | First read `${DSH_HOME:-~/.dsh}/skills/teach/SKILL.md`, then follow it (/teach) |
| Catch up on their own recent work on a topic | First read `${DSH_HOME:-~/.dsh}/skills/recall/SKILL.md`, then follow it (/recall) |
| Catch up on what changed in this chat since their last message, in plain words and small visuals, with every item waiting on them listed and decidable from the reply alone | First read `${DSH_HOME:-~/.dsh}/skills/ketchup/SKILL.md`, then follow it (/ketchup) |
| Catch up like `/ketchup`, in a short subtitled video of slides, with the waiting calls as text under it | First read `${DSH_HOME:-~/.dsh}/skills/ketchup-video/SKILL.md`, then follow it (/ketchup-video) |
| Know what a small diff could break outside itself | First read `${DSH_HOME:-~/.dsh}/skills/blast-radius/SKILL.md`, then follow it (/blast-radius) |
| Settle types and module shape before code that crosses a function boundary | First read `${DSH_HOME:-~/.dsh}/skills/architect/SKILL.md`, then follow it (/architect) |
| Get several attempts at one brief, merged into the best one | First read `${DSH_HOME:-~/.dsh}/skills/arena/SKILL.md`, then follow it (/arena) |
| Run parallel checks over slices, or race workers, with delegates | First read `${DSH_HOME:-~/.dsh}/skills/swarm/SKILL.md`, then follow it (/swarm) |
| Have different models review a diff and try to break it | First read `${DSH_HOME:-~/.dsh}/skills/interrogate/SKILL.md`, then follow it (/interrogate) |
| Fix a bug test-first when a cheap local test exists | First read `${DSH_HOME:-~/.dsh}/skills/tdd/SKILL.md`, then follow it (/tdd) |
| Apply TypeScript rules to `.ts` or `.tsx` work | First read `${DSH_HOME:-~/.dsh}/skills/typescript-best-practices/SKILL.md`, then follow it (/typescript-best-practices) |
| Strip comments before review, using a reviewer that didn't write them | First read `${DSH_HOME:-~/.dsh}/skills/no-comments/SKILL.md`, then follow it (/no-comments) |
| Clean AI tells out of prose | First read `${DSH_HOME:-~/.dsh}/skills/unslop/SKILL.md`, then follow it (/unslop) |
| Write docs, an RFC, a README, a PR description, or a commit message to a standard | First read `${DSH_HOME:-~/.dsh}/skills/technical-writing/SKILL.md`, then follow it (/technical-writing) |
| Hear the last reply again in plain words | First read `${DSH_HOME:-~/.dsh}/skills/bro/SKILL.md`, then follow it (/bro) |
| Give agents a scripted way to drive the app and prove behavior | First read `${DSH_HOME:-~/.dsh}/skills/create-verification-skill/SKILL.md`, then follow it (/create-verification-skill) |
| Bring a verification skill and its feature map back in line with the app | First read `${DSH_HOME:-~/.dsh}/skills/maintain-verification-skill/SKILL.md`, then follow it (/maintain-verification-skill) |
| Formally verify a race, invariant, or other property that tests rarely reach | First read `${DSH_HOME:-~/.dsh}/skills/create-formal-verification-skill/SKILL.md`, then follow it (/create-formal-verification-skill) |
| Bring a formal verification back in line after the code it covers changed, and learn whether a failure is drift or a bug | First read `${DSH_HOME:-~/.dsh}/skills/maintain-formal-verification-skill/SKILL.md`, then follow it (/maintain-formal-verification-skill) |
| Show a TLA+ model or a Lean 4 proof as Mermaid charts, with the shortest path to each rule break or unproven gap | First read `${DSH_HOME:-~/.dsh}/skills/statechart/SKILL.md`, then follow it (/statechart) |
| Vet a performance number before reporting or acting on it | First read `${DSH_HOME:-~/.dsh}/skills/benchmark-checklist/SKILL.md`, then follow it (/benchmark-checklist) |
| Run a large or cross-cutting change, or one to review after stepping away | First read `${DSH_HOME:-~/.dsh}/skills/figure-it-out/SKILL.md`, then follow it (/figure-it-out) |
| Keep a decision log during a run, and review it afterward | First read `${DSH_HOME:-~/.dsh}/skills/show-me-your-work/SKILL.md`, then follow it (/show-me-your-work) |
| Read where DSH model choice lives | First read `${DSH_HOME:-~/.dsh}/skills/setup-pstack/SKILL.md`, then follow it (/setup-pstack) |
| Turn their own working habits into a personal mode skill | First read `${DSH_HOME:-~/.dsh}/skills/automate-me/SKILL.md`, then follow it (/automate-me) |
| Turn what a finished task taught into skill edits | First read `${DSH_HOME:-~/.dsh}/skills/reflect/SKILL.md`, then follow it (/reflect) |
| Stop agents from repeating the same mistakes in this repo | First read `${DSH_HOME:-~/.dsh}/skills/correct/SKILL.md`, then follow it (/correct) |
| Audit agent-facing prose, replace enforceable rules with code and checks, and prune the rest by blinded ablation | First read `${DSH_HOME:-~/.dsh}/skills/no-prose/SKILL.md`, then follow it (/no-prose) |
| Build a page whose buttons wake a Grok Bot over a webhook | First read `${DSH_HOME:-~/.dsh}/skills/make-bot-ui/SKILL.md`, then follow it (/make-bot-ui) |
| Find their way around pstack | `/poteto-help` |

If a skill directory next to this one is missing from the table, read its frontmatter and route by its description. The `principle-*` directories are covered under principles below.

Close calls:

- `/how` explains what the code does. `/why` explains the reasons. `/teach` runs one or both and explains the result plainly.
- `/arena` gives every worker the same brief and merges the best parts. `/swarm` splits work into slices or a race and returns one report.
- `/interrogate` reviews the diff. `/blast-radius` looks for breakage outside the diff and proves the one fact that makes the change safe.
- `/recall` rebuilds context across recent chats. `/ketchup` covers only this chat since the user's last message. Resuming one specific chat or branch is the Session pickup playbook.
- `/figure-it-out` designs one rigorous run. The Autonomous run playbook drives one task to a finish condition.
- `/correct` starts from recurring agent mistakes and encodes fixes. `/no-prose` audits existing docs, rules, and skills top-down and deletes prose that fails blinded ablation.

Not in pstack:

- DSH: 无此步 for `/deslop`, `control-cli`, and `control-ui` (they are upstream plugin tools, not shipped).
- DSH: 无此步 for `/loop`. Use the `create_skill` tool for skill authoring.
- pstack has no `/orchestrate` skill. If the slash menu shows `/orchestrate`, another plugin provides it.

## Playbooks and principles

Playbooks are step lists inside `/poteto-mode`, not skills, so they have no slash command. Inside `/poteto-mode`, describing the task picks one, and these phrases name one directly:

- "babysit this pr" or "check on pr 123" runs Babysit. It drives the PR to merge-ready and stops there. It doesn't merge unless the user asks to merge, land, or ship.
- "land the stack" runs Shipping.
- "take over this branch" runs Session pickup.
- "pause safely" runs Pause safely.
- "full autopilot on this queue" runs Autopilot-full. "autopilot, don't merge" runs Autopilot-stack.
- "run the eval playbook" runs Eval.

The Playbooks section of `poteto-mode` lists every playbook. Upstream guide page 6 covers opening, babysitting, and landing a PR; it is not part of this DSH copy.

pstack has no planning skill. DSH has no Plan Mode. For work that spans phases or stacked PRs, asking `/poteto-mode` for a plan runs the Multi-phase plan playbook at `${DSH_HOME:-~/.dsh}/skills/poteto-mode/playbooks/multi-phase-plan.md`; read it first, then follow it. It writes the plan and doesn't implement it. For a design question, the Prototype playbook or `/architect` settles it in code first.

Principles are one-rule skills that `/poteto-mode` reads and cites in its replies. The user rarely invokes one. They steer with the names instead, as in "apply prove it works. show me the real output." Typing `/principle-<name>` still loads one on demand. [Guide page 8](https://github.com/cursor/plugins/blob/6e5454d3122958dd6a90e7299668a37cf2440ec3/pstack/docs/guide/08-principles.md) lists them.

## Fix a run that went wrong

| Symptom | Fix |
|---|---|
| `/poteto-mode` stopped applying after a turn | It applies to one message. Start each task with `/poteto-mode` again. |
| A question got treated as the next step of the last task | Say "new task", or say the turn doesn't need the mode. |
| A new model choice had no effect | DSH reads `provider` / `model` / `reasoning_effort` from the `delegate` call, and only when Adg 设置 → 子模型选择 is on. |
| Runs cost more than expected | See the cost paragraph under Get set up. |
| A skill didn't load on its own | Only `/setup-pstack` loads from the user's words. The others load when the user types them or when `/poteto-mode` runs them, and it doesn't run every skill. |
| Parallel agents overwrote each other | Give each agent its own worktree or output directory; DSH has no cloud agents. |
| An overnight run moved but finished nothing | DSH has no `/loop`; give the run a check that can pass or fail, not a duration. |
| The reply claims success from a green build | Ask for the real command, flow, stored value, or profile. That's the prove-it-works principle. |

For a run that drifts, [`references/prompting.md`](references/prompting.md) has one-line steers. [Guide page 10](https://github.com/cursor/plugins/blob/6e5454d3122958dd6a90e7299668a37cf2440ec3/pstack/docs/guide/10-recipes-and-pitfalls.md) has more pitfalls and the recipes worth copying.

## Make pstack my own

- First read `${DSH_HOME:-~/.dsh}/skills/automate-me/SKILL.md`, then follow it: `/automate-me` drafts a personal mode skill from the user's own history, to use alongside `/poteto-mode`.
- First read `${DSH_HOME:-~/.dsh}/skills/reflect/SKILL.md`, then follow it: `/reflect` turns a session's lessons into skill edits the user approves.
- `/poteto-mode write a skill for <workflow>` runs the authoring playbook. The eval playbook tests a skill change blind.
- Fix a misbehaving skill in its own PR, not inside the feature work where it went wrong.

[Guide page 9](https://github.com/cursor/plugins/blob/6e5454d3122958dd6a90e7299668a37cf2440ec3/pstack/docs/guide/09-make-it-yours.md) covers each of these.

## Reply

Lead with the answer. Give at most one example prompt in a code block, adapted from [`references/recipes.md`](references/recipes.md) when one fits, then the link to that file. Keep it short unless the user asked for the whole map.
