/**
 * The active-routines count lives on the right rail icon only. The left sidebar rows
 * (Fijados and Proyectos) deliberately carry no routines badge: pin that decision.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const SIDEBAR = path.resolve(__dirname, '..', 'src', 'renderer', 'app', 'layout', 'sidebar');
const RAIL = path.resolve(__dirname, '..', 'src', 'renderer', 'app', 'layout', 'right-rail');

describe('routines badge placement', () => {
  it('the left sidebar renders no routines badge, neither in Fijados nor in Proyectos', () => {
    expect(readFileSync(path.join(SIDEBAR, 'sidebar.component.html'), 'utf8')).not.toContain('ds-routines-badge');
    expect(readFileSync(path.join(SIDEBAR, 'sidebar.component.ts'), 'utf8')).not.toContain('RoutinesBadgeComponent');
  });

  it('the right rail still has it, pinned to the routines icon', () => {
    expect(readFileSync(path.join(RAIL, 'right-rail.component.html'), 'utf8')).toContain('<ds-routines-badge [corner]="true" />');
  });
});
