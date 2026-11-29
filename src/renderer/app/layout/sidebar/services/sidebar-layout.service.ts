import { Injectable, computed, signal } from '@angular/core';

/** The three stacked areas of the sidebar, top to bottom. */
export type SidebarPanel = 'pinned' | 'projects' | 'sessions';

export const SIDEBAR_PANEL_ORDER: readonly SidebarPanel[] = ['pinned', 'projects', 'sessions'];

/** Relative share of the free height each expanded panel gets. */
export type SidebarWeights = Readonly<Record<SidebarPanel, number>>;

/** Measured at the moment a splitter drag starts. `above` is the panel over
 *  the handle, `below` the one under it; both must be expanded. */
export interface SplitDragHandles {
  readonly above: SidebarPanel;
  readonly below: SidebarPanel;
  readonly aboveHeightPx: number;
  readonly belowHeightPx: number;
}

/** The expanded panel right after `from`, or null when there is none. */
export function nextOpenPanel(
  open: readonly SidebarPanel[],
  from: SidebarPanel,
): SidebarPanel | null {
  const i = open.indexOf(from);
  return i >= 0 && i < open.length - 1 ? open[i + 1] : null;
}

const DEFAULT_WEIGHTS: SidebarWeights = { pinned: 1, projects: 1, sessions: 1 };

/**
 * Sidebar geometry + persistence (HT-SB-01, S-63).
 *
 * Fijados, Proyectos and Sesiones share the column height by weight:
 * an expanded panel gets `weight / sum(weights of expanded panels)`, so
 * three open panels get 33% each, a collapsed one keeps only its header and
 * the rest split the space evenly. Dragging a splitter moves weight between
 * the two expanded panels it separates; the third is untouched. The service
 * has no DOM access: the component measures the panels and passes pixels in.
 */
@Injectable({ providedIn: 'root' })
export class SidebarLayoutService {
  static readonly MIN_SECTION_PX = 56;

  private static readonly WEIGHTS_KEY = 'devia:sidebar:panelWeights';
  private static readonly SESSIONS_COLLAPSED_KEY = 'devia:sidebar:sessionsCollapsed';
  private static readonly PINNED_COLLAPSED_KEY = 'devia:sidebar:pinnedCollapsed';
  private static readonly PROJECTS_COLLAPSED_KEY = 'devia:sidebar:projectsCollapsed';

  private readonly _weights = signal<SidebarWeights>(this.loadWeights());
  private readonly _sessionsCollapsed = signal<boolean>(
    this.loadCollapsed(SidebarLayoutService.SESSIONS_COLLAPSED_KEY),
  );
  private readonly _pinnedCollapsed = signal<boolean>(
    this.loadCollapsed(SidebarLayoutService.PINNED_COLLAPSED_KEY),
  );
  private readonly _projectsCollapsed = signal<boolean>(
    this.loadCollapsed(SidebarLayoutService.PROJECTS_COLLAPSED_KEY),
  );
  private readonly _isResizingSplit = signal(false);

  readonly weights = this._weights.asReadonly();
  readonly sessionsCollapsed = this._sessionsCollapsed.asReadonly();
  readonly pinnedCollapsed = this._pinnedCollapsed.asReadonly();
  readonly projectsCollapsed = this._projectsCollapsed.asReadonly();
  readonly isResizingSplit = this._isResizingSplit.asReadonly();

  /** Collapsed panels shrink to their header; expanded ones grow by weight
   *  from a zero basis so the split never depends on their content. */
  readonly flexByPanel = computed<Record<SidebarPanel, string>>(() => {
    const w = this._weights();
    const flex = (p: SidebarPanel, collapsed: boolean): string =>
      collapsed ? '0 0 auto' : `${w[p]} 1 0`;
    return {
      pinned: flex('pinned', this._pinnedCollapsed()),
      projects: flex('projects', this._projectsCollapsed()),
      sessions: flex('sessions', this._sessionsCollapsed()),
    };
  });

  flexOf(panel: SidebarPanel): string {
    return this.flexByPanel()[panel];
  }

  isCollapsed(panel: SidebarPanel): boolean {
    switch (panel) {
      case 'pinned': return this._pinnedCollapsed();
      case 'projects': return this._projectsCollapsed();
      case 'sessions': return this._sessionsCollapsed();
    }
  }

  // ── Actions ───────────────────────────────────────────────────────────

  toggleSessionsCollapsed(): void {
    const next = !this._sessionsCollapsed();
    this._sessionsCollapsed.set(next);
    this.persist(SidebarLayoutService.SESSIONS_COLLAPSED_KEY, next ? '1' : '0');
  }

  togglePinnedCollapsed(): void {
    const next = !this._pinnedCollapsed();
    this._pinnedCollapsed.set(next);
    this.persist(SidebarLayoutService.PINNED_COLLAPSED_KEY, next ? '1' : '0');
  }

  toggleProjectsCollapsed(): void {
    const next = !this._projectsCollapsed();
    this._projectsCollapsed.set(next);
    this.persist(SidebarLayoutService.PROJECTS_COLLAPSED_KEY, next ? '1' : '0');
  }

  /** Back to an even split (1/1/1). */
  resetWeights(): void {
    this._weights.set(DEFAULT_WEIGHTS);
    this.remove(SidebarLayoutService.WEIGHTS_KEY);
  }

  /**
   * Begin a splitter drag between two expanded panels. Dragging DOWN grows
   * `above` and shrinks `below`; their combined weight is preserved so the
   * remaining panel keeps its share. Each side is clamped to MIN_SECTION_PX.
   */
  startSplitDrag(event: MouseEvent, h: SplitDragHandles): void {
    if (event.button !== 0) return;
    event.preventDefault();

    const min = SidebarLayoutService.MIN_SECTION_PX;
    const startWeights = this._weights();
    const pairWeight = startWeights[h.above] + startWeights[h.below];
    const totalPx = h.aboveHeightPx + h.belowHeightPx;
    // Not enough room for two minimums: nothing sensible to drag.
    if (totalPx <= 0 || pairWeight <= 0) return;
    const lo = Math.min(min, totalPx / 2);
    const hi = totalPx - lo;

    const startY = event.clientY;
    this._isResizingSplit.set(true);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';

    const apply = (abovePx: number): void => {
      const wAbove = pairWeight * (abovePx / totalPx);
      this._weights.set({
        ...startWeights,
        [h.above]: wAbove,
        [h.below]: pairWeight - wAbove,
      });
    };
    const onMove = (e: MouseEvent) => {
      const next = h.aboveHeightPx + (e.clientY - startY);
      apply(Math.max(lo, Math.min(hi, next)));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      this._isResizingSplit.set(false);
      this.persist(SidebarLayoutService.WEIGHTS_KEY, JSON.stringify(this._weights()));
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  /** Test seam — flips the collapsed flag without persisting. */
  setSessionsCollapsedForTesting(collapsed: boolean): void {
    this._sessionsCollapsed.set(collapsed);
  }

  // ── Persistence ───────────────────────────────────────────────────────

  private loadWeights(): SidebarWeights {
    try {
      const raw = localStorage.getItem(SidebarLayoutService.WEIGHTS_KEY);
      if (!raw) return DEFAULT_WEIGHTS;
      const parsed = JSON.parse(raw) as Partial<Record<SidebarPanel, unknown>> | null;
      const pick = (p: SidebarPanel): number => {
        const v = parsed?.[p];
        return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 1;
      };
      return { pinned: pick('pinned'), projects: pick('projects'), sessions: pick('sessions') };
    } catch {
      return DEFAULT_WEIGHTS;
    }
  }

  private loadCollapsed(key: string): boolean {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  }

  private persist(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode / ssr — in-memory state still holds */
    }
  }

  private remove(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}
