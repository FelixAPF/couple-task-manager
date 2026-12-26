import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { InputNumber } from 'primeng/inputnumber';
import { describe, expect, it, vi } from 'vitest';
import { DecimalInputDirective } from './decimal-input.directive';

function setup(locale: string, digits = 2, value = '') {
  const input = Object.assign(new EventTarget(), {
    value, selectionStart: value.length, selectionEnd: value.length, inputMode: '',
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
    setRangeText(text: string, start: number, end: number) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
    },
  });
  const control = {
    input: () => ({nativeElement: input}),
    numberFormat: new Intl.NumberFormat(locale, {maximumFractionDigits: digits}),
    getDecimalChar: () => locale === 'fr-CA' ? ',' : '.',
    formatValue: (n: number) => String(n),
    insert: vi.fn(),
    updateValue: vi.fn((_event: Event, text: string) => input.value = text),
  };
  const injector = Injector.create({providers: [{provide: InputNumber, useValue: control}]});
  const directive = runInInjectionContext(injector, () => new DecimalInputDirective());
  directive.ngAfterViewInit();
  const type = (data: string) => {
    const event = Object.assign(new Event('beforeinput', {cancelable: true}), {inputType: 'insertText', data});
    input.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return {input, control, directive, type};
}

describe('decimal input', () => {
  for (const [locale, amount, cents] of [['fr-CA', '45,00 $', 3], ['en-CA', '$45.00', 4]] as const) {
    for (const key of [',', '.']) {
      it(`moves to cents with ${key} in ${locale} on mobile and hardware keyboards`, () => {
        const {input, type, control} = setup(locale, 2, amount);
        expect(type(key)).toBe(true);
        expect(input.selectionStart).toBe(cents);
        type('4');
        expect(control.insert).toHaveBeenCalledWith(expect.any(Event), '4');
        input.setSelectionRange(1, 1);
        input.dispatchEvent(Object.assign(new Event('keydown', {cancelable: true}), {key}));
        expect(input.selectionStart).toBe(cents);
        expect(input.value).toBe(amount);
      });
    }
  }

  it('adds a decimal before a unit without duplicating it', () => {
    const {input, type} = setup('fr-CA', 3, '45 kWh');
    type('.');
    type(',');
    expect(input.value).toBe('45, kWh');
    expect(input.selectionStart).toBe(3);
  });

  it('keeps integer controls numeric and detaches on destroy', () => {
    const {input, type, directive} = setup('en-CA', 0, '45');
    expect(input.inputMode).toBe('numeric');
    expect(type(',')).toBe(true);
    expect(input.value).toBe('45');
    directive.ngOnDestroy();
    expect(type(',')).toBe(false);
  });

  it('normalizes pasted cents and supports starting with a decimal', () => {
    const {input, type} = setup('fr-CA');
    type('.');
    expect(input.value).toBe('0,');
    input.setSelectionRange(0, 2);
    input.dispatchEvent(Object.assign(new Event('paste', {cancelable: true}), {
      clipboardData: {getData: () => '45.42'},
    }));
    expect(input.value).toBe('45,42');
  });
});
