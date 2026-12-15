import {isPlatformBrowser} from '@angular/common';
import {afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, effect, ElementRef, inject, input, PLATFORM_ID, signal} from '@angular/core';
import {Bitrix24Service} from '../../core/services/bitrix24.service';

@Component({
  selector: 'app-booking-cover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {class: 'absolute inset-0 pointer-events-none overflow-hidden'},
  template: `
    @if (cover(); as url) {
      <img
        [src]="url"
        alt=""
        aria-hidden="true"
        class="absolute inset-0 w-full h-full object-cover transition-opacity duration-[var(--md-sys-motion-duration-medium4)] ease-[var(--md-sys-motion-easing-emphasized-decelerate)]"
        [class.opacity-0]="!loaded()"
        [class.opacity-100]="loaded()"
        (load)="loaded.set(true)"
        (error)="cover.set(null)"
      />
    }
  `,
})
export class BookingCover {
  readonly bookingId = input.required<string>();
  readonly cover = signal<string | null>(null);
  readonly loaded = signal(false);
  private readonly visible = signal(false);
  private readonly api = inject(Bitrix24Service);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly element = inject(ElementRef<HTMLElement>);
  private readonly destroyRef = inject(DestroyRef);
  constructor() {
    afterNextRender(() => {
      if (typeof IntersectionObserver === 'undefined') { this.visible.set(true); return; }
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) { this.visible.set(true); observer.disconnect(); }
      }, {rootMargin: '200px'});
      observer.observe(this.element.nativeElement);
      this.destroyRef.onDestroy(() => observer.disconnect());
    });
    effect((onCleanup) => {
      const id = this.bookingId();
      const visible = this.visible();
      this.cover.set(null);
      this.loaded.set(false);
      if (!isPlatformBrowser(this.platformId) || !visible) return;
      let active = true;
      onCleanup(() => { active = false; });
      void this.api.getCustomerCover(id).then((url) => { if (active) this.cover.set(url); });
    });
  }
}
