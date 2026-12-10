import {ChangeDetectionStrategy, Component, inject, output, signal} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {firstValueFrom} from 'rxjs';
import {Bitrix24Service} from '../../core/services/bitrix24.service';
import {MegapolusLogo} from '../../shared/megapolus-logo';
import type {CustomerBookingDetail} from '../../../shared/customer-detail.models';

@Component({
  selector: 'app-customer-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MegapolusLogo],
  template: `
    <main class="min-h-dvh bg-[var(--md-sys-color-background)] text-[var(--md-sys-color-on-surface)]">
      <header class="flex items-center justify-between gap-4 p-4">
        <app-megapolus-logo [height]="36" />
        <button mat-button type="button" (click)="logoutRequested.emit()">Выйти</button>
      </header>
      @if (loading()) { <mat-progress-bar mode="indeterminate" aria-label="Загрузка данных" /> }
      <div class="mx-auto w-full max-w-4xl p-2 space-y-2">
        @if (error()) {
          <section class="m3-surface-card p-6 space-y-4" role="alert">
            <p>Не удалось безопасно загрузить данные. Попробуйте ещё раз или обратитесь к менеджеру.</p>
            <button mat-flat-button type="button" (click)="load()">Повторить</button>
          </section>
        } @else if (data(); as result) {
          <section class="m3-surface-card p-6 space-y-2">
            <h1 class="text-2xl font-bold">Профиль клиента</h1>
            @if (result.profile.fullName) { <p>{{ result.profile.fullName }}</p> }
            @if (result.profile.email) { <p>{{ result.profile.email }}</p> }
            @if (result.profile.phone) { <p>{{ result.profile.phone }}</p> }
          </section>
          <section class="m3-surface-card p-6 space-y-4">
            <h2 class="text-xl font-bold">Мои бронирования</h2>
            @if (result.bookings.length === 0) {
              <p>Бронирования не найдены.</p>
            } @else {
              <ul class="space-y-2">
                @for (booking of result.bookings; track booking.id) {
                  <li class="m3-surface-tonal p-6 flex items-center justify-between gap-4">
                    <span class="font-semibold">{{ booking.title }}</span>
                    <button mat-button type="button" (click)="openBooking(booking.id)" [disabled]="detailLoading()">Детали</button>
                  </li>
                }
              </ul>
            }
            @if (detailLoading()) { <mat-progress-bar mode="indeterminate" aria-label="Загрузка тура" /> }
            @if (detailError()) { <p role="alert">Не удалось загрузить информацию о туре или документ. Попробуйте ещё раз.</p> }
            @if (detail(); as tour) {
              <section class="m3-surface-tonal p-6 space-y-4" aria-label="Детали бронирования">
                <div class="flex items-center justify-between gap-4"><h3 class="text-xl font-bold">{{ tour.title }}</h3><button mat-button type="button" (click)="detail.set(null)">Закрыть</button></div>
                @if (tour.startDate || tour.endDate) { <p>Даты: {{ tour.startDate || '—' }} — {{ tour.endDate || '—' }}</p> }
                <div><h4 class="font-semibold">Туристы</h4>
                  @if (tour.tourists.length) { <ul>@for (person of tour.tourists; track person.id) { <li>{{ person.name }}</li> }</ul> }
                  @else { <p>Нет данных о туристах.</p> }
                </div>
                <div><h4 class="font-semibold">Услуги</h4>
                  @if (tour.services.length) { <ul class="space-y-2">@for (service of tour.services; track service.id) {
                    <li><span>{{ service.title }}</span>@if (service.hotel) { <span> · {{ service.hotel }}</span> }@if (service.meal) { <span> · {{ service.meal }}</span> }@if (service.transferFrom) { <span> · {{ service.transferFrom }}</span> }
                      @if (service.details.length) { <dl class="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)]">@for (item of service.details; track item.label) { <div><dt class="inline">{{ item.label }}: </dt><dd class="inline">{{ item.value }}</dd></div> }</dl> }
                    </li>
                  }</ul> } @else { <p>Нет данных об услугах.</p> }
                </div>
                <div><h4 class="font-semibold">Документы</h4>
                  @if (tour.documents.length) { <ul>@for (doc of tour.documents; track doc.id) {
                    <li><button mat-button type="button" (click)="download(tour.id, doc.id)" [disabled]="downloading()"><mat-icon>download</mat-icon>{{ doc.title }}</button></li>
                  }</ul> } @else { <p>Документы пока не загружены.</p> }
                </div>
              </section>
            }
            <p class="text-sm text-[var(--md-sys-color-on-surface-variant)]">Оплата и чат пока подключаются.</p>
          </section>
        }
      </div>
    </main>
  `,
})
export class CustomerOverviewView {
  private readonly api = inject(Bitrix24Service);
  readonly logoutRequested = output<void>();
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly detail = signal<CustomerBookingDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal(false);
  readonly downloading = signal(false);
  readonly data = signal<Awaited<ReturnType<typeof this.fetchData>> | null>(null);

  constructor() { void this.load(); }
  private fetchData() { return firstValueFrom(this.api.getCustomerOverview()); }
  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(false);
    try { this.data.set(await this.fetchData()); }
    catch { this.error.set(true); }
    finally { this.loading.set(false); }
  }

  async openBooking(id: string): Promise<void> {
    if (this.detailLoading()) return;
    this.detailLoading.set(true); this.detailError.set(false); this.detail.set(null);
    try { this.detail.set(await firstValueFrom(this.api.getCustomerBooking(id))); }
    catch { this.detailError.set(true); }
    finally { this.detailLoading.set(false); }
  }

  async download(bookingId: string, fileId: string): Promise<void> {
    if (this.downloading()) return;
    this.downloading.set(true); this.detailError.set(false);
    try {
      const response = await firstValueFrom(this.api.downloadCustomerDocument(bookingId, fileId));
      if (!response.body) throw new Error('Empty document');
      const match = /filename="(document\.(?:pdf|docx|doc|jpg|png|zip|xlsx|bin))"/.exec(response.headers.get('content-disposition') ?? '');
      const url = URL.createObjectURL(response.body);
      const link = document.createElement('a'); link.href = url; link.download = match?.[1] ?? 'document.bin';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { this.detailError.set(true); }
    finally { this.downloading.set(false); }
  }
}
