import {isPlatformBrowser} from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import {Bitrix24Service} from '../../core/services/bitrix24.service';

@Component({
  selector: 'app-booking-cover',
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
    @if (cover(); as url) {
      <img
        #coverImg
        [src]="url"
        alt=""
        aria-hidden="true"
        class="absolute inset-0 w-full h-full object-cover transition-opacity duration-[var(--md-sys-motion-duration-medium4)] ease-[var(--md-sys-motion-easing-emphasized-decelerate)]"
        [class.opacity-0]="!loaded()"
        [class.opacity-100]="loaded()"
        (load)="loaded.set(true)"
        (error)="onImageError()"
      />
    }
  `,
})
export class BookingCover {
  readonly bookingId = input.required<string>();
  readonly cover = signal<string | null>(null);
  readonly loading = signal(true);
  readonly loaded = signal(false);
  readonly pending = computed(() => this.loading() || (this.cover() !== null && !this.loaded()));
  private readonly visible = signal(false);
  private readonly imgRef = viewChild<ElementRef<HTMLImageElement>>('coverImg');
  private readonly api = inject(Bitrix24Service);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly element = inject(ElementRef<HTMLElement>);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      if (typeof IntersectionObserver === 'undefined') {
        this.visible.set(true);
        return;
      }
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            this.visible.set(true);
            observer.disconnect();
          }
        },
        {rootMargin: '200px'},
      );
      observer.observe(this.element.nativeElement);
      this.destroyRef.onDestroy(() => observer.disconnect());
    });

    effect((onCleanup) => {
      const id = this.bookingId();
      const visible = this.visible();
      this.cover.set(null);
      this.loaded.set(false);
      this.loading.set(true);
      if (!isPlatformBrowser(this.platformId) || !visible) return;
      let active = true;
      onCleanup(() => {
        active = false;
      });
      void this.api
        .getCustomerCover(id)
        .then((url) => {
          if (!active) return;
          this.cover.set(url);
          this.loading.set(false);
        })
        .catch(() => {
          if (!active) return;
          this.cover.set(null);
          this.loading.set(false);
        });
    });

    effect(() => {
      const url = this.cover();
      const el = this.imgRef()?.nativeElement;
      if (!url || !el || !el.complete) return;
      if (el.naturalWidth > 0) {
        this.loaded.set(true);
      } else {
        this.onImageError();
      }
    });
  }

  onImageError(): void {
    this.cover.set(null);
    this.loading.set(false);
  }
}
