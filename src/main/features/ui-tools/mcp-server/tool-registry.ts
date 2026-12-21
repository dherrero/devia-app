import {
  UI_TOOL_KIND,
  UI_TOOL_NAMES,
  uiToolFromPublicName,
  uiToolPublicName,
  type UiToolCatalogEntry,
  type UiToolKind,
  type UiToolName,
} from '../../../../shared/domain/ui-tools';

/**
 * The tool surface of the `devia-ui` MCP server (S-25).
 *
 * A definition is DATA — schema, description and blocking kind. The behaviour
 * is uniform and lives in `ui-tools-call.ts`: a blocking tool writes a request
 * and waits for the user; a fire-and-forget tool writes a signal and returns.
 * That uniformity is the whole point of collapsing eight would-be servers into
 * one.
 */

export interface UiToolDef {
  name: UiToolName;
  publicName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  kind: UiToolKind;
}

/** Shape advertised over `tools/list`. */
export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const askUserSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      description: 'One entry per question. Ask everything you need in a single call.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Optional stable id for this question.' },
          header: { type: 'string', description: 'Short title shown above the question.' },
          question: { type: 'string', description: 'The question, as the user reads it.' },
          context: {
            type: 'string',
            description: 'Markdown shown in the card: the design/plan being approved.',
          },
          multiSelect: { type: 'boolean', description: 'Allow picking more than one option.' },
          options: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', description: 'The option, as the user reads it.' },
                description: { type: 'string', description: 'Optional one-line rationale.' },
              },
              required: ['label'],
            },
          },
        },
        required: ['question', 'options'],
      },
    },
  },
  required: ['questions'],
};

const todoSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      minItems: 1,
      description: 'The COMPLETE step list. Always send every step, not a delta.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          text: { type: 'string', description: 'The step, as the user reads it.' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'done'] },
        },
        required: ['text'],
      },
    },
  },
  required: ['items'],
};

const planApproveSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'One-line summary of the plan.' },
    plan: { type: 'string', description: 'The plan itself, as markdown.' },
    risks: { type: 'string', description: 'What could go wrong, in one or two lines.' },
    filesTouched: { type: 'array', items: { type: 'string' } },
    steps: {
      type: 'array',
      items: { type: 'string' },
      description: 'The steps, in order. You will report progress on them with devia_todo.',
    },
  },
  required: ['plan'],
};

const requestReviewSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    intro: { type: 'string', description: 'What you changed and what to look at.' },
    paths: {
      type: 'array',
      items: { type: 'string' },
      description: 'Narrow the diff to these paths. Omit to review everything you changed.',
    },
  },
};

const confirmSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    action: { type: 'string', description: 'The exact action you are about to perform.' },
    detail: { type: 'string', description: 'Why it is needed and what it affects.' },
    danger: {
      type: 'boolean',
      description: 'True when the action is destructive or irreversible.',
    },
  },
  required: ['action'],
};

const pickSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    intro: { type: 'string', description: 'What the user is choosing and why.' },
    multiple: { type: 'boolean' },
    filter: { type: 'string', enum: ['file', 'dir', 'any'] },
    root: { type: 'string', description: 'Subdirectory to start from, relative to the project.' },
  },
};

const notifySchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    body: { type: 'string' },
    level: { type: 'string', enum: ['info', 'warn', 'error'] },
  },
  required: ['title'],
};

const skillSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: ['list', 'load'] },
    name: { type: 'string', description: 'Skill name, or `<skill>/<file>` for a file bundled with it. Required for `load`.' },
  },
  required: ['op'],
};

const sendFileSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    path: { type: 'string' },
    caption: { type: 'string' },
    as: { type: 'string', enum: ['auto', 'document', 'photo'] },
  },
  required: ['path'],
};

const reviewDualSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    taskId: { type: 'string', description: 'Kanban task id, e.g. T-12.' },
    baseSha: { type: 'string', description: 'Optional start commit (hex).' },
  },
  required: ['taskId'],
};

const spawnAgentSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    role: { type: 'string', enum: ['implementer', 'reviewer'] },
    taskId: { type: 'string', description: 'Kanban task id, e.g. T-12.' },
  },
  required: ['role', 'taskId'],
};

const assignAgentsSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    roles: { type: 'array', items: { type: 'string', enum: ['implementer', 'reviewer'] } },
    reassign: { type: 'boolean', description: 'Ask again even if this project already has an answer.' },
  },
};

const routinesSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: ['list', 'create', 'update', 'set_enabled', 'delete', 'runs'] },
    id: { type: 'string' },
    name: { type: 'string' },
    schedule: {
      type: 'object',
      description: 'kind: once{at ms}|daily{time HH:mm}|weekly{days 0-6,time}|interval{everyHours}|cron{expr}',
    },
    action: { type: 'object', description: 'kind: prompt{text}|kanban{specId}' },
    agentId: { type: 'string' },
    isolate: { type: 'boolean' },
    enabled: { type: 'boolean' },
  },
  required: ['op'],
};

const waitSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    seconds: { type: 'number', description: 'Max 7200.' },
    until: { type: 'string', description: 'ISO-8601 time WITH zone.' },
  },
};

const DEFS: Record<UiToolName, Omit<UiToolDef, 'publicName' | 'kind'>> = {
  ask_user: {
    name: 'ask_user',
    description:
      'Ask the Devia user a question and WAIT for the answer. ' +
      'ALWAYS use this tool for EVERY question for the user: choices, approvals, yes/no and also ' +
      'open-ended ones (offer likely answers as options). ' +
      'NEVER ask in plain text instead. ' +
      'Renders as a clickable card and blocks until the user answers, so the answer comes back within the same turn.',
    inputSchema: askUserSchema,
  },
  todo: {
    name: 'todo',
    description:
      'Publish or update your step list so the user can follow your progress. ' +
      'Send the COMPLETE list every time — it replaces the previous one. ' +
      'Returns immediately; it never blocks and never asks anything.',
    inputSchema: todoSchema,
  },
  plan_approve: {
    name: 'plan_approve',
    description:
      'Submit your plan for the user to approve, and WAIT for their decision. ' +
      'Use it when you have finished planning, instead of starting to edit files. ' +
      'The user can keep planning (with a comment) or accept it: apply mode, with or without permission prompts.',
    inputSchema: planApproveSchema,
  },
  request_review: {
    name: 'request_review',
    description:
      'Ask the user to review your diff line by line and WAIT for their comments. ' +
      'Opens the Cambios view in Devia; the user comments on specific lines and those ' +
      'comments come back as the tool result. Use it after a non-trivial change.',
    inputSchema: requestReviewSchema,
  },
  confirm: {
    name: 'confirm',
    description:
      'Ask the user to confirm a destructive or irreversible action, and WAIT. ' +
      'Use it before mass deletions, force pushes, dropping data, or anything you cannot undo.',
    inputSchema: confirmSchema,
  },
  pick: {
    name: 'pick',
    description:
      'Ask the user to choose files or directories from the project tree, and WAIT. ' +
      'Use it instead of listing a dozen candidates in text and asking which one.',
    inputSchema: pickSchema,
  },
  notify: {
    name: 'notify',
    description:
      'Send the user a desktop (and Telegram, when connected) notification. ' +
      'Use it when a long run finishes or needs attention. Returns immediately.',
    inputSchema: notifySchema,
  },
  skill: {
    name: 'skill',
    description:
      'List the skills and sub-agents Devia manages for this project, or load one in full ' +
      '(a sub-agent loads as a role to take on). `op: "list"` first, then `op: "load"`.',
    inputSchema: skillSchema,
  },
  send_file: {
    name: 'send_file',
    description:
      "Send a file from the project to the user's Telegram chat. Delivered after your reply. " +
      'Use for screenshots, reports, exports the user asked for. ' +
      'Paths relative to the working directory. Max 50 MB; secrets are refused.',
    inputSchema: sendFileSchema,
  },
  spawn_agent: {
    name: 'spawn_agent',
    description:
      'Hand ONE kanban task to a worker of another agent and WAIT for its report. ' +
      'The worker has no context of this conversation and works in its own worktree: the task on the board is its whole brief. ' +
      'Returns a report that starts with STATUS.',
    inputSchema: spawnAgentSchema,
  },
  review_dual: {
    name: 'review_dual',
    description:
      'Have two different agents independently review your COMMITTED work on one kanban task, and WAIT. ' +
      'Returns approved (both approve), concerns, or incomplete (not reviewed: never approve it yourself, ask the user).',
    inputSchema: reviewDualSchema,
  },
  assign_agents: {
    name: 'assign_agents',
    description:
      'Ask the user which agent should implement and which should review the tasks of your plan, and WAIT. ' +
      'Call it once, before devia_plan_approve, with the roles your plan uses. ' +
      'The answer is saved for this project, so it asks only about what is not answered yet.',
    inputSchema: assignAgentsSchema,
  },
  routines: {
    name: 'routines',
    description:
      'Manage this project\'s scheduled routines (unattended, yolo). Create only when the user asked for recurring work. ' +
      'You can change only the ones you created (max 10, runs >= 1h apart, no pull requests).',
    inputSchema: routinesSchema,
  },
  wait: {
    name: 'wait',
    description:
      'Wait `seconds` or until an hour, max 2 h per call (chain for longer). ' +
      'Use it instead of `sleep` in Bash: Devia kills a process silent for 5 min.',
    inputSchema: waitSchema,
  },
};

export const UI_TOOL_REGISTRY: Record<UiToolName, UiToolDef> = UI_TOOL_NAMES.reduce(
  (acc, name) => {
    acc[name] = {
      ...DEFS[name],
      publicName: uiToolPublicName(name),
      kind: UI_TOOL_KIND[name],
    };
    return acc;
  },
  {} as Record<UiToolName, UiToolDef>,
);

export function toMcpTool(def: UiToolDef): McpToolDescriptor {
  return { name: def.publicName, description: def.description, inputSchema: def.inputSchema };
}

/**
 * `tools/list` payload. The subset is decided by the RUNNER and delivered on
 * argv, never inferred here: the advertised set must be stable for the whole
 * run or the agent's cached prompt prefix changes mid-conversation.
 */
export function advertisedUiTools(enabled: readonly UiToolName[]): McpToolDescriptor[] {
  const seen = new Set<UiToolName>();
  const out: McpToolDescriptor[] = [];
  // Iterate the canonical order, not the caller's, so the same set always
  // serialises identically (a reordered `tools/list` would break the cache).
  for (const name of UI_TOOL_NAMES) {
    if (!enabled.includes(name) || seen.has(name)) continue;
    seen.add(name);
    out.push(toMcpTool(UI_TOOL_REGISTRY[name]));
  }
  return out;
}

/**
 * The catalog the settings panel renders, costs included. Measured against the
 * SAME serialisation `tools/list` sends, so the number the user sees is the
 * number they actually pay per turn.
 */
export function uiToolCatalog(): UiToolCatalogEntry[] {
  return UI_TOOL_NAMES.map((name) => {
    const def = UI_TOOL_REGISTRY[name];
    return {
      name,
      publicName: def.publicName,
      description: def.description,
      kind: def.kind,
      schemaChars: JSON.stringify(toMcpTool(def)).length,
    };
  });
}

/** Parse a `--tools a,b,c` argv value, dropping anything unknown. */
export function parseToolList(csv: string): UiToolName[] {
  const out: UiToolName[] = [];
  for (const raw of csv.split(',')) {
    const name = uiToolFromPublicName(raw.trim());
    if (name !== null && !out.includes(name)) out.push(name);
  }
  return out;
}
