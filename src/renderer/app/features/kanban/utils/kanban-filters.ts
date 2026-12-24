import type { KanbanBoardView, KanbanCardView, KanbanSpec } from '../../../../types/devia';

export type KanbanPriority = 'high' | 'medium' | 'low' | 'none';
export type KanbanPriorityFilter = KanbanPriority | 'all';

export type KanbanCardWithPriority = KanbanCardView & {
  readonly priority?: KanbanPriority;
};

const PRIORITIES: ReadonlySet<string> = new Set(['high', 'medium', 'low', 'none']);

export function cardPriority(card: KanbanCardView): KanbanPriority {
  const value = (card as KanbanCardWithPriority).priority;
  return value && PRIORITIES.has(value) ? value : 'none';
}

export function priorityLabel(priority: KanbanPriority): string {
  switch (priority) {
    case 'high': return 'Alta';
    case 'medium': return 'Media';
    case 'low': return 'Baja';
    default: return '';
  }
}

export function filterKanbanCards(
  cards: ReadonlyArray<KanbanCardView>,
  specs: ReadonlyArray<KanbanSpec>,
  search: string,
  priority: KanbanPriorityFilter,
): KanbanCardView[] {
  const query = search.trim().toLowerCase();
  const specTitles = new Map(specs.map((spec) => [spec.id, spec.title.toLowerCase()]));

  return cards.filter((card) => {
    const matchesSearch =
      !query ||
      card.id.toLowerCase().includes(query) ||
      card.title.toLowerCase().includes(query) ||
      card.specId.toLowerCase().includes(query) ||
      (specTitles.get(card.specId) ?? '').includes(query);
    const matchesPriority = priority === 'all' || cardPriority(card) === priority;
    return matchesSearch && matchesPriority;
  });
}

/** The id of the single existing spec with a task in `in_progress`, or '' when
 *  there are none or several (the board then opens on the global view). */
export function pickInProgressSpec(
  tasks: ReadonlyArray<Pick<KanbanCardView, 'specId' | 'column'>>,
  specs: ReadonlyArray<Pick<KanbanSpec, 'id'>>,
): string {
  const known = new Set(specs.map((spec) => spec.id));
  const active = new Set(
    tasks.filter((t) => t.column === 'in_progress' && known.has(t.specId)).map((t) => t.specId),
  );
  return active.size === 1 ? [...active][0] : '';
}

/** The board without archived specs and their tasks. */
export function activeBoard(view: KanbanBoardView): KanbanBoardView {
  const archived = new Set(view.specs.filter((s) => s.archivedAt !== undefined).map((s) => s.id));
  return {
    ...view,
    specs: view.specs.filter((s) => !archived.has(s.id)),
    tasks: view.tasks.filter((t) => !archived.has(t.specId)),
  };
}
