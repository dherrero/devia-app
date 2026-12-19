import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type { ProjectTreeNode } from '../../../../../../../../shared/domain/project-tree';
import { ElectronApiService } from '../../../../../../core/services/electron-api.service';
import { TreeNodeComponent } from './tree-node.component';

describe('TreeNodeComponent file clicks', () => {
  let fixture: ComponentFixture<TreeNodeComponent>;
  let opened: string[];
  let diffed: string[];

  function mount(node: ProjectTreeNode): void {
    fixture = TestBed.createComponent(TreeNodeComponent);
    fixture.componentRef.setInput('node', node);
    fixture.componentRef.setInput('project', 'p');
    opened = [];
    diffed = [];
    fixture.componentInstance.fileOpen.subscribe((v) => opened.push(v));
    fixture.componentInstance.fileDiff.subscribe((v) => diffed.push(v));
    fixture.detectChanges();
  }

  const row = (): HTMLButtonElement => (fixture.nativeElement as HTMLElement).querySelector('.row') as HTMLButtonElement;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [TreeNodeComponent, TranslateModule.forRoot()],
      providers: [{ provide: ElectronApiService, useValue: { listProjectTree: async () => ({ children: [] }) } }],
    });
  });

  it('a plain click on a file emits fileOpen with its path', () => {
    mount({ name: 'a.ts', path: 'src/a.ts', isDir: false, status: 'modified' });

    row().click();

    expect(opened).toEqual(['src/a.ts']);
    expect(diffed).toEqual([]);
  });

  it('shift+click on a file emits fileDiff instead', () => {
    mount({ name: 'a.ts', path: 'src/a.ts', isDir: false, status: 'modified' });

    row().dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));

    expect(diffed).toEqual(['src/a.ts']);
    expect(opened).toEqual([]);
  });

  it('clicking a folder emits neither', () => {
    mount({ name: 'src', path: 'src', isDir: true });

    row().click();

    expect(opened).toEqual([]);
    expect(diffed).toEqual([]);
  });
});
