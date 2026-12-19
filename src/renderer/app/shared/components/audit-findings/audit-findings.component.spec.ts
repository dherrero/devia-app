import { describe, expect, it, beforeEach } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import type { AuditFinding } from '../../../../../shared/domain/install-audit';
import { AuditFindingsComponent } from './audit-findings.component';

const finding = (over: Partial<AuditFinding>): AuditFinding => ({
  id: 'skill:download-exec:run.sh', ruleId: 'download-exec', level: 'severe', subject: 'skill', where: 'run.sh', ...over,
});

describe('AuditFindingsComponent (S-72)', () => {
  let fixture: ComponentFixture<AuditFindingsComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AuditFindingsComponent, TranslateModule.forRoot()] }).compileComponents();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('en', {
      modals: { install_audit: { rule_download_exec: 'Downloads and runs code', rule_unknown: 'Needs a look', ack_label: 'I understand the risk', level_severe: 'Serious', level_warn: 'Warning' } },
    });
    t.use('en');
    fixture = TestBed.createComponent(AuditFindingsComponent);
  });

  const set = (groups: Array<{ label: string; findings: AuditFinding[] }>): void => {
    fixture.componentRef.setInput('groups', groups);
    fixture.detectChanges();
  };
  const text = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('shows each non-info finding with its translated text and hides the info ones', () => {
    set([{ label: 'evil', findings: [finding({}), finding({ id: 'skill:inventory:files:3', ruleId: 'inventory', level: 'info', where: 'files:3 scripts:1' })] }]);
    expect(text()).toContain('evil');
    expect(text()).toContain('Downloads and runs code');
    expect(text()).not.toContain('files:3');
  });

  it('an unknown rule id falls back to a generic text and never prints a raw key', () => {
    set([{ label: 'x', findings: [finding({ id: 'skill:zzz:a', ruleId: 'zzz', level: 'warn', where: 'a' })] }]);
    expect(text()).toContain('Needs a look');
    expect(text()).not.toContain('install_audit.rule_');
  });

  it('a severe finding has a checkbox; ticking it adds its id; warnings have none', () => {
    set([{ label: 'x', findings: [finding({}), finding({ id: 'skill:prompt-injection:SKILL.md', ruleId: 'prompt-injection', level: 'warn', where: 'SKILL.md' })] }]);
    const boxes = (fixture.nativeElement as HTMLElement).querySelectorAll('dv-checkbox');
    expect(boxes.length).toBe(1);
    fixture.componentInstance.toggle('skill:download-exec:run.sh');
    expect(fixture.componentInstance.acknowledged().has('skill:download-exec:run.sh')).toBe(true);
    fixture.componentInstance.toggle('skill:download-exec:run.sh');
    expect(fixture.componentInstance.acknowledged().size).toBe(0);
  });

  it('renders a hostile location as inert text', () => {
    set([{ label: '<img src=x onerror=alert(1)>', findings: [finding({ where: '<script>alert(1)</script>‮' })] }]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('<script>');
  });
});
