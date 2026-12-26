import { describe, expect, it } from 'vitest';
import { detectModeIntent, reconcileMode } from './auto-mode';

describe('reconcileMode', () => {
  it('switches to plan from apply and apply-yolo on a plan verb', () => {
    expect(reconcileMode('apply', 'planifica esto')).toBe('plan');
    expect(reconcileMode('apply-yolo', 'analiza el bug')).toBe('plan');
  });

  it('leaves plan untouched on a plan verb', () => {
    expect(reconcileMode('plan', 'plan the refactor')).toBeNull();
  });

  it('switches plan → apply on an execute verb', () => {
    expect(reconcileMode('plan', 'ejecuta el plan')).toBe('apply');
  });

  it('never downgrades apply/apply-yolo on an execute verb', () => {
    expect(reconcileMode('apply', 'ejecuta')).toBeNull();
    expect(reconcileMode('apply-yolo', 'run it')).toBeNull();
  });

  it('ignores messages with no intent or with a keyword mid-sentence', () => {
    expect(reconcileMode('plan', 'arregla el bug')).toBeNull();
    expect(reconcileMode('apply', 'por favor analiza esto')).toBeNull();
  });
});

describe('detectModeIntent apply matching is whole-word', () => {
  it.each([
    'Runtime error en el login, ¿por qué falla?',
    'running the tests fails',
    'Hazard analysis of the module',
    'implementation notes for the API',
    'Ejecución de la tarea falla',
    'runner config broken',
    'Run-time error en el login',
    'haz-algo-raro falla',
    'fes-algo',
  ])('does not treat "%s" as an execute intent', (text) => {
    expect(detectModeIntent(text)).not.toBe('apply');
    expect(reconcileMode('plan', text)).not.toBe('apply');
  });

  it.each([
    'run the tests',
    'Run, please',
    'haz el cambio',
    'Haz, en este orden: x',
    'hazlo',
    'ejecuta el plan',
    'fes-ho',
    'fais-le',
    'implementa esto',
    'mach es',
    'eseguilo subito',
    'applicalo',
    'exécutez le plan',
    'appliquez les changements',
    'faites-le',
    'ejecutemos el plan',
    'implementemos esto',
    'mach-es',
    'run-it',
  ])('still treats "%s" as an execute intent', (text) => {
    expect(detectModeIntent(text)).toBe('apply');
    expect(reconcileMode('plan', text)).toBe('apply');
  });
});

describe('asking for a plan is not an execute intent (S-108 Z6-7)', () => {
  it.each([
    'haz un plan para migrar',
    'haz una planificación',
    'haz un análisis del módulo',
    'fais un plan de migration',
    'fais-moi un plan',
    'mach einen Plan dafür',
    'mache bitte eine Analyse',
    'fai un piano per il refactor',
    'faz um plano',
    'fes un pla de proves',
    'сделай план миграции',
    '做一个计划',
    '做个分析',
  ])('keeps Plan mode on "%s"', (text) => {
    expect(reconcileMode('plan', text)).toBeNull();
  });

  it.each([
    'haz el plan',
    'hazlo',
    'ejecuta un plan que ya tenemos',
    'fais le plan',
    'mach es',
    'сделай это',
    '做吧',
    'haz un commit con el plan',
    'run a plantuml render',
  ])('still switches to apply on "%s"', (text) => {
    expect(reconcileMode('plan', text)).toBe('apply');
  });
});

describe('plan requests with punctuation or an adjective (S-108 Z6-7 review)', () => {
  it.each(['¿Haz un plan?', '¡haz un plan!', '- haz un plan', 'haz un pequeño plan', 'haz una nueva planificación', 'fais un nouveau plan', 'fais une petite analyse'])(
    'keeps Plan mode on "%s"',
    (text) => expect(reconcileMode('plan', text)).toBeNull(),
  );

  it('still applies a change that only mentions a plan later', () => {
    expect(reconcileMode('plan', 'haz un cambio en el plan')).toBe('apply');
  });
});
