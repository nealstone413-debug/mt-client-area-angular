import {ChangeDetectionStrategy, Component, input} from '@angular/core';

@Component({
  selector: 'app-inline-loader',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'inline-flex items-center justify-center shrink-0',
    '[attr.role]': 'decorative() ? null : "status"',
    '[attr.aria-label]': 'decorative() ? null : label()',
    '[attr.aria-hidden]': 'decorative() ? "true" : null',
  },
  template: `
    <svg
      [attr.width]="size()"
      [attr.height]="size()"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      class="m3-spinner-svg"
    >
      <circle
        cx="12"
        cy="12"
        r="9.5"
        stroke="currentColor"
        stroke-opacity="0.22"
        stroke-width="2.75"
      />
      <circle
        cx="12"
        cy="12"
        r="9.5"
        stroke="currentColor"
        stroke-width="2.75"
        stroke-linecap="round"
        class="m3-spinner-arc"
      />
    </svg>
    @if (!decorative()) {
      <span class="sr-only">{{ label() }}</span>
    }
  `,
})
export class InlineLoader {
  readonly size = input<number>(20);
  readonly label = input<string>('Загрузка');
  readonly decorative = input<boolean>(false);
}
