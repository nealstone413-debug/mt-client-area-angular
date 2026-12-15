import {ChangeDetectionStrategy, Component, ElementRef, signal, viewChild} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MatDialogModule} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';

type SafetySectionId = 'order' | 'security' | 'declines' | 'refund';

interface SafetySectionTab {
  readonly id: SafetySectionId;
  readonly label: string;
}

const SAFETY_SECTIONS: readonly SafetySectionTab[] = [
  {id: 'order', label: 'Порядок оплаты'},
  {id: 'security', label: 'Безопасность'},
  {id: 'declines', label: 'Причины отказа'},
  {id: 'refund', label: 'Возврат средств'},
];

@Component({
  selector: 'app-payment-safety-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatIconModule, MatRippleModule],
  template: `
    <div class="flex flex-col max-h-[calc(100dvh-32px)] overflow-hidden text-[var(--md-sys-color-on-surface)]">
      <!-- Fixed M3 Dialog Header -->
      <header class="shrink-0 px-6 pt-6 pb-4 space-y-4">
        <div class="flex items-start justify-between gap-4">
          <div class="flex items-start gap-3.5 min-w-0">
            <div
              class="w-11 h-11 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">verified_user</mat-icon>
            </div>
            <div class="min-w-0">
              <h2
                id="payment-safety-title"
                tabindex="-1"
                class="font-display text-xl sm:text-2xl font-bold leading-snug text-[var(--md-sys-color-on-surface)] outline-none"
              >
                Правила оплаты и безопасность платежей
              </h2>
              <p class="mt-0.5 text-sm text-[var(--md-sys-color-on-surface-variant)]">
                Конфиденциальность информации и порядок возврата денежных средств
              </p>
            </div>
          </div>

          <button
            type="button"
            matRipple
            mat-dialog-close
            aria-label="Закрыть правила оплаты"
            class="h-11 w-11 rounded-full bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] inline-flex items-center justify-center shrink-0 overflow-hidden m3-state cursor-pointer"
          >
            <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">close</mat-icon>
          </button>
        </div>

        <!-- Quick-Jump Section Bar (interactive M3 navigation controls) -->
        <nav aria-label="Разделы правил оплаты" class="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
          @for (tab of sections; track tab.id) {
            <button
              type="button"
              matRipple
              (click)="scrollToSection(tab.id)"
              [attr.aria-current]="activeSection() === tab.id ? 'true' : null"
              class="h-10 px-3.5 rounded-full text-sm font-semibold whitespace-nowrap shrink-0 overflow-hidden transition-colors cursor-pointer"
              [class]="
                activeSection() === tab.id
                  ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]'
                  : 'bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] m3-state'
              "
            >
              {{ tab.label }}
            </button>
          }
        </nav>
      </header>

      <!-- Scrollable M3 Dialog Body with Top & Bottom Hairline Dividers -->
      <div
        #scrollBody
        (scroll)="onBodyScroll()"
        class="flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-smooth border-y border-[var(--md-sys-color-outline-variant)] px-6 py-5 space-y-6 text-[15px] leading-relaxed text-[var(--md-sys-color-on-surface-variant)] [overflow-wrap:anywhere]"
      >
        <!-- Key Terms Overview (single tonal container, scannable facts) -->
        <dl
          class="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] p-4 grid grid-cols-1 sm:grid-cols-3 gap-4"
        >
          <div class="space-y-1">
            <dt class="text-xs font-semibold text-[var(--md-sys-color-primary)]">
              Банковские карты
            </dt>
            <dd class="text-sm text-[var(--md-sys-color-on-surface)]">
              Visa, MasterCard, МИР — списание только после подтверждения тура; разморозка за <span class="tabular-nums font-semibold">15</span> мин.
            </dd>
          </div>
          <div class="space-y-1">
            <dt class="text-xs font-semibold text-[var(--md-sys-color-primary)]">
              Оплата по СБП
            </dt>
            <dd class="text-sm text-[var(--md-sys-color-on-surface)]">
              Средства списываются со счёта сразу после совершения платежа.
            </dd>
          </div>
          <div class="space-y-1">
            <dt class="text-xs font-semibold text-[var(--md-sys-color-primary)]">
              Защищённый эквайринг
            </dt>
            <dd class="text-sm text-[var(--md-sys-color-on-surface)]">
              АО «АЛЬФА-БАНК» и PayKeeper — данные карты не сохраняются на сайте.
            </dd>
          </div>
        </dl>

        <!-- Section 1: Payment Procedure -->
        <section [attr.data-section]="'order'" class="space-y-3 scroll-mt-4">
          <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
            1. Порядок онлайн-оплаты
          </h3>
          <p>
            Выбрав тур на нашем сайте, вы можете оплатить его онлайн. Мы принимаем оплату банковскими картами всех основных систем: Visa, MasterCard, МИР. Во всех случаях, за исключением оплаты по Системе быстрых платежей (СБП), используется двухступенчатая форма списания платежа: сначала деньги только «замораживаются» на счету, а списываются с него только после подтверждения тура. Если тур не подтвердился и не удалось найти альтернативу, то деньги «размораживаются» на счету за <span class="tabular-nums">15</span> минут. В случае с СБП деньги списываются со счёта сразу после совершения платежа.
          </p>
          <p>
            Оплата банковскими картами осуществляется через АО «АЛЬФА-БАНК» и платёжную платформу ООО «ПЭЙКИПЕР-ПРОЦЕССИНГ» (PayKeeper).
          </p>
        </section>

        <!-- Section 2: Security & Privacy -->
        <section
          [attr.data-section]="'security'"
          class="space-y-3 pt-6 border-t border-[var(--md-sys-color-outline-variant)] scroll-mt-4"
        >
          <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
            2. Безопасность платежей и конфиденциальность
          </h3>
          <p>
            Услуга оплаты через интернет осуществляется в соответствии с Правилами международных платёжных систем Visa, MasterCard и Платёжной системы МИР на принципах соблюдения конфиденциальности и безопасности совершения платежа, для чего используются самые современные методы проверки, шифрования и передачи данных по закрытым каналам связи. Ввод данных банковской карты осуществляется на защищённой платёжной странице АО «АЛЬФА-БАНК» и PayKeeper.
          </p>
          <p>
            На странице для ввода данных банковской карты потребуется ввести данные банковской карты: номер карты, имя владельца карты, срок действия карты, трёхзначный код безопасности (CVV2 для VISA, CVC2 для MasterCard, Код Дополнительной Идентификации для МИР). Все необходимые данные пропечатаны на самой карте. Трёхзначный код безопасности — это три цифры, находящиеся на обратной стороне карты.
          </p>
          <p>
            Далее вы будете перенаправлены на страницу Вашего банка для ввода кода безопасности, который придёт к Вам в СМС. Если код безопасности к Вам не пришёл, то следует обратиться в банк, выдавший Вам карту.
          </p>
          <p>
            Предоставляемая вами персональная информация (имя, адрес, телефон, e-mail, номер банковской карты) является конфиденциальной и не подлежит разглашению. Данные вашей кредитной карты передаются только в зашифрованном виде и не сохраняются на нашем Web-сервере.
          </p>
        </section>

        <!-- Section 3: Declined Payments -->
        <section
          [attr.data-section]="'declines'"
          class="space-y-3 pt-6 border-t border-[var(--md-sys-color-outline-variant)] scroll-mt-4"
        >
          <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
            3. Случаи отказа в совершении платежа
          </h3>
          <ul class="list-disc pl-5 space-y-2 marker:text-[var(--md-sys-color-primary)]">
            <li>
              банковская карта не предназначена для совершения платежей через интернет, о чём можно узнать, обратившись в Ваш банк;
            </li>
            <li>
              недостаточно средств для оплаты на банковской карте — подробнее о наличии средств можно узнать, обратившись в банк, выпустивший карту;
            </li>
            <li>данные банковской карты введены неверно;</li>
            <li>истёк срок действия банковской карты.</li>
          </ul>
          <p>
            Срок действия карты, как правило, указан на лицевой стороне карты (это месяц и год, до которого действительна карта). Подробнее о сроке действия карты Вы можете узнать, обратившись в банк, выпустивший банковскую карту.
          </p>
          <p>
            По вопросам оплаты с помощью банковской карты и иным вопросам, связанным с работой сайта, Вы можете обращаться по телефону:
            <a
              href="tel:+74951201626"
              class="font-semibold tabular-nums text-[var(--md-sys-color-primary)] underline-offset-2 hover:underline"
            >8 (495) 120-16-26</a>.
          </p>
        </section>

        <!-- Section 4: Cancellation & Refunds -->
        <section
          [attr.data-section]="'refund'"
          class="space-y-3 pt-6 border-t border-[var(--md-sys-color-outline-variant)] scroll-mt-4"
        >
          <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
            4. Правила отказа от услуг и возврата средств
          </h3>
          <p>
            При оплате картами возврат наличными денежными средствами не допускается. Порядок возврата регулируется правилами международных платёжных систем. Процедура возврата товара регламентируется статьёй <span class="tabular-nums">32</span> федерального закона «О защите прав потребителей».
          </p>
          <p>
            Потребитель вправе отказаться от исполнения договора о выполнении работ (оказании услуг) в любое время при условии оплаты исполнителю фактически понесённых им расходов (далее ФПР), связанных с исполнением обязательств по данному договору.
          </p>
          <p>
            Для возврата денежных средств на банковскую карту необходимо заполнить «Заявление о возврате денежных средств», которое высылается по требованию компанией на электронный адрес, и отправить его вместе с приложением копии паспорта по адресу
            <a
              href="mailto:mt@megapolus-tours.ru"
              class="font-semibold text-[var(--md-sys-color-primary)] underline-offset-2 hover:underline"
            >mt&#64;megapolus-tours.ru</a>.
            Возврат денежных средств будет осуществлён на банковскую карту в течение <span class="tabular-nums">21</span> (двадцати одного) рабочего дня со дня получения «Заявления о возврате денежных средств» Компанией.
          </p>
          <p>
            Для возврата денежных средств по операциям, проведённым с ошибками, необходимо обратиться с письменным заявлением и приложением копии паспорта и чеков/квитанций, подтверждающих ошибочное списание. Данное заявление необходимо направить по адресу
            <a
              href="mailto:mt@megapolus-tours.ru"
              class="font-semibold text-[var(--md-sys-color-primary)] underline-offset-2 hover:underline"
            >mt&#64;megapolus-tours.ru</a>.
            Сумма будет возвращена за минусом ФПР (при их наличии). Срок рассмотрения Заявления и возврата денежных средств начинает исчисляться с момента получения Компанией Заявления и рассчитывается в рабочих днях без учёта праздников и выходных дней.
          </p>
        </section>
      </div>

      <!-- Fixed M3 Dialog Actions Footer -->
      <footer class="shrink-0 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <a
          href="tel:+74951201626"
          class="inline-flex items-center gap-2 min-h-11 px-3 -ml-3 rounded-full text-sm font-semibold tabular-nums text-[var(--md-sys-color-primary)] overflow-hidden m3-state whitespace-nowrap"
        >
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]" aria-hidden="true">call</mat-icon>
          <span>8 (495) 120-16-26</span>
        </a>

        <button
          type="button"
          matRipple
          mat-dialog-close
          class="inline-flex items-center justify-center h-11 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm sm:text-base font-semibold overflow-hidden m3-state whitespace-nowrap cursor-pointer"
        >
          Закрыть
        </button>
      </footer>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }
    `,
  ],
})
export class PaymentSafetyDialog {
  readonly sections = SAFETY_SECTIONS;
  readonly activeSection = signal<SafetySectionId>('order');
  private readonly scrollBody = viewChild<ElementRef<HTMLElement>>('scrollBody');

  scrollToSection(sectionId: SafetySectionId): void {
    this.activeSection.set(sectionId);
    const container = this.scrollBody()?.nativeElement;
    const target = container?.querySelector<HTMLElement>(`[data-section="${sectionId}"]`);
    target?.scrollIntoView({behavior: 'smooth', block: 'start'});
  }

  onBodyScroll(): void {
    const container = this.scrollBody()?.nativeElement;
    if (!container) return;

    const containerTop = container.getBoundingClientRect().top;
    const nodes = container.querySelectorAll<HTMLElement>('[data-section]');
    let current: SafetySectionId = 'order';
    for (const node of nodes) {
      const offset = node.getBoundingClientRect().top - containerTop;
      if (offset <= 48) {
        current = node.dataset['section'] as SafetySectionId;
      }
    }
    if (this.activeSection() !== current) {
      this.activeSection.set(current);
    }
  }
}
