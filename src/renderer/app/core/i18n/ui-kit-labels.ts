import { inject, type Provider, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { DEFAULT_DV_LABELS, DV_LABELS, type DvLabels } from '@devia/ui';

/** Feeds the UI library's wording from the `ui_kit` keys of the active language. */
export function provideUiKitLabels(): Provider {
  return {
    provide: DV_LABELS,
    useFactory: (): Signal<DvLabels> => {
      const labels$ = inject(TranslateService)
        .stream('ui_kit')
        .pipe(map((value: unknown) => ({ ...DEFAULT_DV_LABELS, ...(typeof value === 'object' ? value : {}) })));
      return toSignal(labels$, { initialValue: DEFAULT_DV_LABELS });
    },
  };
}
