/** T-693 — invalid skills are shown with the reason, cannot be selected, and "select all" skips them. */
import { describe, it, expect } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SkillsPickStageComponent } from './skills-pick-stage.component';
import type { DiscoveredSkill } from '../../../../../../shared/domain/skill';

const skills: DiscoveredSkill[] = [
  { name: 'qa-skill', description: 'ok', relativePath: 'qa-skill', internal: false },
  { name: '[esto no es yaml valido', description: '', relativePath: 'skill-roto', internal: false, invalid: 'Nombre de skill no válido' },
];

function mount() {
  TestBed.configureTestingModule({ imports: [SkillsPickStageComponent, TranslateModule.forRoot()] });
  const fixture = TestBed.createComponent(SkillsPickStageComponent);
  fixture.componentRef.setInput('skills', skills);
  fixture.componentRef.setInput('query', '');
  fixture.componentRef.setInput('selected', new Set<string>());
  fixture.componentRef.setInput('committedSource', '/tmp/src');
  fixture.componentRef.setInput('installing', false);
  fixture.componentRef.setInput('log', []);
  fixture.componentRef.setInput('errorMessage', null);
  fixture.detectChanges();
  return fixture;
}

describe('SkillsPickStageComponent (T-693)', () => {
  it('does not select an invalid skill, by click or by "select all"', () => {
    const c = mount().componentInstance;
    c.toggleSkill('[esto no es yaml valido');
    expect(c.selected().size).toBe(0);
    c.toggleAll(true);
    expect([...c.selected()]).toEqual(['qa-skill']);
  });

  it('shows the reason on the invalid row', () => {
    const el = mount().nativeElement as HTMLElement;
    expect(el.querySelector('.d-invalid')?.textContent).toContain('no válido');
  });
});
