import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalSection, PortalStore} from './core/portal-store';
import {ThemePreference, ThemeStore} from './core/theme-store';
import {ChatView} from './features/chat/chat';
import {DocumentsView} from './features/documents/documents';
import {OverviewView} from './features/overview/overview';
import {PaymentsView} from './features/payments/payments';
import {ToursView} from './features/tours/tours';
import {DesignSystemSheet} from './shared/design-system-sheet';
import {MegapolusLogo} from './shared/megapolus-logo';

interface NavDestination {
  id: PortalSection;
  label: string;
  shortLabel: string;
  icon: string;
}

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    MatRippleModule,
    MegapolusLogo,
    DesignSystemSheet,
    OverviewView,
    ToursView,
    DocumentsView,
    PaymentsView,
    ChatView,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  readonly store = inject(PortalStore);
  readonly theme = inject(ThemeStore);

  readonly showAccountModal = signal(false);
  readonly showDesignSystemModal = signal(false);
  readonly accountSubmitting = signal(false);
  readonly accountError = signal<string | null>(null);

  readonly themeOptions: {id: ThemePreference; label: string; icon: string}[] = [
    {id: 'light', label: 'Светлая', icon: 'light_mode'},
    {id: 'dark', label: 'Тёмная', icon: 'dark_mode'},
    {id: 'system', label: 'Авто', icon: 'contrast'},
  ];

  readonly accountForm = new FormGroup({
    contractCode: new FormControl('MPT-2026-4812', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    email: new FormControl('a.morozov@example.ru', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
  });

  readonly navItems: NavDestination[] = [
    {id: 'overview', label: 'Обзор', shortLabel: 'Обзор', icon: 'home'},
    {id: 'tours', label: 'Мои туры', shortLabel: 'Туры', icon: 'luggage'},
    {id: 'documents', label: 'Документы', shortLabel: 'Документы', icon: 'description'},
    {id: 'payments', label: 'Оплата', shortLabel: 'Оплата', icon: 'payments'},
    {id: 'chat', label: 'Чат с менеджером', shortLabel: 'Чат', icon: 'forum'},
  ];

  readonly currentTitle = computed(() => {
    const active = this.store.activeSection();
    return this.navItems.find((item) => item.id === active)?.label ?? 'Обзор';
  });

  readonly clientInitials = computed(() => {
    const name = this.store.client()?.shortName ?? 'АМ';
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
  });

  ngOnInit(): void {
    void this.store.initialize();
  }

  selectNav(section: PortalSection): void {
    this.store.navigate(section);
  }

  openAccountModal(): void {
    this.accountError.set(null);
    this.showAccountModal.set(true);
  }

  closeAccountModal(): void {
    this.showAccountModal.set(false);
  }

  async onSwitchAccount(): Promise<void> {
    if (this.accountForm.invalid || this.accountSubmitting()) return;
    this.accountSubmitting.set(true);
    this.accountError.set(null);

    const {contractCode, email} = this.accountForm.getRawValue();
    const res = await this.store.signInByContract(contractCode, email);
    this.accountSubmitting.set(false);

    if (!res.ok) {
      this.accountError.set(res.message ?? 'Не удалось войти по договору.');
      return;
    }
    this.showAccountModal.set(false);
  }
}
