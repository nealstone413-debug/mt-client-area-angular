import {Pipe, PipeTransform} from '@angular/core';

@Pipe({
  name: 'rub',
})
export class RubPipe implements PipeTransform {
  private readonly formatter = new Intl.NumberFormat('ru-RU');

  transform(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) {
      return '0 ₽';
    }
    return `${this.formatter.format(Math.round(value))} ₽`;
  }
}
