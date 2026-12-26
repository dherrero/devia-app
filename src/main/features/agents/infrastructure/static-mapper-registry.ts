import type { RuntimeAgentDef } from '../../cli-adapters/domain/runtime-agent-def';
import type { AgentMapper, MapperRegistry } from '../domain';
import { AcpMapper } from '../acp/mapper';
import { profileFor, type AcpAgentProfile } from '../acp/profile';
import { profileFromUserDef } from '../acp/profiles/custom';
import { ClaudeMapper } from '../claude/mapper';
import { CodexMapper } from '../codex/mapper';
import { PiMapper } from '../pi/mapper';
import { OpencodeMapper } from '../opencode/mapper';
import { LegacyMapper } from './legacy/legacy-mapper';
import type { MapperDeps } from './mapper-deps';

/** Builds the dedicated mapper for one agent from its def. */
export type MapperFactory = (def: RuntimeAgentDef, deps: MapperDeps) => AgentMapper;

/** Agents with their own mapper (S-30 phase 1); an id with an ACP profile (S-41) runs on `AcpMapper`; every other def on `LegacyMapper`. */
export const DEDICATED_MAPPERS: Readonly<Record<string, MapperFactory>> = {
  claude: (def, deps) => new ClaudeMapper(def, deps),
  codex: (def, deps) => new CodexMapper(def, deps),
  pi: (def, deps) => new PiMapper(def, deps),
  opencode: (def, deps) => new OpencodeMapper(def, deps),
};

/**
 * Agent id → mapper. Dedicated mappers register a factory; any other def
 * (including user-supplied ones) falls back to `LegacyMapper`. Mappers are
 * cached per def instance, so a def re-registered at runtime gets a fresh one.
 */
export class StaticMapperRegistry implements MapperRegistry {
  private readonly cache = new WeakMap<RuntimeAgentDef, AgentMapper>();

  constructor(
    private readonly deps: MapperDeps,
    private readonly dedicated: Readonly<Record<string, MapperFactory>> = DEDICATED_MAPPERS,
  ) {}

  forDef(def: RuntimeAgentDef): AgentMapper {
    const cached = this.cache.get(def);
    if (cached) return cached;
    const factory = this.dedicated[def.id];
    const mapper = factory ? factory(def, this.deps) : this.fallbackFor(def);
    this.cache.set(def, mapper);
    return mapper;
  }

  private fallbackFor(def: RuntimeAgentDef): AgentMapper {
    const profile = def.streamFormat === 'acp-json-rpc' ? this.acpProfileFor(def) : undefined;
    return profile
      ? new AcpMapper(def, profile, this.deps)
      : new LegacyMapper(def, this.deps);
  }

  /** A built-in profile wins: a user def can never re-point a built-in ACP id. */
  private acpProfileFor(def: RuntimeAgentDef): AcpAgentProfile | undefined {
    return profileFor(def.id) ?? profileFromUserDef(def) ?? undefined;
  }
}
