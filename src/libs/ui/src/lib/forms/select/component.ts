import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  TemplateRef,
  booleanAttribute,
  computed,
  contentChildren,
  forwardRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { DV_LABELS } from '../../labels';
import { NgTemplateOutlet } from '@angular/common';
import { ConnectedPosition, OverlayModule } from '@angular/cdk/overlay';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

const SEARCH_THRESHOLD = 12;

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  /** Colours the option (and the trigger while it is selected). */
  tone?: 'warn';
}

@Component({
  selector: 'dv-select-option',
  template: `
    <ng-template #content>
      <ng-content />
    </ng-template>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'dv-select-option',
    'aria-hidden': 'true',
  },
})
export class SelectOptionComponent {
  readonly value = input.required<string>();
  readonly label = input<string | null>(null);
  readonly disabled = input(false, { transform: booleanAttribute });

  readonly template = viewChild.required<TemplateRef<unknown>>('content');
}

type SelectOptionView =
  | {
      kind: 'input';
      value: string;
      label: string;
      disabled: boolean;
      template: null;
      tone?: 'warn';
    }
  | {
      kind: 'projected';
      value: string;
      label: string;
      disabled: boolean;
      template: TemplateRef<unknown>;
    };

@Component({
  selector: 'dv-select',
  templateUrl: './component.html',
  styleUrl: './component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, OverlayModule],
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => SelectComponent),
      multi: true,
    },
  ],
  host: {
    class: 'dv-select-host',
    '[class.dv-select-host--ghost]': `variant() === 'ghost'`,
    '[class.dv-select-host--sm]': `size() === 'sm'`,
    '[class.dv-select-host--lg]': `size() === 'lg'`,
    '[class.dv-select-host--invalid]': 'error() !== null',
  },
})
export class SelectComponent implements ControlValueAccessor {
  protected readonly labels = inject(DV_LABELS);
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly label = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly placeholder = input<string>('');
  readonly options = input<SelectOption[]>([]);
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly required = input(false, { transform: booleanAttribute });
  readonly size = input<'sm' | 'md' | 'lg'>('md');
  /** `ghost`: no border/background, inherits font + colour — for inline use
   *  inside dense chrome such as the status bar. */
  readonly variant = input<'default' | 'ghost'>('default');
  /**
   * Shows a search box at the top of the list. `null` (default) turns it on by itself when the
   * list is long (more than `SEARCH_THRESHOLD` options): a 400-entry model picker is unusable
   * without one (T-677).
   */
  readonly searchable = input<boolean | null>(null);
  readonly valueChange = output<string>();

  protected readonly value = signal<string>('');
  protected readonly isDisabled = signal(false);
  protected readonly isOpen = signal(false);
  protected readonly activeIndex = signal(-1);
  protected readonly overlayMinWidth = signal(0);
  protected readonly query = signal('');
  protected readonly uid = `dv-select-${Math.random().toString(36).slice(2)}`;
  protected readonly listboxId = `${this.uid}-listbox`;

  protected readonly trigger =
    viewChild<ElementRef<HTMLButtonElement>>('trigger');
  protected readonly listbox = viewChild<ElementRef<HTMLElement>>('listbox');
  protected readonly projectedOptions = contentChildren(SelectOptionComponent);

  protected readonly positions: ConnectedPosition[] = [
    {
      originX: 'start',
      originY: 'bottom',
      overlayX: 'start',
      overlayY: 'top',
      offsetY: 4,
    },
    {
      originX: 'end',
      originY: 'bottom',
      overlayX: 'end',
      overlayY: 'top',
      offsetY: 4,
    },
    {
      originX: 'start',
      originY: 'top',
      overlayX: 'start',
      overlayY: 'bottom',
      offsetY: -4,
    },
    {
      originX: 'end',
      originY: 'top',
      overlayX: 'end',
      overlayY: 'bottom',
      offsetY: -4,
    },
  ];

  protected readonly disabledState = computed(
    () => this.disabled() || this.isDisabled(),
  );
  protected readonly ariaDescribedBy = computed(() =>
    this.error()
      ? `${this.uid}-error`
      : this.hint()
        ? `${this.uid}-hint`
        : null,
  );
  protected readonly allOptions = computed<SelectOptionView[]>(() => [
    ...this.options().map((option) => ({
      kind: 'input' as const,
      value: option.value,
      label: option.label,
      disabled: option.disabled ?? false,
      template: null,
      ...(option.tone && { tone: option.tone }),
    })),
    ...this.projectedOptions().map((option) => ({
      kind: 'projected' as const,
      value: option.value(),
      label: option.label() ?? option.value(),
      disabled: option.disabled(),
      template: option.template(),
    })),
  ]);
  protected readonly showSearch = computed(() => {
    const explicit = this.searchable();
    return explicit ?? this.allOptions().length > SEARCH_THRESHOLD;
  });
  /** What the list actually shows: every option, or the ones matching the search box. */
  protected readonly listOptions = computed<SelectOptionView[]>(() => {
    const q = this.query().trim().toLowerCase();
    const all = this.allOptions();
    if (!this.showSearch() || q === '') return all;
    return all.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q));
  });
  protected readonly selectedOption = computed(() =>
    this.allOptions().find((option) => option.value === this.value()),
  );
  protected readonly selectedTone = computed(() => this.toneOf(this.selectedOption()));
  protected readonly selectedLabel = computed(
    () => this.selectedOption()?.label ?? this.placeholder(),
  );
  protected readonly activeOptionId = computed(() =>
    this.isOpen() && this.activeIndex() >= 0
      ? this.optionId(this.activeIndex())
      : null,
  );

  private onChange = (_: string) => {};
  private onTouched = () => {};

  protected open(): void {
    if (this.disabledState() || this.isOpen()) return;

    this.overlayMinWidth.set(
      this.host.nativeElement.getBoundingClientRect().width,
    );
    this.query.set('');
    this.activeIndex.set(this.selectedIndexOrFirstEnabled());
    this.isOpen.set(true);

    queueMicrotask(() => {
      const search = this.listbox()?.nativeElement.querySelector<HTMLInputElement>('.dv-select__search');
      (search ?? this.listbox()?.nativeElement)?.focus();
    });
  }

  protected close(restoreFocus = true): void {
    if (!this.isOpen()) return;

    this.isOpen.set(false);
    this.activeIndex.set(-1);
    this.onTouched();

    if (restoreFocus) {
      queueMicrotask(() => this.trigger()?.nativeElement.focus());
    }
  }

  protected toggle(): void {
    if (this.isOpen()) {
      this.close();
    } else {
      this.open();
    }
  }

  protected toneOf(option: SelectOptionView | undefined): 'warn' | null {
    return option?.kind === 'input' ? (option.tone ?? null) : null;
  }

  protected selectOption(option: SelectOptionView): void {
    if (option.disabled) return;

    this.value.set(option.value);
    this.onChange(option.value);
    this.valueChange.emit(option.value);
    this.close();
  }

  protected onTriggerKeydown(event: KeyboardEvent): void {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
      case 'Enter':
      case ' ': {
        event.preventDefault();
        this.open();
        break;
      }
      case 'Escape': {
        this.close(false);
        break;
      }
    }
  }

  protected onSearchInput(value: string): void {
    this.query.set(value);
    this.activeIndex.set(this.firstEnabledIndex());
  }

  protected onListboxKeydown(event: KeyboardEvent): void {
    // Typing in the search box: space, Home and End are text, not list commands.
    const inSearch = (event.target as HTMLElement | null)?.classList?.contains('dv-select__search') ?? false;
    if (inSearch && (event.key === ' ' || event.key === 'Home' || event.key === 'End')) return;
    switch (event.key) {
      case 'ArrowDown': {
        event.preventDefault();
        this.moveActive(1);
        break;
      }
      case 'ArrowUp': {
        event.preventDefault();
        this.moveActive(-1);
        break;
      }
      case 'Home': {
        event.preventDefault();
        this.activeIndex.set(this.firstEnabledIndex());
        break;
      }
      case 'End': {
        event.preventDefault();
        this.activeIndex.set(this.lastEnabledIndex());
        break;
      }
      case 'Enter':
      case ' ': {
        event.preventDefault();
        const option = this.listOptions()[this.activeIndex()];
        if (option) this.selectOption(option);
        break;
      }
      case 'Tab':
      case 'Escape': {
        this.close(event.key !== 'Tab');
        break;
      }
    }
  }

  protected optionId(index: number): string {
    return `${this.uid}-option-${index}`;
  }

  protected setActive(index: number): void {
    if (this.listOptions()[index]?.disabled) return;
    this.activeIndex.set(index);
  }

  writeValue(val: string): void {
    this.value.set(val ?? '');
  }
  registerOnChange(fn: (_: string) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(disabled: boolean): void {
    this.isDisabled.set(disabled);
    if (disabled) this.close(false);
  }

  private moveActive(direction: 1 | -1): void {
    const enabledIndexes = this.listOptions()
      .map((option, index) => ({ option, index }))
      .filter(({ option }) => !option.disabled)
      .map(({ index }) => index);

    if (!enabledIndexes.length) return;

    const current = this.activeIndex();
    const currentPosition = enabledIndexes.indexOf(current);
    const nextPosition =
      currentPosition === -1
        ? direction === 1
          ? 0
          : enabledIndexes.length - 1
        : (currentPosition + direction + enabledIndexes.length) %
          enabledIndexes.length;

    this.activeIndex.set(enabledIndexes[nextPosition]);
  }

  private selectedIndexOrFirstEnabled(): number {
    const selectedIndex = this.listOptions().findIndex(
      (option) => option.value === this.value() && !option.disabled,
    );

    return selectedIndex >= 0 ? selectedIndex : this.firstEnabledIndex();
  }

  private firstEnabledIndex(): number {
    return this.listOptions().findIndex((option) => !option.disabled);
  }

  private lastEnabledIndex(): number {
    const options = this.listOptions();
    for (let i = options.length - 1; i >= 0; i -= 1) {
      if (!options[i].disabled) return i;
    }

    return -1;
  }
}
