---
name: writing-plans
description: "A design is agreed and the work has several steps: write the plan as kanban tasks."
---

# Writing Plans

## Overview

Write implementation plans for an engineer who has not seen this codebase or this spec. Assume they write idiomatic code in the project's language once they know the exact interface and the exact test, and that they will make a reasonable choice wherever the plan leaves one open. What they cannot know is what you decided: which files, which names and signatures, which values from the spec, which tests prove each task. Document those. Give them the whole plan as bite-sized tasks. DRY. YAGNI. TDD. Frequent commits.

**Announce at start:** "I'm using the writing-plans skill to create the implementation plan."

**The plan lives on the kanban.** It is not a file. A plan is one **plan header task** plus one task per unit of work, all under the approved spec (`kanban_list_specs` finds it). The board is what survives compaction, what the user watches, and what another agent resumes from.

**Context:** execution happens in the pane Devia gave the session or, if there is none, on a work branch you create from `dev`/`develop` (or `main`/`master`) (see `isolating-work`); a plan never creates a worktree.

## Scope Check

If the spec covers multiple independent subsystems, it should have been broken into sub-project specs during brainstorming. If it wasn't, suggest breaking this into separate plans, one per subsystem. Each plan should produce working, testable software on its own.

## File Structure

Before defining tasks, map out which files will be created or modified and what each one is responsible for. This is where decomposition decisions get locked in.

- Design units with clear boundaries and well-defined interfaces. Each file should have one clear responsibility.
- You reason best about code you can hold in context at once, and your edits are more reliable when files are focused. Prefer smaller, focused files over large ones that do too much.
- Files that change together should live together. Split by responsibility, not by technical layer.
- In existing codebases, follow established patterns. If the codebase uses large files, don't unilaterally restructure; but if a file you're modifying has grown unwieldy, including a split in the plan is reasonable.

This structure informs the task decomposition. Each task should produce self-contained changes that make sense independently.

## Task Right-Sizing

A task is the smallest unit that carries its own test cycle and is worth a fresh reviewer's gate. When drawing task boundaries: fold setup, configuration, scaffolding and documentation steps into the task whose deliverable needs them; split only where a reviewer could meaningfully reject one task while approving its neighbor. Each task ends with an independently testable deliverable.

## Step Granularity

**Each step is one action with a checkable result:**
- "Write the failing test" - step
- "Run it to make sure it fails" - step
- "Implement the minimal code to make the test pass" - step
- "Run the tests and make sure they pass" - step
- "Commit" - step

## The Plan Header Task

Create it first, with `kanban_create_task`: title `Plan header: <feature>`, the spec's id, column `backlog` (it is read, never executed). Its body is:

```markdown
**Goal:** [One sentence describing what this builds]

**Architecture:** [2-3 sentences about approach]

**Tech Stack:** [Key technologies/libraries]

## Global Constraints

[The spec's project-wide requirements: version floors, dependency limits,
naming and copy rules, platform requirements. One line each, with exact
values copied verbatim from the spec. Every task's requirements implicitly
include this section.]

## Review Focus

[The five input classes or failure modes the spec implies but no task's
tests exercise that are most likely to bite a person using this software.
One line each, naming the input or condition and the behavior a reasonable
person would expect, most likely first. The spec is a vision document: it
says what the software must do, not everything it will meet, and its
silence on an input is not permission for that input to break the program.
Write the list here, once, with the spec in front of you. Then, for each
line, add the test that pins it to the task that owns the code, in that
task's own step style.

For a sensitive-tier spec (see `brainstorming/references/sizing.md`) this
section has one line per security trigger the change touches, each with
the test that pins it.]
```

## Task Structure

One `kanban_create_task` per task: title `Task N: [Component Name]`, the spec's id, column `todo`, `dependsOn` naming the tasks whose output it consumes (that is what orders execution), and this body:

````markdown
**Plan header:** T-<id of the plan header task>

**Files:**
- Create: `exact/path/to/file.py`
- Modify: `exact/path/to/existing.py:123-145`
- Test: `tests/exact/path/to/test.py`

**Interfaces:**
- Consumes: [what this task uses from earlier tasks: exact signatures]
- Produces: [what later tasks rely on: exact function names, parameter
  and return types. A task's implementer sees only their own task; this
  block is how they learn the names and types neighboring tasks use.]

- [ ] **Step 1: Write the failing test**

```python
def test_specific_behavior():
    result = function(input)
    assert result == expected
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/path/test.py::test_name -v`
Expected: FAIL with "function not defined"

- [ ] **Step 3: Implement `function(input: InputType) -> ResultType` in `exact/path/to/file.py`**

One line on the approach when the signature and the test leave a choice
(which library call, which data structure); a code block only for an
algorithm they do not determine.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/path/test.py::test_name -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add tests/path/test.py src/path/file.py
git commit -m "feat: add specific feature"
```
````

The task body IS the brief: whoever executes the task, you or a fresh subagent, reads it with `kanban_get_task` and needs nothing else.

## What a Step Contains

A step is done when the implementer can write exactly one reasonable thing from it. That is the whole requirement: unambiguous, not complete. Each kind of step carries what makes it unambiguous and nothing more:

- **A test step:** the test's name and its assertions, as code, with the spec's exact values in them.
- **A code step:** the exact signature (name, parameters, return type), the file it lives in, and the specific values the spec pins. The implementer writes the body. A body appears only for an algorithm the signature and tests do not determine, or for exact copy the spec fixes.
- **A verification step:** the command to run and the output that means it passed.
- **A reference to another task:** that task's Interfaces block says what to use; the plan does not repeat that task's code.

A plan is the set of decisions the implementer cannot make alone. A plan longer than the code it describes has written the code instead. Lines that decide nothing ("TBD", "handle edge cases", "add appropriate validation", "write tests for the above", a type or function no task defines) are the opposite failure, and the self-review catches both.

## Self-Review

After creating the complete plan, look at the spec with fresh eyes and check the plan against it (`kanban_list` shows the tasks; `kanban_get_task` reads one). This is a checklist you run yourself, not a subagent dispatch.

**1. Spec coverage:** Skim each section/requirement in the spec. Can you point to a task that implements it? List any gaps.

**2. Step scan:** Every step must let the implementer write exactly one reasonable thing, and no step may carry more than that: a line that decides nothing is a gap, a function body the signature and tests already determine is a transcript. Fix both.

**3. Type consistency:** Do the types, method signatures and property names you used in later tasks match what you defined in earlier tasks? A function called `clearLayers()` in Task 3 but `clearFullLayers()` in Task 7 is a bug.

**4. Review Focus:** For each input class or failure mode the spec implies, is there a task whose tests exercise it? The five uncovered ones most likely to bite a person go in the Review Focus section, and each line there gets its test added to the owning task. An empty section means you checked and found none, not that you skipped the check. For a sensitive-tier spec, every trigger the change touches has its line and its test (`brainstorming/references/sizing.md`).

**5. Proportion:** Compare the plan's length to the spec's. A plan several times longer than the spec it implements is a transcript of the program, not a plan. If code blocks are most of the document, replace bodies with signatures, test names and assertions, and check that each step is still unambiguous.

If you find issues, fix them with `kanban_update_task`. No need to re-review: just fix and move on. If you find a spec requirement with no task, add the task.

## Execution Handoff

The plan is approved with the plan card, not with a link: call `devia_plan_approve` with the plan as markdown (what the spec asks for, the tasks by id, the risks) and `steps` set to the task titles in order. If cards aren't offered (only then), summarize the plan in plain text and ask the user to confirm; end your turn. Any other question you have for the user while planning also goes through `devia_ask_user` whenever it is offered.

Say in the plan which execution approach you recommend and why, in one sentence from the plan itself: how much the tasks depend on each other's interfaces, how many there are, what a shipped mistake would cost.

- **Subagent-driven** (`subagent-driven-development`): a fresh subagent implements each task and a fresh reviewer checks it before the next one starts, then a whole-branch review at the end. Most thorough; costs a fresh context per task and per review. Needs a subagent tool.
- **Inline** (`executing-plans`): you implement every task yourself in this session, then one fresh reviewer checks the whole branch. Cheapest and fastest; no independent review until the end. The only option when you have no subagent tool.

The user's decision on the card starts the work: approving switches Devia to apply mode and queues the next turn with the plan in it. If they keep planning with a comment, change the tasks on the board (`kanban_update_task`; never a second spec or a second set of tasks) and ask again.
