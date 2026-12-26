import * as fs from 'node:fs';
import * as path from 'node:path';

import type {
  SubAgent,
  SubAgentCliId,
} from '../../../../shared/domain/sub-agents';
import {
  resolveSubAgentTarget,
  type SubAgentTarget,
} from '../domain/agent-targets';
import { readJsonObject, writeFileAtomic } from '../../../shared/persistence/safe-file';
import { parseSubAgentFile, renderSubAgentFile, type ParsedSubAgentFile } from './frontmatter';

/**
 * Per-CLI writer that materialises a Devia sub-agent into the
 * matching agent's native location (#275).
 *
 * Three strategies:
 *   - markdown-copy   → write `<dir>/<name>.md` with the unified
 *                       frontmatter + body. Used by Claude, Cursor,
 *                       Gemini.
 *   - json-merge      → upsert under `<jsonParentKey>.<name>` with
 *                       a `__devia_managed: <name>` marker for
 *                       idempotent updates. Used by OpenCode and
 *                       Copilot.
 *   - slash-command   → write a Qwen-specific markdown file at
 *                       `.qwen/commands/<name>.md` with the slash-
 *                       command frontmatter shape.
 *
 * All writes go through temp-file + rename so a crash in the middle
 * never leaves the target file half-written.
 */

export const DEVIA_MANAGED_KEY = '__devia_managed';

export interface WriteResult {
  /** Files the writer touched (created / updated). */
  affectedFiles: string[];
}

export class SubAgentWriter {
  /** Materialise the sub-agent into every selected CLI. */
  syncAll(sub: SubAgent, projectPath: string, opts: { keepUserFiles?: boolean } = {}): WriteResult {
    const affected: string[] = [];
    const failed: string[] = [];
    for (const cli of sub.agents) {
      const target = resolveSubAgentTarget(cli, sub.name, projectPath);
      if (!target) continue; // codex → no-op (handled by use case)
      try {
        const own = userContent(target, sub.name);
        // A file Devia did not write is only replaced by content written in Devia.
        if (own && opts.keepUserFiles) continue;
        const extra = own?.frontmatter.extra ?? (target.file ? readParsed(target.file)?.frontmatter.extra : undefined);
        const kept = extra ? { ...sub, extra } : sub;
        affected.push(...this.writeOne(kept, target, cli, projectPath));
      } catch (err) {
        failed.push(`${cli}: ${(err as Error).message}`);
      }
    }
    if (failed.length > 0) throw new Error(failed.join('; '));
    return { affectedFiles: affected };
  }

  /** The first of these CLIs' files that the user wrote: it holds the newest text. */
  userFile(name: string, clis: ReadonlyArray<SubAgentCliId>, projectPath: string): ParsedSubAgentFile | null {
    for (const cli of clis) {
      const target = resolveSubAgentTarget(cli, name, projectPath);
      const own = target && target.strategy !== 'slash-command' ? userContent(target, name) : null;
      if (own) return own;
    }
    return null;
  }

  /** Remove the sub-agent from every CLI that previously hosted it. */
  removeAll(
    name: string,
    previousAgents: ReadonlyArray<SubAgentCliId>,
    projectPath: string,
  ): WriteResult {
    const affected: string[] = [];
    const failed: string[] = [];
    for (const cli of previousAgents) {
      const target = resolveSubAgentTarget(cli, name, projectPath);
      if (!target) continue;
      try {
        affected.push(...this.deleteOne(name, target, projectPath));
      } catch (err) {
        failed.push(`${cli}: ${(err as Error).message}`);
      }
    }
    if (failed.length > 0) throw new Error(failed.join('; '));
    return { affectedFiles: affected };
  }

  /** Returns the list of files the writer WOULD touch — used by the
   *  install use case to capture them in a snapshot BEFORE writing. */
  pathsForSync(sub: SubAgent, projectPath: string): string[] {
    const out: string[] = [];
    for (const cli of sub.agents) {
      const target = resolveSubAgentTarget(cli, sub.name, projectPath);
      if (!target) continue;
      out.push(...this.pathsForTarget(target));
    }
    return out;
  }

  pathsForRemove(
    name: string,
    previousAgents: ReadonlyArray<SubAgentCliId>,
    projectPath: string,
  ): string[] {
    const out: string[] = [];
    for (const cli of previousAgents) {
      const target = resolveSubAgentTarget(cli, name, projectPath);
      if (!target) continue;
      out.push(...this.pathsForTarget(target));
    }
    return out;
  }

  // ─── strategies ───────────────────────────────────────────────

  private writeOne(sub: SubAgent, target: SubAgentTarget, cli: SubAgentCliId, root: string): string[] {
    switch (target.strategy) {
      case 'markdown-copy':
        return this.writeMarkdown(sub, target, cli, root);
      case 'json-merge':
        return this.writeJsonMerge(sub, target, root);
      case 'slash-command':
        return this.writeSlashCommand(sub, target, root);
    }
  }

  private deleteOne(name: string, target: SubAgentTarget, root: string): string[] {
    switch (target.strategy) {
      case 'markdown-copy':
      case 'slash-command':
        return this.deleteFile(target.file ?? '');
      case 'json-merge':
        return this.deleteJsonEntry(name, target, root);
    }
  }

  private writeMarkdown(sub: SubAgent, target: SubAgentTarget, cli: SubAgentCliId, root: string): string[] {
    if (!target.file || !target.dir) return [];
    fs.mkdirSync(target.dir, { recursive: true });

    // Cursor honours `readonly`; the others ignore it. Pass it through
    // so Cursor users get the same semantics they would have set by
    // hand. Gemini needs the companion settings flag.
    const fm = {
      name: sub.name,
      description: sub.description,
      tools: [...sub.tools],
      devia_managed: true,
      ...(sub.model !== undefined && { model: sub.model }),
      ...(sub.maxTurns !== undefined && { maxTurns: sub.maxTurns }),
      ...(cli === 'cursor-agent' && sub.readonly !== undefined && { readonly: sub.readonly }),
      ...(sub.extra !== undefined && { extra: [...sub.extra] }),
    };
    const body = renderSubAgentFile(fm, sub.body);
    writeFileAtomic(target.file, body, { root });

    const touched = [target.file];
    if (cli === 'gemini' && target.companionFile) {
      const wrote = ensureGeminiExperimentalFlag(target.companionFile, root);
      if (wrote) touched.push(target.companionFile);
    }
    return touched;
  }

  private writeSlashCommand(sub: SubAgent, target: SubAgentTarget, root: string): string[] {
    if (!target.file || !target.dir) return [];
    fs.mkdirSync(target.dir, { recursive: true });
    // Qwen accepts the same `name + description` frontmatter and
    // treats the body as the slash command prompt. The user invokes
    // the sub-agent by typing `/<name>` from the chat.
    const fm = {
      name: sub.name,
      description: sub.description,
      tools: [...sub.tools],
      devia_managed: true,
      ...(sub.extra !== undefined && { extra: [...sub.extra] }),
    };
    const body = renderSubAgentFile(fm, sub.body);
    writeFileAtomic(target.file, body, { root });
    return [target.file];
  }

  private writeJsonMerge(sub: SubAgent, target: SubAgentTarget, root: string): string[] {
    if (!target.jsonFile || !target.jsonParentKey) return [];
    const json = readJsonObject(target.jsonFile) ?? {};
    const parent = (json[target.jsonParentKey] && typeof json[target.jsonParentKey] === 'object')
      ? { ...(json[target.jsonParentKey] as Record<string, unknown>) }
      : {};
    const current = parent[sub.name];
    parent[sub.name] = {
      // Keys Devia does not know (mode, permission…) stay.
      ...(current !== null && typeof current === 'object' ? (current as Record<string, unknown>) : {}),
      description: sub.description,
      prompt: sub.body,
      tools: [...sub.tools],
      ...(sub.model !== undefined && { model: sub.model }),
      [DEVIA_MANAGED_KEY]: sub.name,
    };
    json[target.jsonParentKey] = parent;
    writeFileAtomic(target.jsonFile, JSON.stringify(json, null, 2) + '\n', { root });
    return [target.jsonFile];
  }

  private deleteFile(file: string): string[] {
    if (!file) return [];
    try { fs.rmSync(file, { force: true }); return [file]; }
    catch { return []; }
  }

  private deleteJsonEntry(name: string, target: SubAgentTarget, root: string): string[] {
    if (!target.jsonFile || !target.jsonParentKey) return [];
    const json = readJsonObject(target.jsonFile);
    if (!json) return [];
    const parent = json[target.jsonParentKey];
    if (parent === null || typeof parent !== 'object') return [];
    const entry = (parent as Record<string, unknown>)[name];
    if (entry === null || typeof entry !== 'object') return [];
    const managedBy = (entry as Record<string, unknown>)[DEVIA_MANAGED_KEY];
    if (managedBy !== name && managedBy !== true) {
      // Hand-added entry — leave it alone.
      return [];
    }
    const next = { ...(parent as Record<string, unknown>) };
    delete next[name];
    if (Object.keys(next).length === 0) {
      delete (json as Record<string, unknown>)[target.jsonParentKey];
    } else {
      (json as Record<string, unknown>)[target.jsonParentKey] = next;
    }
    writeFileAtomic(target.jsonFile, JSON.stringify(json, null, 2) + '\n', { root });
    return [target.jsonFile];
  }

  private pathsForTarget(target: SubAgentTarget): string[] {
    if (target.strategy === 'json-merge') {
      return target.jsonFile ? [target.jsonFile] : [];
    }
    return target.file ? [target.file] : [];
  }
}

// ─── helpers ──────────────────────────────────────────────────────

function readParsed(file: string): ParsedSubAgentFile | null {
  try { return parseSubAgentFile(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** What the user wrote for this sub-agent in a CLI, if Devia did not write it. */
function userContent(target: SubAgentTarget, name: string): ParsedSubAgentFile | null {
  if (target.strategy !== 'json-merge') return target.file ? userOwned(target.file) : null;
  if (!target.jsonFile || !target.jsonParentKey) return null;
  const parent = readJsonObject(target.jsonFile)?.[target.jsonParentKey] as Record<string, unknown> | undefined;
  const entry = parent?.[name] as Record<string, unknown> | undefined;
  if (!entry || typeof entry !== 'object' || entry[DEVIA_MANAGED_KEY] !== undefined) return null;
  const tools = Array.isArray(entry['tools']) ? entry['tools'].filter((t): t is string => typeof t === 'string') : undefined;
  return {
    frontmatter: {
      ...(typeof entry['description'] === 'string' && { description: entry['description'] }),
      ...(tools !== undefined && { tools }),
      ...(typeof entry['model'] === 'string' && { model: entry['model'] }),
    },
    body: typeof entry['prompt'] === 'string' ? entry['prompt'] : '',
  };
}

function userOwned(file: string): ParsedSubAgentFile | null {
  const parsed = readParsed(file);
  return parsed && parsed.frontmatter.devia_managed !== true ? parsed : null;
}

/**
 * Gemini's sub-agent support is gated by a settings flag. We flip
 * it once on first sync and leave it alone afterwards. Returns true
 * when the file was actually mutated so the caller can include it
 * in the affected-files list.
 */
function ensureGeminiExperimentalFlag(file: string, projectRoot: string): boolean {
  const root = readJsonObject(file) ?? {};

  const experimental = (root['experimental'] && typeof root['experimental'] === 'object')
    ? { ...(root['experimental'] as Record<string, unknown>) }
    : {};
  if (experimental['enableAgents'] === true) return false;
  experimental['enableAgents'] = true;
  root['experimental'] = experimental;
  writeFileAtomic(file, JSON.stringify(root, null, 2) + '\n', { root: projectRoot });
  return true;
}
