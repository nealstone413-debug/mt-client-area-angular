import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  signal,
  viewChild,
} from '@angular/core';

@Component({
  selector: 'app-tour-cover-image',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'absolute inset-0 pointer-events-none overflow-hidden',
    '[attr.aria-busy]': "pending() ? 'true' : null",
  },
  template: `
    <div
      aria-hidden="true"
      class="absolute inset-0 m3-skeleton-cover transition-opacity duration-[var(--md-sys-motion-duration-medium2)] ease-[var(--md-sys-motion-easing-standard)]"
      [class.opacity-100]="pending()"
      [class.opacity-0]="!pending()"
      [class.m3-skeleton-paused]="!pending()"
    ></div>
    @if (src() && !failed()) {
      <img
        #coverImg
        [src]="src()"
        [alt]="alt()"
        referrerpolicy="no-referrer"
        class="absolute inset-0 w-full h-full object-cover transition-opacity duration-[var(--md-sys-motion-duration-medium4)] ease-[var(--md-sys-motion-easing-emphasized-decelerate)]"
        [class.opacity-0]="!loaded()"
        [class.opacity-100]="loaded()"
        (load)="onLoad()"
        (error)="onError()"
      />
    }
  `,
})
export class TourCoverImage {
  readonly src = input.required<string>();
  readonly alt = input<string>('');
  readonly loaded = signal(false);
  readonly failed = signal(false);
  readonly pending = computed(() => Boolean(this.src()) && !this.loaded() && !this.failed());
  private readonly imgRef = viewChild<ElementRef<HTMLImageElement>>('coverImg');

  constructor() {
    effect(() => {
      this.src();
      this.loaded.set(false);
      this.failed.set(false);
    });

    effect(() => {
      const el = this.imgRef()?.nativeElement;
      if (!el || !el.complete) return;
      if (el.naturalWidth > 0) {
        this.loaded.set(true);
      } else {
        this.failed.set(true);
      }
    });
  }

  onLoad(): void {
    this.loaded.set(true);
  }

  onError(): void {
    this.failed.set(true);
  }
}
