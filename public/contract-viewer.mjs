const TICKET_ID_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const POLL_INTERVAL_MS = 500;
const MISSING_GRACE_MS = 10_000;
const TOTAL_TIMEOUT_MS = 90_000;

const spinner = document.getElementById('spinner');
const titleEl = document.getElementById('title');
const statusEl = document.getElementById('status');
const closeBtn = document.getElementById('close-btn');

closeBtn?.addEventListener('click', () => window.close());

function showError(heading, message) {
  if (spinner) spinner.hidden = true;
  if (titleEl) titleEl.textContent = heading;
  if (statusEl) {
    statusEl.textContent = message;
    statusEl.classList.add('is-error');
  }
  if (closeBtn) closeBtn.hidden = false;
}

const rawHash = window.location.hash.replace(/^#/, '');
const ticketId = TICKET_ID_PATTERN.test(rawHash) ? rawHash : '';

if (!ticketId) {
  showError('Договор не выбран', 'Откройте договор из личного кабинета.');
} else {
  const startedAt = Date.now();
  let stopped = false;
  let sawPending = false;
  let timer = null;

  const statusUrl = `/api/customer/contracts/${encodeURIComponent(ticketId)}/status`;
  const pdfUrl = `/api/customer/contracts/${encodeURIComponent(ticketId)}`;

  async function poll() {
    if (stopped) return;
    const elapsed = Date.now() - startedAt;
    if (elapsed >= TOTAL_TIMEOUT_MS) {
      stopped = true;
      showError(
        'Не удалось дождаться формирования договора',
        'Пожалуйста, вернитесь в личный кабинет и попробуйте открыть договор ещё раз.',
      );
      return;
    }

    try {
      const response = await fetch(statusUrl, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (response.status === 401) {
        stopped = true;
        showError('Сессия завершена', 'Вернитесь в личный кабинет и войдите снова, чтобы открыть договор.');
        return;
      }
      if (response.ok) {
        const data = await response.json();
        if (data?.status === 'ready') {
          stopped = true;
          window.location.replace(pdfUrl);
          return;
        }
        if (data?.status === 'error') {
          stopped = true;
          const message = typeof data.message === 'string' && data.message.trim()
            ? data.message.trim()
            : 'Не удалось подготовить договор. Попробуйте ещё раз или обратитесь к менеджеру.';
          showError('Не удалось подготовить договор', message);
          return;
        }
        if (data?.status === 'pending') {
          sawPending = true;
        } else if (data?.status === 'missing' && (sawPending || elapsed >= MISSING_GRACE_MS)) {
          stopped = true;
          showError(
            'Ссылка на договор недействительна',
            'Срок действия ссылки истёк. Вернитесь в личный кабинет и откройте договор заново.',
          );
          return;
        }
      }
    } catch {
      // Transient network hiccup; retry until timeout.
    }

    if (!stopped) {
      timer = window.setTimeout(poll, POLL_INTERVAL_MS);
    }
  }

  window.addEventListener('pagehide', () => {
    stopped = true;
    if (timer !== null) window.clearTimeout(timer);
  });

  void poll();
}
