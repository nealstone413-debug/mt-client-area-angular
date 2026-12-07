import {ChangeDetectionStrategy, Component, inject, input} from '@angular/core';
import {ThemeStore} from '../core/theme-store';

@Component({
  selector: 'app-megapolus-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="inline-flex items-center select-none whitespace-nowrap shrink-0">
      @if (theme.isDark()) {
        <img
          src="/assets/aistudio/MT%20Logo.svg"
          alt="Megapolus Tours"
          width="330"
          height="73"
          referrerpolicy="no-referrer"
          class="w-auto object-contain block"
          [style.height.px]="height()"
        />
      } @else {
        <img
          src="/assets/aistudio/logo_mt_a8371a2f.png"
          alt="Megapolus Tours"
          width="345"
          height="74"
          referrerpolicy="no-referrer"
          class="w-auto object-contain block"
          [style.height.px]="height()"
        />
      }
    </span>
  `,
})
export class MegapolusLogo {
  protected readonly theme = inject(ThemeStore);
  readonly height = input<number>(34);
  readonly compact = input<boolean>(false);
}
