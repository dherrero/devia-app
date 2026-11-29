import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SidebarLayoutService, nextOpenPanel, type SplitDragHandles } from './sidebar-layout.service';

function makeService(): SidebarLayoutService {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [SidebarLayoutService] });
  return TestBed.inject(SidebarLayoutService);
}

const KEY = 'devia:sidebar:panelWeights';

describe('SidebarLayoutService (HT-SB-01, S-63)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('weights', () => {
    it('defaults to 1/1/1 and flexOf emits "1 1 0"', () => {
      const svc = makeService();
      expect(svc.weights()).toEqual({ pinned: 1, projects: 1, sessions: 1 });
      expect(svc.flexOf('pinned')).toBe('1 1 0');
      expect(svc.flexOf('projects')).toBe('1 1 0');
      expect(svc.flexOf('sessions')).toBe('1 1 0');
    });

    it('hydrates persisted weights', () => {
      localStorage.setItem(KEY, JSON.stringify({ pinned: 2, projects: 1, sessions: 0.5 }));
      const svc = makeService();
      expect(svc.flexOf('pinned')).toBe('2 1 0');
      expect(svc.flexOf('sessions')).toBe('0.5 1 0');
    });

    it('falls back to 1 for NaN, negative, missing or non-numeric weights', () => {
      localStorage.setItem(KEY, JSON.stringify({ pinned: 'x', projects: -3 }));
      expect(makeService().weights()).toEqual({ pinned: 1, projects: 1, sessions: 1 });
      localStorage.setItem(KEY, 'not json');
      expect(makeService().weights()).toEqual({ pinned: 1, projects: 1, sessions: 1 });
    });

    it('ignores the legacy px keys', () => {
      localStorage.setItem('devia:sidebar:pinnedHeightPx', '180');
      localStorage.setItem('devia:sidebar:sessionsHeightPx', '420');
      expect(makeService().weights()).toEqual({ pinned: 1, projects: 1, sessions: 1 });
    });
  });

  describe('collapsed panels', () => {
    it('flexOf emits "0 0 auto" when collapsed', () => {
      localStorage.setItem('devia:sidebar:sessionsCollapsed', '1');
      localStorage.setItem('devia:sidebar:pinnedCollapsed', '1');
      localStorage.setItem('devia:sidebar:projectsCollapsed', '1');
      const svc = makeService();
      expect(svc.flexOf('sessions')).toBe('0 0 auto');
      expect(svc.flexOf('pinned')).toBe('0 0 auto');
      expect(svc.flexOf('projects')).toBe('0 0 auto');
      expect(svc.isCollapsed('sessions')).toBe(true);
    });

    it('toggleSessionsCollapsed flips the flag and persists it', () => {
      const svc = makeService();
      expect(svc.sessionsCollapsed()).toBe(false);
      svc.toggleSessionsCollapsed();
      expect(svc.sessionsCollapsed()).toBe(true);
      expect(localStorage.getItem('devia:sidebar:sessionsCollapsed')).toBe('1');
      svc.toggleSessionsCollapsed();
      expect(localStorage.getItem('devia:sidebar:sessionsCollapsed')).toBe('0');
    });

    it('collapsing and expanding keeps the weights', () => {
      localStorage.setItem(KEY, JSON.stringify({ pinned: 1, projects: 2, sessions: 1 }));
      const svc = makeService();
      svc.toggleProjectsCollapsed();
      expect(svc.flexOf('projects')).toBe('0 0 auto');
      svc.toggleProjectsCollapsed();
      expect(svc.flexOf('projects')).toBe('2 1 0');
    });
  });

  describe('resetWeights', () => {
    it('restores 1/1/1 and clears storage', () => {
      localStorage.setItem(KEY, JSON.stringify({ pinned: 3, projects: 1, sessions: 1 }));
      const svc = makeService();
      svc.resetWeights();
      expect(svc.weights()).toEqual({ pinned: 1, projects: 1, sessions: 1 });
      expect(localStorage.getItem(KEY)).toBeNull();
    });
  });

  describe('startSplitDrag', () => {
    function down(clientY: number, button = 0): MouseEvent {
      return new MouseEvent('mousedown', { button, clientY, cancelable: true });
    }
    function drag(svc: SidebarLayoutService, to: number, h: SplitDragHandles = {
      above: 'pinned', below: 'projects', aboveHeightPx: 100, belowHeightPx: 300,
    }): void {
      svc.startSplitDrag(down(0), h);
      document.dispatchEvent(new MouseEvent('mousemove', { clientY: to }));
      document.dispatchEvent(new MouseEvent('mouseup', { clientY: to }));
    }

    it('moves weight between the pair, keeps their sum and leaves the third alone', () => {
      const svc = makeService();
      drag(svc, 50); // above 100→150 of 400 px
      const w = svc.weights();
      expect(w.pinned).toBeCloseTo(0.75, 5);
      expect(w.projects).toBeCloseTo(1.25, 5);
      expect(w.pinned + w.projects).toBeCloseTo(2, 5);
      expect(w.sessions).toBe(1);
    });

    it('clamps the lower neighbour to MIN_SECTION_PX', () => {
      const svc = makeService();
      drag(svc, 10_000);
      const min = SidebarLayoutService.MIN_SECTION_PX;
      expect(svc.weights().projects).toBeCloseTo(2 * (min / 400), 5);
    });

    it('clamps the upper panel to MIN_SECTION_PX', () => {
      const svc = makeService();
      drag(svc, -10_000);
      const min = SidebarLayoutService.MIN_SECTION_PX;
      expect(svc.weights().pinned).toBeCloseTo(2 * (min / 400), 5);
    });

    it('works with any pair (sessions above/below projects)', () => {
      const svc = makeService();
      drag(svc, 50, { above: 'projects', below: 'sessions', aboveHeightPx: 200, belowHeightPx: 200 });
      expect(svc.weights().projects).toBeCloseTo(1.25, 5);
      expect(svc.weights().sessions).toBeCloseTo(0.75, 5);
      expect(svc.weights().pinned).toBe(1);
    });

    it('persists on mouseup', () => {
      const svc = makeService();
      drag(svc, 50);
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      expect(saved.pinned).toBeCloseTo(0.75, 5);
      expect(svc.isResizingSplit()).toBe(false);
    });

    it('ignores non-primary mouse buttons', () => {
      const svc = makeService();
      svc.startSplitDrag(down(0, 2), {
        above: 'pinned', below: 'projects', aboveHeightPx: 100, belowHeightPx: 300,
      });
      document.dispatchEvent(new MouseEvent('mousemove', { clientY: 200 }));
      expect(svc.weights()).toEqual({ pinned: 1, projects: 1, sessions: 1 });
      expect(svc.isResizingSplit()).toBe(false);
    });
  });

  describe('nextOpenPanel', () => {
    it('returns the following expanded panel', () => {
      expect(nextOpenPanel(['pinned', 'projects', 'sessions'], 'pinned')).toBe('projects');
    });
    it('skips a collapsed panel in between (pinned → sessions)', () => {
      expect(nextOpenPanel(['pinned', 'sessions'], 'pinned')).toBe('sessions');
    });
    it('returns null for the last panel, an unknown panel or a single panel', () => {
      expect(nextOpenPanel(['projects', 'sessions'], 'sessions')).toBeNull();
      expect(nextOpenPanel(['sessions'], 'pinned')).toBeNull();
      expect(nextOpenPanel(['sessions'], 'sessions')).toBeNull();
    });
  });
});
