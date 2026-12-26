import { AfterViewInit, Directive, inject, OnDestroy } from '@angular/core';
import { InputNumber } from 'primeng/inputnumber';

/** Bridge physical keyboards and mobile keyboards that only send beforeinput. */
@Directive({selector: 'p-inputnumber', standalone: true})
export class DecimalInputDirective implements AfterViewInit, OnDestroy {
  private readonly control = inject(InputNumber);
  private readonly listeners = new AbortController();

  ngAfterViewInit(): void {
    const input = this.control.input().nativeElement;
    const options = {capture: true, signal: this.listeners.signal};
    const editable = () => !input.disabled && !input.readOnly;
    const precision = () => this.control.numberFormat?.resolvedOptions().maximumFractionDigits ?? 0;
    input.inputMode = precision() ? 'decimal' : 'numeric';

    const decimal = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!precision()) return;
      const mark = this.control.getDecimalChar();
      const selectedAll = input.selectionStart === 0 && input.selectionEnd === input.value.length;
      if (selectedAll || !/\d/.test(input.value)) {
        // Leave this transient zero in the editor until the first digit or blur.
        // Updating ngModel now would reformat it and erase a trailing decimal.
        input.value = (input.value === '-' && !selectedAll ? '-' : '') + this.control.formatValue(0);
      }
      // Currency fields already contain cents. Move past the separator even
      // when the cursor is at the end of the formatted amount or its suffix.
      let index = input.value.indexOf(mark);
      if (index < 0) {
        index = input.value.search(/\d\D*$/) + 1;
        input.setRangeText(mark, index, index, 'end');
      }
      input.setSelectionRange(index + 1, index + 1);
    };

    input.addEventListener('keydown', event => {
      if (!editable() || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.key === '.' || event.key === ',' || event.code === 'NumpadDecimal') decimal(event);
    }, options);

    input.addEventListener('beforeinput', event => {
      if (!editable() || !event.cancelable || event.isComposing || event.inputType !== 'insertText') return;
      const text = event.data ?? '';
      if (text === '.' || text === ',') decimal(event);
      else if (/^\d$/.test(text)) {
        event.preventDefault();
        this.control.insert(event, text);
      }
    }, options);

    input.addEventListener('paste', event => {
      if (!editable() || !precision()) return;
      const text = event.clipboardData?.getData('text/plain').trim() ?? '';
      const match = /^-?\d*[.,](\d+)$/.exec(text);
      if (!match || match[1].length > precision()) return;
      if (input.value && (input.selectionStart !== 0 || input.selectionEnd !== input.value.length)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const normalized = text.replace(/[.,]/, this.control.getDecimalChar());
      this.control.updateValue(event, normalized, normalized, 'range-insert');
    }, options);
  }

  ngOnDestroy(): void {
    this.listeners.abort();
  }
}
