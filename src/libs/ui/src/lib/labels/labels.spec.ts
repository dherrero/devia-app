import { signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { AlertComponent } from '../layout/alert';
import { DatepickerComponent } from '../forms/datepicker';
import { SelectComponent } from '../forms/select';
import { SpinnerComponent } from '../atoms/spinner';
import { ThemeToggleComponent } from '../navigation/theme-toggle';
import { DEFAULT_DV_LABELS, DV_LABELS, type DvLabels } from './labels';

const labels = signal<DvLabels>({ ...DEFAULT_DV_LABELS });

function render<T>(component: Type<T>, inputs: Record<string, unknown> = {}): HTMLElement {
  TestBed.configureTestingModule({ providers: [{ provide: DV_LABELS, useValue: labels }] });
  const fixture = TestBed.createComponent(component);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('library labels follow DV_LABELS', () => {
  beforeEach(() =>
    labels.set({
      ...DEFAULT_DV_LABELS,
      loading: 'L!',
      closeAlert: 'A!',
      toDarkMode: 'T!',
      toLightMode: 'T!',
      openCalendar: 'C!',
      pickDate: 'P!',
    }),
  );

  it.each([
    ['spinner', SpinnerComponent, {}, 'L!'],
    ['alert', AlertComponent, { dismissible: true }, 'A!'],
    ['theme toggle', ThemeToggleComponent, {}, 'T!'],
    ['datepicker', DatepickerComponent, {}, 'C!'],
  ] as const)('%s', (_name, component, inputs, expected) => {
    expect(render(component as Type<unknown>, inputs).innerHTML).toContain(expected);
  });

  it('the datepicker placeholder comes from the labels unless the caller sets one', () => {
    expect(render(DatepickerComponent).innerHTML).toContain('P!');
  });

  it('ships English defaults', () => {
    expect(DEFAULT_DV_LABELS.noResults).toBe('No results');
    expect(SelectComponent).toBeDefined();
  });
});
