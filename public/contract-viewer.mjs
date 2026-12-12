const CONTRACT_URL_PATTERN = /^\/api\/customer\/contracts\/[A-Za-z0-9_-]{32,64}$/;
const CHANNEL_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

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
const channelId = CHANNEL_ID_PATTERN.test(rawHash) ? rawHash : '';

if (!channelId) {
  showError('Договор не выбран', 'Откройте договор из личного кабинета.');
} else {
  let channel = null;
  const timeout = window.setTimeout(() => {
    channel?.close();
    showError(
      'Не удалось дождаться формирования договора',
      'Пожалуйста, вернитесь в личный кабинет и попробуйте открыть договор ещё раз.',
    );
  }, 60000);

  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(`megapolus-contract-${channelId}`);
    channel.addEventListener('message', (event) => {
      const payload = event.data;
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'open' && typeof payload.viewUrl === 'string' && CONTRACT_URL_PATTERN.test(payload.viewUrl)) {
        window.clearTimeout(timeout);
        channel?.close();
        window.location.replace(payload.viewUrl);
      } else if (payload.type === 'error') {
        window.clearTimeout(timeout);
        channel?.close();
        const message = typeof payload.message === 'string' && payload.message.trim()
          ? payload.message.trim()
          : 'Не удалось подготовить договор. Попробуйте ещё раз или обратитесь к менеджеру.';
        showError('Не удалось открыть договор', message);
      }
    });
  }

  window.addEventListener('pagehide', () => {
    window.clearTimeout(timeout);
    channel?.close();
  });
}
