import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { IconComponent } from '@devia/ui';
import { LucideX } from '@lucide/angular';
import { CodeEditorComponent } from '../code-editor/code-editor.component';
import { EditorTabsService, type EditorTab } from '../editor-tabs.service';

@Component({
  selector: 'ds-editor-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CodeEditorComponent, IconComponent, TranslateModule],
  templateUrl: './editor-view.component.html',
  styleUrl: './editor-view.component.scss',
})
export class EditorViewComponent {
  readonly LucideX = LucideX;
  protected readonly tabs = inject(EditorTabsService);
  private readonly translate = inject(TranslateService);

  protected nameOf(tab: EditorTab): string {
    return tab.path.split('/').pop() ?? tab.path;
  }

  protected isActive(tab: EditorTab): boolean {
    const active = this.tabs.activeTab();
    return !!active && active.project === tab.project && active.path === tab.path;
  }

  protected close(tab: EditorTab): void {
    if (!this.tabs.dirty(tab)) {
      this.tabs.close(tab.project, tab.path);
      return;
    }
    const ok = window.confirm(this.translate.instant('file_editor.confirm_close', { name: this.nameOf(tab) }));
    if (ok) this.tabs.close(tab.project, tab.path, { force: true });
  }
}
