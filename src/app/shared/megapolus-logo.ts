import {ChangeDetectionStrategy, Component, input} from '@angular/core';

@Component({
  selector: 'app-megapolus-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="inline-flex items-center select-none whitespace-nowrap shrink-0 transition-colors"
      [class]="
        compact()
          ? 'dark:bg-[#F4F9F9] dark:px-2 dark:py-1 dark:rounded-lg'
          : 'dark:bg-[#F4F9F9] dark:px-2.5 dark:py-1.5 dark:rounded-xl'
      "
    >
      <img
        src="/assets/aistudio/logo_mt_a8371a2f.png"
        alt="Megapolus Tours"
        width="345"
        height="74"
        referrerpolicy="no-referrer"
        class="w-auto object-contain block"
        [style.height.px]="height()"
      />
    </span>
  `,
})
export class MegapolusLogo {
  readonly height = input<number>(34);
  readonly compact = input<boolean>(false);
}
