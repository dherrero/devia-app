import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeAll } from 'vitest';
import {
  SelectComponent,
  SelectOptionComponent,
  type SelectOption,
} from './component';

beforeAll(() => {
  class TestMutationObserver {
    observe(): void {}
    disconnect(): void {}
    takeRecords(): MutationRecord[] {
      return [];
    }
  }

  globalThis.MutationObserver = TestMutationObserver as typeof MutationObserver;
});

@Component({
  template: `
    <dv-select
      label="Status"
      placeholder="Choose status"
      [options]="options"
      (valueChange)="value = $event"
    />
  `,
  imports: [SelectComponent],
})
class SelectHostComponent {
  value = '';
  options: SelectOption[] = [
    { value: 'open', label: 'Open' },
    { value: 'closed', label: 'Closed' },
  ];
}

@Component({
  template: `
    <dv-select label="Priority" (valueChange)="value = $event">
      <dv-select-option value="high" label="High priority">
        <strong>High</strong>
        <span>priority</span>
      </dv-select-option>
    </dv-select>
  `,
  imports: [SelectComponent, SelectOptionComponent],
})
class ProjectedSelectHostComponent {
  value = '';
}

@Component({
  template: `<dv-select label="Modelo" [options]="options" (valueChange)="value = $event" />`,
  imports: [SelectComponent],
})
class LongSelectHostComponent {
  value = '';
  options: SelectOption[] = Array.from({ length: 500 }, (_, i) => ({
    value: `provider/model-${i}`,
    label: i === 321 ? 'deepseek/deepseek-v4-flash' : `provider/model-${i}`,
  }));
}

@Component({
  template: `<dv-select label="Spec" [options]="options" />`,
  imports: [SelectComponent],
})
class TonedSelectHostComponent {
  options: SelectOption[] = [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B', tone: 'warn' },
  ];
}

describe('SelectComponent — option tone (S-105)', () => {
  it('paints a warn option and the trigger when it is selected', async () => {
    await TestBed.configureTestingModule({ imports: [TonedSelectHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(TonedSelectHostComponent);
    fixture.detectChanges();
    const trigger: HTMLButtonElement = fixture.nativeElement.querySelector('[role="combobox"]');
    const value = () => fixture.nativeElement.querySelector('.dv-select__value') as HTMLElement;
    const open = async () => {
      trigger.click();
      fixture.detectChanges();
      await fixture.whenStable();
      return Array.from(document.querySelectorAll<HTMLButtonElement>('.dv-select__option'));
    };

    let options = await open();
    expect(options.map((o) => o.classList.contains('dv-select__option--warn'))).toEqual([false, true]);

    options[1]!.click();
    fixture.detectChanges();
    expect(value().classList.contains('dv-select__value--warn')).toBe(true);

    options = await open();
    options[0]!.click();
    fixture.detectChanges();
    expect(value().classList.contains('dv-select__value--warn')).toBe(false);
  });
});

describe('SelectComponent — long lists (T-677)', () => {
  const panelOptions = (): HTMLButtonElement[] =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('.dv-select__option'));
  const search = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('.dv-select__search');

  async function openLong() {
    await TestBed.configureTestingModule({ imports: [LongSelectHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(LongSelectHostComponent);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('[role="combobox"]').click();
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('shows a search box on its own for a list of 500 options', async () => {
    await openLong();
    expect(search()).not.toBeNull();
    expect(panelOptions().length).toBe(500);
  });

  it('finds a model by typing part of its name, and picks it', async () => {
    const fixture = await openLong();
    const box = search()!;
    box.value = 'deepseek-v4';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(panelOptions().map((o) => o.textContent?.trim())).toEqual(['deepseek/deepseek-v4-flash']);

    panelOptions()[0].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.value).toBe('provider/model-321');
  });

  it('says so when nothing matches, and the Enter key picks the first match', async () => {
    const fixture = await openLong();
    const box = search()!;
    box.value = 'no-existe-zzz';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(document.querySelector('.dv-select__empty')?.textContent).toContain('Sin resultados');

    box.value = 'model-7';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.value).toBe('provider/model-7');
  });

  it('a short list gets no search box', async () => {
    await TestBed.configureTestingModule({ imports: [SelectHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(SelectHostComponent);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('[role="combobox"]').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(search()).toBeNull();
  });
});

describe('SelectComponent', () => {
  let fixture: ComponentFixture<SelectComponent>;
  let component: SelectComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SelectComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(SelectComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('creates', () => expect(component).toBeTruthy());
  it('writes value via CVA', () => {
    component.writeValue('foo');
    expect((component as any).value()).toBe('foo');
  });
  it('disables via CVA', () => {
    component.setDisabledState(true);
    expect((component as any).isDisabled()).toBe(true);
  });

  it('does not render a native select control', () => {
    expect(fixture.nativeElement.querySelector('select')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[role="combobox"]'),
    ).toBeTruthy();
  });

  it('opens the custom listbox and emits selected option values', async () => {
    const hostFixture = TestBed.createComponent(SelectHostComponent);
    hostFixture.detectChanges();

    const trigger =
      hostFixture.nativeElement.querySelector<HTMLButtonElement>(
        '[role="combobox"]',
      );
    trigger?.click();
    hostFixture.detectChanges();
    await hostFixture.whenStable();

    const options =
      document.querySelectorAll<HTMLButtonElement>('.dv-select__option');
    expect(options.length).toBe(2);

    options[1].click();
    hostFixture.detectChanges();

    expect(hostFixture.componentInstance.value).toBe('closed');
    expect(trigger?.textContent).toContain('Closed');
  });

  it('uses the trigger width as the overlay minimum width', async () => {
    const hostFixture = TestBed.createComponent(SelectHostComponent);
    hostFixture.detectChanges();

    const trigger =
      hostFixture.nativeElement.querySelector<HTMLButtonElement>(
        '[role="combobox"]',
      );
    trigger?.click();
    hostFixture.detectChanges();
    await hostFixture.whenStable();

    const overlayPane =
      document.querySelector<HTMLElement>('.cdk-overlay-pane');
    const panel = document.querySelector<HTMLElement>('.dv-select__panel');

    expect(overlayPane?.style.minWidth).toBe(
      `${trigger?.getBoundingClientRect().width}px`,
    );
    expect(panel?.style.minWidth).toBe(
      `${trigger?.getBoundingClientRect().width}px`,
    );
    expect(overlayPane?.style.width).toBe('');
  });

  it('renders projected option content in the custom listbox', async () => {
    const hostFixture = TestBed.createComponent(ProjectedSelectHostComponent);
    hostFixture.detectChanges();

    const trigger =
      hostFixture.nativeElement.querySelector<HTMLButtonElement>(
        '[role="combobox"]',
      );
    trigger?.click();
    hostFixture.detectChanges();
    await hostFixture.whenStable();

    const option =
      document.querySelector<HTMLButtonElement>('.dv-select__option');
    expect(option?.textContent).toContain('High');
    expect(option?.textContent).toContain('priority');

    option?.click();
    hostFixture.detectChanges();

    expect(hostFixture.componentInstance.value).toBe('high');
    expect(trigger?.textContent).toContain('High');
  });
});
