import { InjectionToken, signal, type Signal } from '@angular/core';

/** The library's own wording. The host app replaces it to follow its language. */
export const DEFAULT_DV_LABELS = {
  loading: 'Loading',
  assistant: 'Assistant',
  user: 'User',
  closeAlert: 'Close alert',
  close: 'Close',
  cancel: 'Cancel',
  confirm: 'Confirm',
  search: 'Search',
  searchPlaceholder: 'Search…',
  noResults: 'No results',
  noOptions: 'No options',
  pickDate: 'Pick a date',
  clearDate: 'Clear date',
  openCalendar: 'Open calendar',
  previousMonth: 'Previous month',
  nextMonth: 'Next month',
  toLightMode: 'Switch to light mode',
  toDarkMode: 'Switch to dark mode',
  toVioletTheme: 'Switch to Violet theme',
  toNavyTheme: 'Switch to Navy theme',
};

export type DvLabels = Record<keyof typeof DEFAULT_DV_LABELS, string>;

export const DV_LABELS = new InjectionToken<Signal<DvLabels>>('DV_LABELS', {
  providedIn: 'root',
  factory: () => signal<DvLabels>(DEFAULT_DV_LABELS),
});
