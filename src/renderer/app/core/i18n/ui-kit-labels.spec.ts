import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DV_LABELS } from '@devia/ui';

import { provideUiKitLabels } from './ui-kit-labels';

describe('provideUiKitLabels', () => {
  it('follows the active language and falls back to English for what is missing', () => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [provideUiKitLabels()],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { ui_kit: { close: 'Schließen' } });
    const labels = TestBed.inject(DV_LABELS);

    translate.use('de');

    expect(labels().close).toBe('Schließen');
    expect(labels().cancel).toBe('Cancel');
  });
});
