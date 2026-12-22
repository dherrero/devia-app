import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import {
  ButtonComponent, CheckboxComponent, DIALOG_DATA, DialogRef, IconComponent,
} from '@devia/ui';
import { LucideUpload, LucideX } from '@lucide/angular';

export interface KanbanExportDialogData {
  specs: ReadonlyArray<{ id: string; title: string }>;
}

/**
 * S-97: pick which specs go into a kanban export. Every spec starts selected;
 * the dialog closes with the chosen local spec ids (board order), or with no
 * result when cancelled.
 */
@Component({
  selector: 'ds-kanban-export-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CheckboxComponent, IconComponent, FormsModule, TranslateModule],
  templateUrl: './kanban-export-dialog.component.html',
  styleUrl: './kanban-export-dialog.component.scss',
})
export class KanbanExportDialogComponent {
  private readonly ref = inject<DialogRef<string[] | undefined>>(DialogRef, { optional: true });
  readonly data = inject<KanbanExportDialogData>(DIALOG_DATA);

  readonly LucideUpload = LucideUpload;
  readonly LucideX = LucideX;

  private readonly selected = signal<ReadonlySet<string>>(new Set(this.data.specs.map((s) => s.id)));

  readonly selectedCount = computed(() => this.selected().size);
  readonly allSelected = computed(() => this.selected().size === this.data.specs.length);
  readonly canConfirm = computed(() => this.selected().size > 0);

  isSelected(id: string): boolean {
    return this.selected().has(id);
  }

  toggle(id: string): void {
    const next = new Set(this.selected());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selected.set(next);
  }

  toggleAll(): void {
    this.selected.set(this.allSelected() ? new Set() : new Set(this.data.specs.map((s) => s.id)));
  }

  confirm(): void {
    if (!this.canConfirm()) return;
    this.ref?.close(this.data.specs.map((s) => s.id).filter((id) => this.selected().has(id)));
  }

  cancel(): void {
    this.ref?.close();
  }
}
