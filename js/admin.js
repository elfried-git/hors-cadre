(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const loginPanel = $('#login-panel');
  const dashboard = $('#dashboard');
  const loginForm = $('#login-form');
  const loginError = $('#login-error');
  const dashboardError = $('#dashboard-error');
  const resultsStatus = $('#results-status');
  const reservationList = $('#reservation-list');
  const loadMoreButton = $('#load-more');
  const slotsView = $('#slots-view');
  const reportsView = $('#reports-view');
  const slotGrid = $('#slot-grid');
  const slotSummary = $('#slot-summary');
  const slotsError = $('#slots-error');
  const reportError = $('#report-error');
  const reportContent = $('#report-content');
  const reportStatus = $('#report-status');
  const confirmationDialog = $('#confirmation-dialog');
  const confirmationCancel = $('#confirmation-cancel');
  const confirmationAccept = $('#confirmation-accept');
  const passLookupDialog = $('#pass-lookup');
  const passLookupForm = $('#pass-lookup-form');
  const passLookupResults = $('#pass-lookup-results');
  const passLookupMore = $('#pass-lookup-more');
  const reservationDetailDialog = $('#reservation-detail-dialog');
  const reservationDetailContent = $('#reservation-detail-content');
  const limit = 100;
  let offset = 0;
  let total = 0;
  let reservationCategory = 'all';
  let reservationRequestId = 0;
  let selectedAdminView = 'reservations';
  let slotRequestId = 0;
  let slotTransitionTimeout = null;
  let lastSlotResults = null;
  let slotDataLoaded = false;
  let reportDataLoaded = false;
  let passLookupQuery = '';
  let passLookupOffset = 0;
  let passLookupTotal = 0;
  let passLookupRequestId = 0;
  const reservationPasses = new Map();

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const spaces = { box1: 'Box1', box2: 'Box2', box3: 'Box3', open: 'Open' };
  const dateLabel = (iso) => new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  }).format(new Date(`${iso}T00:00:00Z`));
  const brazzavilleDate = () => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Brazzaville', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date()).reduce((result, part) => {
      result[part.type] = part.value;
      return result;
    }, {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const shiftDate = (iso, days) => {
    const date = new Date(`${iso}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const lastBookingDate = (iso) => {
    let date = iso;
    let openDays = 0;
    while (openDays < 21) {
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (weekday >= 1 && weekday <= 6) openDays += 1;
      if (openDays < 21) date = shiftDate(date, 1);
    }
    return date;
  };
  const monthLabel = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const dateLabelShort = (iso) => new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric'
  }).format(new Date(`${iso}T00:00:00Z`));
  const brazzavilleClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Brazzaville', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const dateWidgets = new Map();
  const api = async (url, options = {}) => {
    const response = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `Erreur serveur (${response.status}).`);
      throw error;
    }
    return data;
  };
  const formatAmount = (value) => `${new Intl.NumberFormat('fr-FR').format(value)} FCFA`;
  const adminCancellationWindow = 30 * 60 * 1000;
  const cancellationDeadline = (createdAt) => Date.parse(createdAt) + adminCancellationWindow;
  const isCancellationAllowed = (deadline) => Number.isFinite(Number(deadline)) && Date.now() < Number(deadline);
  const cancellationButtonAttributes = (createdAt) => {
    const deadline = cancellationDeadline(createdAt);
    return `data-cancel-deadline="${deadline}"${isCancellationAllowed(deadline) ? '' : ' disabled title="Le délai de 30 minutes après la réservation est dépassé."'}`;
  };

  function confirmAction(message, { title = 'Confirmer l’action', confirmLabel = 'Confirmer' } = {}) {
    return new Promise((resolve) => {
      const previousFocus = document.activeElement;
      const titleElement = $('#confirmation-title');
      const messageElement = $('#confirmation-message');
      titleElement.textContent = title;
      messageElement.textContent = message;
      confirmationAccept.textContent = confirmLabel;
      confirmationDialog.hidden = false;
      confirmationAccept.focus();

      const finish = (confirmed) => {
        confirmationDialog.hidden = true;
        confirmationDialog.removeEventListener('click', onDialogClick);
        document.removeEventListener('keydown', onDialogKeydown);
        confirmationCancel.removeEventListener('click', onCancel);
        confirmationAccept.removeEventListener('click', onAccept);
        if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
        resolve(confirmed);
      };
      const onCancel = () => finish(false);
      const onAccept = () => finish(true);
      const onDialogClick = (event) => {
        if (event.target === confirmationDialog) finish(false);
      };
      const onDialogKeydown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          finish(false);
        } else if (event.key === 'Tab') {
          event.preventDefault();
          (document.activeElement === confirmationAccept ? confirmationCancel : confirmationAccept).focus();
        }
      };
      confirmationCancel.addEventListener('click', onCancel);
      confirmationAccept.addEventListener('click', onAccept);
      confirmationDialog.addEventListener('click', onDialogClick);
      document.addEventListener('keydown', onDialogKeydown);
    });
  }

  function isOpenDate(iso) {
    const weekday = new Date(`${iso}T00:00:00Z`).getUTCDay();
    return weekday >= 1 && weekday <= 6;
  }

  function monthKey(iso) {
    return iso.slice(0, 7);
  }

  function shiftMonth(month, delta) {
    const [year, value] = month.split('-').map(Number);
    const date = new Date(Date.UTC(year, value - 1 + delta, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  function updateDateLabel(widget) {
    const value = $('input[type="hidden"]', widget).value;
    $('[data-date-label]', widget).textContent = value ? dateLabelShort(value) : 'Toutes les dates';
  }

  function drawCalendar(widget) {
    const state = dateWidgets.get(widget);
    const grid = $('[data-calendar-grid]', widget);
    const [year, month] = state.month.split('-').map(Number);
    const firstDow = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const selected = $('input[type="hidden"]', widget).value;
    const today = brazzavilleDate();
    $('[data-calendar-month]', widget).textContent = monthLabel.format(new Date(`${state.month}-01T00:00:00Z`));
    const cells = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim']
      .map((day) => `<span class="admin-date-pop__dow">${day}</span>`);
    for (let i = 0; i < firstDow; i++) cells.push('<span class="admin-date-pop__blank"></span>');
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${state.month}-${String(day).padStart(2, '0')}`;
      const inRange = widget.dataset.calendarMode !== 'slots' || (iso >= today && iso <= lastBookingDate(today));
      const selectable = isOpenDate(iso) && inRange;
      const classes = ['admin-date-pop__day'];
      if (iso === selected) classes.push('is-selected');
      if (iso === today) classes.push('is-today');
      if (!selectable) classes.push('is-off');
      cells.push(`<button class="${classes.join(' ')}" type="button" data-calendar-day="${iso}"${selectable ? '' : ' disabled'}>${day}</button>`);
    }
    grid.innerHTML = cells.join('');

    const minMonth = state.minMonth || '2000-01';
    const maxMonth = state.maxMonth || shiftMonth(lastBookingDate(today), 1);
    $('[data-calendar-nav="-1"]', widget).disabled = state.month <= minMonth;
    $('[data-calendar-nav="1"]', widget).disabled = state.month >= maxMonth;
  }

  function closeCalendar(widget) {
    if (!widget) return;
    const popup = $('.admin-date-pop', widget);
    popup.hidden = true;
    popup.classList.remove('is-above');
    popup.style.maxHeight = '';
    $('.admin-date-btn', widget).setAttribute('aria-expanded', 'false');
  }

  function chooseCalendarDate(widget, value) {
    $('input[type="hidden"]', widget).value = value;
    dateWidgets.get(widget).month = monthKey(value);
    if (widget.dataset.calendarMode === 'filter') {
      $('#filter-from').value = '';
      $('#filter-to').value = '';
      $('#filter-week').value = '';
      $('#current-month-filter').classList.remove('is-active');
      $('#current-month-filter').setAttribute('aria-pressed', 'false');
    }
    updateDateLabel(widget);
    drawCalendar(widget);
    closeCalendar(widget);
    if (widget.dataset.calendarMode === 'slots') {
      loadSlots().catch((error) => {
        slotsError.textContent = error.message;
        slotsError.hidden = false;
      });
    }
  }

  function setupCalendars() {
    const today = brazzavilleDate();
    const maxDate = lastBookingDate(today);
    populateWeekFilter();
    document.querySelectorAll('[data-calendar]').forEach((widget) => {
      const input = $('input[type="hidden"]', widget);
      if (widget.dataset.calendarMode === 'slots') input.value = today;
      dateWidgets.set(widget, {
        month: monthKey(input.value || today),
        minMonth: widget.dataset.calendarMode === 'slots' ? monthKey(today) : '2000-01',
        maxMonth: monthKey(maxDate)
      });
      updateDateLabel(widget);
      const button = $('.admin-date-btn', widget);
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-calendar]').forEach((other) => {
          if (other !== widget) closeCalendar(other);
        });
        const popup = $('.admin-date-pop', widget);
        if (popup.hidden) {
          dateWidgets.get(widget).month = monthKey(input.value || today);
          drawCalendar(widget);
          popup.hidden = false;
          const fieldRect = widget.getBoundingClientRect();
          const availableBelow = window.innerHeight - fieldRect.bottom;
          const availableAbove = fieldRect.top;
          const positionAbove = availableBelow < popup.offsetHeight && availableAbove > availableBelow;
          const availableSpace = positionAbove ? availableAbove : availableBelow;
          popup.classList.toggle('is-above', positionAbove);
          popup.style.maxHeight = `${Math.max(120, Math.min(440, availableSpace - 16))}px`;
          button.setAttribute('aria-expanded', 'true');
        } else {
          closeCalendar(widget);
        }
      });
      widget.addEventListener('click', (event) => {
        const nav = event.target.closest('[data-calendar-nav]');
        if (nav && !nav.disabled) {
          dateWidgets.get(widget).month = shiftMonth(dateWidgets.get(widget).month, Number(nav.dataset.calendarNav));
          drawCalendar(widget);
          return;
        }
        const day = event.target.closest('[data-calendar-day]');
        if (day && !day.disabled) {
          chooseCalendarDate(widget, day.dataset.calendarDay);
          return;
        }
        if (event.target.closest('[data-calendar-clear]')) {
          input.value = '';
          if (widget.dataset.calendarMode === 'filter') {
            $('#filter-from').value = '';
            $('#filter-to').value = '';
            $('#filter-week').value = '';
            $('#current-month-filter').classList.remove('is-active');
            $('#current-month-filter').setAttribute('aria-pressed', 'false');
          }
          updateDateLabel(widget);
          closeCalendar(widget);
          return;
        }
        if (event.target.closest('[data-calendar-today]')) chooseCalendarDate(widget, today);
      });
      widget.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          closeCalendar(widget);
          button.focus();
        }
      });
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('[data-calendar]')) {
        document.querySelectorAll('[data-calendar]').forEach(closeCalendar);
      }
    });
  }

  function showDashboard() {
    loginPanel.hidden = true;
    dashboard.hidden = false;
    $('#logout').hidden = false;
    $('#open-pass-lookup').hidden = false;
    selectedAdminView = 'reservations';
    document.querySelectorAll('[data-admin-view]').forEach((button) => {
      const active = button.dataset.adminView === selectedAdminView;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    $('#reservations-view').hidden = false;
    slotsView.hidden = true;
    reportsView.hidden = true;
    offset = 0;
    window.clearTimeout(slotTransitionTimeout);
    slotTransitionTimeout = null;
    lastSlotResults = null;
    slotDataLoaded = false;
    reportDataLoaded = false;
    loadReservations(true).catch(showDashboardError);
    const today = brazzavilleDate();
    $('#report-month').value = monthKey(today);
    $('#slot-date').min = today;
    $('#slot-date').max = lastBookingDate(today);
    $('#slot-date').value = today;
    setupCalendars();
    resetAdminIdleTimer();
  }

  function showLogin() {
    dashboard.hidden = true;
    loginPanel.hidden = false;
    $('#logout').hidden = true;
    $('#open-pass-lookup').hidden = true;
    window.clearTimeout(adminIdleTimeout);
    if (passLookupDialog.open) passLookupDialog.close();
    if (reservationDetailDialog.open) reservationDetailDialog.close();
  }

  let adminIdleTimeout = null;
  function resetAdminIdleTimer() {
    window.clearTimeout(adminIdleTimeout);
    adminIdleTimeout = window.setTimeout(async () => {
      try {
        await api('/api/admin/logout', { method: 'POST', body: '{}' });
      } catch {
        // The session is already local or expired.
      }
      showLogin();
      loginError.textContent = 'Session expirée après 15 minutes d’inactivité.';
      loginError.hidden = false;
    }, 15 * 60 * 1000);
  }

  ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'].forEach((eventName) => {
    document.addEventListener(eventName, () => {
      if (!dashboard.hidden) resetAdminIdleTimer();
    }, { passive: true });
  });

  function showDashboardError(error) {
    dashboardError.textContent = error.message;
    dashboardError.hidden = false;
  }

  function passLookupReservationHtml(reservation) {
    const category = categorizeReservation(reservation, currentBrazzavilleTime());
    const stateLabels = { active: 'Active', upcoming: 'À venir', past: 'Passée', cancelled: 'Annulée' };
    const passAvailable = (category === 'active' || category === 'upcoming') && reservation.status !== 'cancelled';
    const action = passAvailable
      ? `<button class="button button--lime" type="button" data-lookup-pass-download="${esc(reservation.id)}">Télécharger le pass</button>`
      : `<span class="pass-lookup__unavailable muted">Pass indisponible</span>`;
    return `
      <article class="pass-lookup__item">
        <div>
          <strong>${esc(reservation.id)} · ${esc(spaces[reservation.space] || reservation.space)}</strong>
          <span>${esc(reservation.name)} · ${esc(reservation.email)} · ${esc(reservation.phone)}</span>
          <span>${esc(dateLabel(reservation.date))} · ${esc(reservation.slot.replace('-', ' – '))} · <span class="pass-lookup__state pass-lookup__state--${category}">${stateLabels[category]}</span></span>
        </div>
        ${action}
      </article>`;
  }

  async function loadPassLookupPage(reset) {
    const requestId = ++passLookupRequestId;
    const requestedOffset = reset ? 0 : passLookupOffset;
    const params = new URLSearchParams({
      q: passLookupQuery,
      category: 'all',
      limit: String(limit),
      offset: String(requestedOffset)
    });
    const data = await api(`/api/admin/reservations?${params}`);
    if (requestId !== passLookupRequestId) return;
    data.reservations.forEach((reservation) => reservationPasses.set(reservation.id, reservation));
    const html = data.reservations.map(passLookupReservationHtml).join('');
    if (reset) passLookupResults.innerHTML = html ||
      '<p class="pass-lookup__empty">Aucun pass trouvé pour cette recherche.</p>';
    else if (html) passLookupResults.insertAdjacentHTML('beforeend', html);
    passLookupTotal = data.total;
    passLookupOffset = requestedOffset + data.reservations.length;
    $('#pass-lookup-status').textContent =
      `${passLookupTotal} résultat(s) · ${passLookupOffset} affiché(s).`;
    passLookupMore.hidden = passLookupOffset >= passLookupTotal;
  }

  async function downloadAdminPass(id, button, errorElement, statusElement) {
    const reservation = reservationPasses.get(id);
    if (!reservation) {
      errorElement.textContent = 'Les données du pass ne sont plus disponibles. Relancez la recherche ou rechargez les réservations.';
      errorElement.hidden = false;
      return;
    }
    const current = currentBrazzavilleTime();
    const category = categorizeReservation(reservation, current);
    if (category === 'past' || category === 'cancelled' || reservation.status === 'cancelled') {
      errorElement.textContent = 'Le pass n’est plus disponible pour les réservations passées ou annulées.';
      errorElement.hidden = false;
      return;
    }
    button.disabled = true;
    errorElement.hidden = true;
    try {
      await window.HorsCadrePass.download(reservation);
      statusElement.textContent = `Téléchargement du pass ${reservation.id} lancé.`;
    } catch (error) {
      errorElement.textContent = error.message || 'Le téléchargement du pass a échoué.';
      errorElement.hidden = false;
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  function renderReservation(reservation, current) {
    const category = categorizeReservation(reservation, current);
    const active = reservation.status === 'active';
    const passAvailable = category === 'active' || category === 'upcoming';
    const stateLabels = { active: 'Active', upcoming: 'À venir', past: 'Passée', cancelled: 'Annulée' };
    const countdown = active && category !== 'past'
      ? `<p class="reservation-countdown" data-countdown-start="${brazzavilleTimestamp(reservation.date, reservation.slot.split('-')[0])}" data-countdown-end="${brazzavilleTimestamp(reservation.date, reservation.slot.split('-')[1])}" aria-live="off"></p>`
      : '';
    return `
      <article class="reservation-card reservation-card--${category}" data-card-category="${category}" data-reservation-status="${esc(reservation.status)}" data-reservation-date="${esc(reservation.date)}" data-reservation-slot="${esc(reservation.slot)}">
        <div class="reservation-card__row">
          <div class="reservation-card__reference">
            <h2 class="reservation-card__title">${esc(reservation.id)}</h2>
            <span>${esc(spaces[reservation.space] || reservation.space)}</span>
          </div>
          <div class="reservation-card__when">
            <strong>${esc(dateLabel(reservation.date))}</strong>
            <span>${esc(reservation.slot.replace('-', ' – '))} · ${reservation.persons} pers.</span>
            <small>${reservation.price} FCFA · 2 h</small>
            ${countdown}
          </div>
          <div class="reservation-card__holder">
            <strong>${esc(reservation.name)}</strong>
            <span>${esc(reservation.email)}</span>
          </div>
          <span class="reservation-card__state">${stateLabels[category]}</span>
          <div class="reservation-card__actions">
            <button class="button button--action-details" type="button" aria-haspopup="dialog" aria-label="Voir les détails de la réservation ${esc(reservation.id)}" data-reservation-details="${esc(reservation.id)}">Détails</button>
            ${passAvailable ? `<button class="button button--action-pass" type="button" data-pass-download="${esc(reservation.id)}">Télécharger le pass</button>` : ''}
            ${active ? `<button class="button button--action-cancel" type="button" data-release="${esc(reservation.id)}" ${cancellationButtonAttributes(reservation.createdAt)}>Annuler</button>` : ''}
          </div>
        </div>
      </article>`;
  }

  function renderReservationDetails(reservation) {
    const participants = reservation.participants.map((participant) =>
      `<li>${esc(participant)} <span class="participant-time">${esc(reservation.slot.replace('-', ' – '))} · 2 h</span></li>`
    ).join('');
    return `
      <p class="reservation-detail-dialog__summary">${esc(dateLabel(reservation.date))} · ${esc(reservation.slot.replace('-', ' – '))}</p>
      <div class="reservation-detail-dialog__grid">
        <section><h3>Coordonnées</h3><p>${esc(reservation.name)}</p><p>${esc(reservation.email)}</p><p>${esc(reservation.phone)}</p></section>
        <section><h3>Pièce d’identité</h3><p>${esc(reservation.idType)}</p><p>${esc(reservation.idNumber)}</p></section>
        <section><h3>Participants</h3><ol class="participants">${participants}</ol></section>
        <section><h3>Réservation</h3><p>${esc(spaces[reservation.space] || reservation.space)} · ${reservation.persons} personne(s)</p><p>${reservation.price} FCFA · 2 h</p></section>
      </div>`;
  }

  function categorizeReservation(reservation, current) {
    if (reservation.status === 'cancelled') return 'cancelled';
    const { today, now } = current;
    const [start, end] = reservation.slot.split('-').map((time) => {
      const [hour, minute] = time.split(':').map(Number);
      return hour * 60 + minute;
    });
    if (reservation.date < today || (reservation.date === today && end <= now)) return 'past';
    if (reservation.date > today || start > now) return 'upcoming';
    return 'active';
  }

  function currentBrazzavilleTime() {
    const parts = brazzavilleClock.formatToParts(new Date()).reduce((result, part) => {
      result[part.type] = part.value;
      return result;
    }, {});
    return {
      today: `${parts.year}-${parts.month}-${parts.day}`,
      now: Number(parts.hour) * 60 + Number(parts.minute)
    };
  }

  function brazzavilleTimestamp(date, time) {
    const [year, month, day] = date.split('-').map(Number);
    const [hour, minute] = time.split(':').map(Number);
    const targetWallTime = Date.UTC(year, month - 1, day, hour, minute);
    let timestamp = targetWallTime;
    for (let attempt = 0; attempt < 2; attempt++) {
      const parts = brazzavilleClock.formatToParts(new Date(timestamp)).reduce((result, part) => {
        result[part.type] = part.value;
        return result;
      }, {});
      const displayedWallTime = Date.UTC(
        Number(parts.year), Number(parts.month) - 1, Number(parts.day),
        Number(parts.hour), Number(parts.minute), Number(parts.second)
      );
      timestamp += targetWallTime - displayedWallTime;
    }
    return timestamp;
  }

  function updateReservationCountdowns() {
    const now = Date.now();
    document.querySelectorAll('[data-countdown-start]').forEach((countdown) => {
      const start = Number(countdown.dataset.countdownStart);
      const end = Number(countdown.dataset.countdownEnd);
      if (now < start) {
        const startLabel = new Intl.DateTimeFormat('fr-FR', {
          timeZone: 'Africa/Brazzaville', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }).format(new Date(start));
        countdown.textContent = `Débute à ${startLabel}`;
        countdown.classList.remove('is-counting', 'is-finished');
      } else if (now < end) {
        const remaining = Math.ceil((end - now) / 1000);
        const hours = Math.floor(remaining / 3600);
        const minutes = Math.floor((remaining % 3600) / 60);
        const seconds = remaining % 60;
        const formatted = [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':');
        countdown.textContent = `Temps restant : ${formatted}`;
        countdown.classList.add('is-counting');
        countdown.classList.remove('is-finished');
      } else {
        countdown.textContent = 'Créneau terminé';
        countdown.classList.remove('is-counting');
        countdown.classList.add('is-finished');
      }
    });
  }

  function refreshReservationCategories() {
    if (dashboard.hidden || selectedAdminView !== 'reservations' || document.hidden) return;
    const current = currentBrazzavilleTime();
    reservationList.querySelectorAll('.reservation-card').forEach((card) => {
      const reservation = {
        status: card.dataset.reservationStatus,
        date: card.dataset.reservationDate,
        slot: card.dataset.reservationSlot
      };
      const category = categorizeReservation(reservation, current);
      if (category === card.dataset.cardCategory) return;
      const previous = card.dataset.cardCategory;
      card.classList.remove(`reservation-card--${previous}`);
      card.classList.add(`reservation-card--${category}`);
      card.dataset.cardCategory = category;
      const label = card.querySelector('.reservation-card__state');
      if (label) label.textContent = { active: 'Active', upcoming: 'À venir', past: 'Passée', cancelled: 'Annulée' }[category];
      const passButton = card.querySelector('[data-pass-download]');
      if (passButton) passButton.hidden = category !== 'active' && category !== 'upcoming';
    });
  }

  function updateAdminCancellationButtons() {
    document.querySelectorAll('[data-cancel-deadline]').forEach((button) => {
      const expired = !isCancellationAllowed(button.dataset.cancelDeadline);
      button.disabled = expired || button.dataset.requestPending === 'true';
      button.title = expired
        ? 'Le délai de 30 minutes après la réservation est dépassé.'
        : 'Annulation possible pendant les 30 premières minutes après la réservation.';
    });
  }

  function filterQuery(requestedOffset) {
    const params = new URLSearchParams(new FormData($('#filters')));
    params.set('category', reservationCategory);
    params.set('offset', String(requestedOffset));
    params.set('limit', String(limit));
    return params;
  }

  function populateWeekFilter() {
    const select = $('#filter-week');
    const today = brazzavilleDate();
    const first = new Date(`${monthKey(today)}-01T00:00:00Z`);
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    first.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7));
    const shortDate = new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'UTC', day: 'numeric', month: 'short'
    });
    const options = ['<option value="">Toutes les semaines</option>'];
    for (const start = new Date(first); start <= last; start.setUTCDate(start.getUTCDate() + 7)) {
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 5);
      const from = start.toISOString().slice(0, 10);
      const to = end.toISOString().slice(0, 10);
      options.push(`<option value="${from}|${to}">Du ${shortDate.format(start)} au ${shortDate.format(end)}</option>`);
    }
    select.innerHTML = options.join('');
  }

  function setReservationCategory(category) {
    reservationCategory = category;
    document.querySelectorAll('[data-reservation-category]').forEach((tab) => {
      const selected = tab.dataset.reservationCategory === category;
      tab.classList.toggle('is-active', selected);
      tab.setAttribute('aria-pressed', String(selected));
    });
  }

  async function loadReservations(reset) {
    const requestId = ++reservationRequestId;
    dashboardError.hidden = true;
    const requestedOffset = reset ? 0 : offset;
    resultsStatus.textContent = 'Chargement des réservations… Les cartes actuelles restent visibles.';
    const data = await api(`/api/admin/reservations?${filterQuery(requestedOffset)}`);
    if (requestId !== reservationRequestId) return;
    total = data.total;
    data.reservations.forEach((reservation) => reservationPasses.set(reservation.id, reservation));
    const current = currentBrazzavilleTime();
    const html = data.reservations.map((reservation) => renderReservation(reservation, current)).join('') ||
      `<div class="reservation-empty"><strong>Aucune réservation dans cette catégorie.</strong><span>Choisissez « Toutes » ou modifiez vos filtres.</span></div>`;
    if (reset) reservationList.innerHTML = html;
    else reservationList.insertAdjacentHTML('beforeend', html);
    offset = requestedOffset + data.reservations.length;
    updateReservationCountdowns();
    const selectedTab = document.querySelector(`[data-reservation-category="${reservationCategory}"]`);
    const categoryName = selectedTab ? selectedTab.textContent.trim() : 'Toutes';
    resultsStatus.textContent = `${total} réservation(s) · ${categoryName} · ${offset} affichée(s).`;
    loadMoreButton.hidden = offset >= total;
  }

  function getCurrentSlotState(item, date) {
    const current = currentBrazzavilleTime();
    const [startTime, endTime] = item.slot.split('-');
    const toMinutes = (time) => {
      const [hour, minute] = time.split(':').map(Number);
      return hour * 60 + minute;
    };
    if (date < current.today || (date === current.today && toMinutes(endTime) <= current.now)) return 'past';
    if (item.blocked) return 'blocked';
    if (date === current.today && toMinutes(startTime) <= current.now) return 'ongoing';
    return item.state;
  }

  function updateSlotDateNavState() {
    const today = brazzavilleDate();
    const maxDate = lastBookingDate(today);
    const currentDate = $('#slot-date')?.value || today;
    const prevBtn = $('#slot-prev-day');
    const nextBtn = $('#slot-next-day');
    const todayBtn = $('#slot-jump-today');

    if (prevBtn) prevBtn.disabled = currentDate <= today;
    if (nextBtn) nextBtn.disabled = currentDate >= maxDate;
    if (todayBtn) {
      todayBtn.classList.toggle('is-today', currentDate === today);
      todayBtn.disabled = currentDate === today;
    }
  }

  function shiftSlotDate(direction) {
    const today = brazzavilleDate();
    const maxDate = lastBookingDate(today);
    const currentDate = $('#slot-date')?.value || today;
    let target = new Date(`${currentDate}T00:00:00Z`);

    while (true) {
      target.setUTCDate(target.getUTCDate() + direction);
      const iso = target.toISOString().slice(0, 10);
      if (iso < today || iso > maxDate) return;
      if (isOpenDate(iso)) {
        const widget = $('#slot-date')?.closest('[data-calendar]');
        if (widget) {
          chooseCalendarDate(widget, iso);
          updateSlotDateNavState();
        }
        break;
      }
    }
  }

  function syncSpaceSegments(spaceKey) {
    document.querySelectorAll('[data-space-segment]').forEach((segment) => {
      segment.classList.toggle('is-active', segment.dataset.spaceSegment === spaceKey);
    });
  }

  function renderSlots() {
    if (!lastSlotResults) return;
    const { date, space, results } = lastSlotResults;
    const items = results.flatMap(({ slots }) => slots);
    const liveItems = items.map((item) => ({ ...item, liveState: getCurrentSlotState(item, date) }));
    const counts = liveItems.reduce((result, item) => {
      result[item.liveState] = (result[item.liveState] || 0) + 1;
      return result;
    }, {});
    const availableCount = liveItems.filter((item) =>
      (item.liveState === 'free' && item.available) ||
      (item.liveState === 'ongoing' && space === 'open' && item.reopened && item.reservationCount < item.capacity)
    ).length;
    const reservationCount = liveItems.reduce((sum, item) => sum + item.reservationCount, 0);
    const totalSlots = liveItems.length;
    const availabilityPercent = totalSlots > 0 ? Math.round((availableCount / totalSlots) * 100) : 0;
    const ongoingSlot = liveItems.find((item) => item.liveState === 'ongoing');

    slotSummary.innerHTML = `
      <div class="slot-summary-card">
        <div class="slot-summary-main">
          <div class="slot-summary-gauge">
            <div class="slot-gauge-bar">
              <div class="slot-gauge-fill" style="width: ${availabilityPercent}%"></div>
            </div>
            <div class="slot-gauge-label">
              <strong>${availabilityPercent}% disponible</strong>
              <span>${availableCount} créneau(x) ouvert(s) à la réservation</span>
            </div>
          </div>
          <div class="slot-summary-metrics">
            <div class="slot-metric-item slot-metric-item--free">
              <span class="slot-metric-dot"></span>
              <span class="slot-metric-val">${availableCount}</span>
              <span class="slot-metric-lbl">Libre${availableCount > 1 ? 's' : ''}</span>
            </div>
            <div class="slot-metric-item slot-metric-item--booked">
              <span class="slot-metric-dot"></span>
              <span class="slot-metric-val">${reservationCount}</span>
              <span class="slot-metric-lbl">${space === 'open' ? 'Place(s) occupée(s)' : `Réservation${reservationCount > 1 ? 's' : ''}`}</span>
            </div>
            ${counts.blocked ? `
            <div class="slot-metric-item slot-metric-item--blocked">
              <span class="slot-metric-dot"></span>
              <span class="slot-metric-val">${counts.blocked}</span>
              <span class="slot-metric-lbl">Bloqué${counts.blocked > 1 ? 's' : ''}</span>
            </div>` : ''}
          </div>
        </div>
        ${ongoingSlot ? `
        <div class="slot-summary-live">
          <span class="slot-live-badge"><span class="slot-live-pulse"></span>EN DIRECT</span>
          <span class="slot-live-time">${esc(ongoingSlot.slot.replace('-', ' – '))}</span>
        </div>` : ''}
      </div>`;

    const renderSlot = (item, spaceKey) => {
      const time = item.slot.replace('-', ' – ');
      const state = getCurrentSlotState(item, date);
      const isLive = state === 'ongoing';
      const isPast = state === 'past';
      const isBlocked = state === 'blocked';
      const isFree = state === 'free';
      const isBooked = state === 'reservation';

      let action = '';
      if (isFree) {
        action = `<button class="slot-action-btn slot-action-btn--block" type="button" data-slot-action="block" data-date="${esc(date)}" data-space="${esc(spaceKey)}" data-slot="${esc(item.slot)}">Bloquer</button>`;
      } else if (isBlocked) {
        action = `<button class="slot-action-btn slot-action-btn--release" type="button" data-slot-action="release" data-state="blocked" data-date="${esc(date)}" data-space="${esc(spaceKey)}" data-slot="${esc(item.slot)}">Libérer</button>`;
      } else if (isLive && spaceKey === 'open' && item.reservationCount < item.capacity && !item.reopened) {
        action = `<button class="slot-action-btn slot-action-btn--reopen" type="button" data-slot-action="reopen" data-date="${esc(date)}" data-space="${esc(spaceKey)}" data-slot="${esc(item.slot)}">Rouvrir</button>`;
      }

      let stateText = '';
      if (isLive) {
        stateText = spaceKey === 'open' ? `En cours · ${item.reservationCount}/${item.capacity}` : 'En cours';
      } else if (isBooked) {
        stateText = spaceKey === 'open'
          ? (item.reservationCount >= item.capacity ? `Complet · ${item.reservationCount}/${item.capacity}` : `${item.reservationCount}/${item.capacity} places`)
          : 'Réservé';
      } else if (isFree) {
        stateText = 'Libre';
      } else if (isBlocked) {
        stateText = 'Bloqué';
      } else if (isPast) {
        stateText = 'Passé';
      }

      let bodyContent = '';
      if (item.reservations.length) {
        bodyContent = `<div class="slot-card__reservations">${item.reservations.map((reservation) => `
          <div class="slot-reservation-item">
            <div class="slot-reservation-info">
              <span class="slot-reservation-ref">${esc(reservation.id)}</span>
              <strong class="slot-reservation-name">${esc(reservation.name)}</strong>
              <span class="slot-reservation-meta">${reservation.persons} pers.</span>
            </div>
            <button class="slot-card__cancel-btn" type="button" data-slot-reservation-cancel="${esc(reservation.id)}" ${cancellationButtonAttributes(reservation.createdAt)} title="Annuler cette réservation" aria-label="Annuler la réservation ${esc(reservation.id)}">Annuler</button>
          </div>`).join('')}</div>`;
      } else if (isBlocked) {
        bodyContent = '<p class="slot-card__hint slot-card__hint--blocked">Indisponible à la réservation</p>';
      } else if (spaceKey === 'open') {
        const cap = item.capacity || 6;
        const filled = item.reservationCount || 0;
        const dots = Array.from({ length: cap }, (_, i) => `<span class="slot-cap-dot ${i < filled ? 'is-filled' : ''}"></span>`).join('');
        bodyContent = `
          <div class="slot-capacity-gauge">
            <div class="slot-capacity-dots">${dots}</div>
            <span class="slot-capacity-text">${filled === 0 ? '6 places disponibles' : `${filled} sur ${cap} places occupées`}</span>
          </div>`;
      } else if (isFree) {
        bodyContent = '<p class="slot-card__hint">Créneau disponible à la réservation</p>';
      } else if (isPast) {
        bodyContent = '<p class="slot-card__hint">Créneau passé sans réservation</p>';
      }

      return `
        <article class="slot-card slot-card--${esc(state)}">
          <div class="slot-card__head">
            <div class="slot-card__time">
              <span>${esc(time)}</span>
              <span class="slot-card__duration">2 h</span>
            </div>
            <span class="slot-card__state slot-card__state--${esc(state)}">
              <span class="slot-state-dot ${isLive ? 'slot-state-dot--live' : ''}"></span>
              ${esc(stateText)}
            </span>
          </div>
          <div class="slot-card__body">${bodyContent}</div>
          ${action ? `<div class="slot-card__footer">${action}</div>` : ''}
        </article>`;
    };

    const spaceMeta = {
      box1: { label: 'Box 1', desc: 'Espace privatif', cap: '1 – 2 pers.', price: '5 000 FCFA' },
      box2: { label: 'Box 2', desc: 'Espace privatif', cap: '1 – 4 pers.', price: '5 000 FCFA' },
      box3: { label: 'Box 3', desc: 'Espace privatif', cap: '1 – 4 pers.', price: '5 000 FCFA' },
      open: { label: 'Open Space', desc: 'Espace collaboratif', cap: 'Jusqu’à 6 postes', price: '2 000 FCFA / pers.' }
    };

    slotGrid.innerHTML = results.map(({ space: spaceKey, slots }) => {
      const meta = spaceMeta[spaceKey] || { label: spaces[spaceKey], desc: 'Espace', cap: '', price: '' };
      const freeInBox = slots.filter((s) => getCurrentSlotState(s, date) === 'free').length;
      return `
        <section class="slot-box-group" aria-labelledby="slot-group-${esc(spaceKey)}">
          <div class="slot-box-header">
            <div class="slot-box-header__title">
              <span class="slot-box-header__tag">${esc(meta.desc)}</span>
              <h3 id="slot-group-${esc(spaceKey)}">${esc(meta.label)}</h3>
            </div>
            <div class="slot-box-header__meta">
              <span>${esc(meta.cap)}</span>
              <span class="slot-box-header__dot">·</span>
              <span>${esc(meta.price)}</span>
              <span class="slot-box-header__dot">·</span>
              <span class="slot-box-header__badge">${freeInBox} libre${freeInBox > 1 ? 's' : ''}</span>
            </div>
          </div>
          <div class="slot-grid">${slots.map((item) => renderSlot(item, spaceKey)).join('')}</div>
        </section>`;
    }).join('');

    updateSlotDateNavState();
    syncSpaceSegments(space);
    scheduleSlotTransition();
  }

  function scheduleSlotTransition() {
    window.clearTimeout(slotTransitionTimeout);
    if (!lastSlotResults || selectedAdminView !== 'slots') return;
    const now = Date.now();
    const transitions = lastSlotResults.results.flatMap(({ slots }) => slots.flatMap((item) => {
      const [start, end] = item.slot.split('-');
      return [brazzavilleTimestamp(lastSlotResults.date, start), brazzavilleTimestamp(lastSlotResults.date, end)];
    })).filter((timestamp) => timestamp > now);
    if (!transitions.length) return;
    const nextTransition = Math.min(...transitions);
    slotTransitionTimeout = window.setTimeout(() => {
      renderSlots();
    }, Math.max(50, nextTransition - now + 50));
  }

  async function loadSlots() {
    const requestId = ++slotRequestId;
    slotsError.hidden = true;
    const date = $('#slot-date').value;
    const space = $('#slot-space').value;
    if (!date) {
      slotsError.textContent = 'Sélectionnez une date.';
      slotsError.hidden = false;
      return;
    }
    slotSummary.textContent = 'Chargement des créneaux…';
    slotGrid.innerHTML = '';
    const spacesToLoad = space === 'boxes' ? ['box1', 'box2', 'box3'] : [space];
    const results = await Promise.all(spacesToLoad.map(async (spaceKey) => {
      const params = new URLSearchParams({ date, space: spaceKey });
      const { slots } = await api(`/api/admin/slots?${params}`);
      return { space: spaceKey, slots };
    }));
    if (requestId !== slotRequestId) return;
    lastSlotResults = { date, space, results };
    slotDataLoaded = true;
    renderSlots();
  }

  let currentMonthlyReport = null;
  const reportFilterState = {
    status: 'all',
    space: '',
    search: '',
    sortKey: 'date',
    sortAsc: true
  };

  function updateReportTable() {
    if (!currentMonthlyReport) return;
    const formatDay = (iso) => new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'UTC', day: 'numeric', month: 'short'
    }).format(new Date(`${iso}T00:00:00Z`));

    const query = reportFilterState.search.trim().toLowerCase();
    let items = currentMonthlyReport.reservations.slice();

    if (reportFilterState.status === 'active') {
      items = items.filter((r) => r.status === 'active');
    } else if (reportFilterState.status === 'cancelled') {
      items = items.filter((r) => r.status === 'cancelled');
    }

    if (reportFilterState.space) {
      items = items.filter((r) => r.space === reportFilterState.space);
    }

    if (query) {
      items = items.filter((r) => {
        const idMatch = (r.id || '').toLowerCase().includes(query);
        const spaceName = (spaces[r.space] || r.space || '').toLowerCase();
        const spaceMatch = spaceName.includes(query);
        const slotMatch = (r.slot || '').includes(query);
        const dateMatch = formatDay(r.date).toLowerCase().includes(query) || (r.date || '').includes(query);
        return idMatch || spaceMatch || slotMatch || dateMatch;
      });
    }

    const { sortKey, sortAsc } = reportFilterState;
    items.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'id') {
        cmp = a.id.localeCompare(b.id);
      } else if (sortKey === 'date') {
        const keyA = `${a.date} ${a.slot}`;
        const keyB = `${b.date} ${b.slot}`;
        cmp = keyA.localeCompare(keyB);
      } else if (sortKey === 'slot') {
        cmp = a.slot.localeCompare(b.slot);
      } else if (sortKey === 'space') {
        cmp = (spaces[a.space] || a.space).localeCompare(spaces[b.space] || b.space);
      } else if (sortKey === 'persons') {
        cmp = a.persons - b.persons;
      } else if (sortKey === 'price') {
        cmp = a.price - b.price;
      } else if (sortKey === 'status') {
        cmp = a.status.localeCompare(b.status);
      }
      return sortAsc ? cmp : -cmp;
    });

    document.querySelectorAll('.report-table thead th[data-sort]').forEach((th) => {
      const isSorted = th.dataset.sort === sortKey;
      const icon = th.querySelector('.sort-icon');
      if (icon) {
        icon.textContent = isSorted ? (sortAsc ? '↑' : '↓') : '';
      }
      th.setAttribute('aria-sort', isSorted ? (sortAsc ? 'ascending' : 'descending') : 'none');
    });

    const tbody = $('#report-reservations');
    if (!items.length) {
      tbody.innerHTML = '<tr><td class="report-empty" colspan="7">Aucune réservation ne correspond aux critères sélectionnés.</td></tr>';
    } else {
      tbody.innerHTML = items.map((item) => {
        const isCancelled = item.status === 'cancelled';
        const isBox = item.space.startsWith('box');
        return `
          <tr class="report-row report-row--${isCancelled ? 'cancelled' : 'active'}">
            <td><span class="report-cell-id">${esc(item.id)}</span></td>
            <td>${esc(formatDay(item.date))}</td>
            <td><span class="report-cell-slot">${esc(item.slot.replace('-', ' – '))}</span></td>
            <td><span class="report-space-badge ${isBox ? 'report-space-badge--box' : 'report-space-badge--open'}">${esc(spaces[item.space] || item.space)}</span></td>
            <td class="is-num">${item.persons}</td>
            <td class="is-num"><span class="report-amount">${esc(formatAmount(item.price))}</span></td>
            <td><span class="report-state report-state--${isCancelled ? 'cancelled' : 'active'}">${isCancelled ? 'Annulée' : 'Confirmée'}</span></td>
          </tr>`;
      }).join('');
    }

    const confirmedInView = items.filter((r) => r.status === 'active');
    const totalPersons = confirmedInView.reduce((sum, r) => sum + r.persons, 0);
    const totalAmount = confirmedInView.reduce((sum, r) => sum + r.price, 0);
    const tfoot = $('#report-reservations-foot');
    if (tfoot) {
      tfoot.innerHTML = items.length ? `
        <tr>
          <td colspan="4">Total confirmé (${confirmedInView.length} sur ${items.length} affichée${items.length > 1 ? 's' : ''})</td>
          <td class="is-num">${totalPersons}</td>
          <td class="is-num report-total-amount">${esc(formatAmount(totalAmount))}</td>
          <td></td>
        </tr>` : '';
    }

    const countEl = $('#report-table-count');
    if (countEl) {
      const totalAll = currentMonthlyReport.reservations.length;
      if (items.length === totalAll) {
        countEl.textContent = `${totalAll} réservation(s) au total pour ce mois.`;
      } else {
        countEl.textContent = `${items.length} réservation(s) affichée(s) sur ${totalAll}.`;
      }
    }
  }

  function renderMonthlyReport(report) {
    currentMonthlyReport = report;
    const formatDay = (iso) => new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'UTC', day: 'numeric', month: 'short'
    }).format(new Date(`${iso}T00:00:00Z`));
    $('#report-period').textContent = `Rapport global · ${report.label} · selon la date du créneau`;
    $('#report-total').textContent = report.summary.total;
    $('#report-confirmed').textContent = report.summary.confirmed;
    $('#report-persons').textContent = report.summary.persons;
    $('#report-amount').textContent = formatAmount(report.summary.amount);
    $('#report-cancellations').textContent =
      `${report.summary.cancelled} réservation(s) annulée(s) · ${formatAmount(report.summary.cancelledAmount)} de montant annulé.`;
    $('#report-spaces').innerHTML = report.bySpace.map((item) => `
      <tr>
        <th scope="row">${esc(spaces[item.space])}</th>
        <td class="is-num">${item.reservations}</td>
        <td class="is-num">${item.persons}</td>
        <td class="is-num">${esc(formatAmount(item.amount))}</td>
      </tr>`).join('');
    const maxDaily = Math.max(1, ...report.dailyCounts.map((item) => item.count));
    $('#report-days').innerHTML = report.dailyCounts.length
      ? report.dailyCounts.map((item) => `
        <div class="report-day">
          <span>${esc(formatDay(item.date))}</span>
          <div class="report-day__track" aria-label="${item.count} réservation(s)">
            <i style="width:${Math.round(item.count / maxDaily * 100)}%"></i>
          </div>
          <strong>${item.count}</strong>
        </div>`).join('')
      : '<p class="report-empty">Aucune réservation confirmée pour ce mois.</p>';

    const pillAll = $('#pill-count-all');
    if (pillAll) pillAll.textContent = `(${report.reservations.length})`;
    const pillActive = $('#pill-count-active');
    if (pillActive) pillActive.textContent = `(${report.summary.confirmed})`;
    const pillCancelled = $('#pill-count-cancelled');
    if (pillCancelled) pillCancelled.textContent = `(${report.summary.cancelled})`;

    updateReportTable();
    reportContent.hidden = false;
  }

  async function loadReport() {
    const month = $('#report-month').value;
    reportError.hidden = true;
    if (!month) {
      reportError.textContent = 'Sélectionnez un mois pour afficher son rapport.';
      reportError.hidden = false;
      return;
    }
    reportStatus.textContent = 'Chargement du rapport…';
    reportContent.hidden = true;
    const report = await api(`/api/admin/reports/monthly?month=${encodeURIComponent(month)}`);
    renderMonthlyReport(report);
    reportDataLoaded = true;
    reportStatus.textContent = `Rapport chargé · ${report.reservations.length} réservation(s) · Généré le ${new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Africa/Brazzaville', dateStyle: 'short', timeStyle: 'short'
    }).format(new Date(report.generatedAt))}.`;
  }

  async function downloadMonthlyReport() {
    const month = $('#report-month').value;
    if (!month) {
      reportError.textContent = 'Sélectionnez un mois avant de télécharger le rapport.';
      reportError.hidden = false;
      return;
    }
    const button = $('#report-download');
    button.disabled = true;
    reportError.hidden = true;
    try {
      const response = await fetch(`/api/admin/reports/monthly.pdf?month=${encodeURIComponent(month)}`, {
        credentials: 'same-origin'
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `Erreur serveur (${response.status}).`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `rapport-hors-cadre-${month}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      reportError.textContent = error.message;
      reportError.hidden = false;
    } finally {
      button.disabled = false;
    }
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    loginError.hidden = true;
    const button = loginForm.querySelector('button');
    button.disabled = true;
    try {
      await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          password: new FormData(loginForm).get('password')
        })
      });
      loginForm.reset();
      showDashboard();
    } catch (error) {
      loginError.textContent = error.message;
      loginError.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  $('#open-pass-lookup').addEventListener('click', () => {
    passLookupForm.reset();
    passLookupQuery = '';
    passLookupOffset = 0;
    passLookupTotal = 0;
    passLookupResults.replaceChildren();
    $('#pass-lookup-status').textContent = '';
    $('#pass-lookup-error').hidden = true;
    passLookupMore.hidden = true;
    passLookupDialog.showModal();
    $('#pass-lookup-query').focus();
  });

  $('#close-pass-lookup').addEventListener('click', () => passLookupDialog.close());
  $('#close-reservation-details').addEventListener('click', () => reservationDetailDialog.close());
  reservationDetailDialog.addEventListener('click', (event) => {
    if (event.target === reservationDetailDialog) reservationDetailDialog.close();
  });

  passLookupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = new FormData(passLookupForm).get('q');
    passLookupQuery = typeof query === 'string' ? query.trim() : '';
    if (!passLookupQuery) return;
    const submit = passLookupForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    $('#pass-lookup-error').hidden = true;
    passLookupResults.replaceChildren();
    $('#pass-lookup-status').textContent = 'Recherche des pass…';
    passLookupMore.hidden = true;
    try {
      await loadPassLookupPage(true);
    } catch (error) {
      $('#pass-lookup-error').textContent = error.message;
      $('#pass-lookup-error').hidden = false;
      $('#pass-lookup-status').textContent = '';
    } finally {
      submit.disabled = false;
    }
  });

  passLookupMore.addEventListener('click', async () => {
    passLookupMore.disabled = true;
    $('#pass-lookup-error').hidden = true;
    try {
      await loadPassLookupPage(false);
    } catch (error) {
      $('#pass-lookup-error').textContent = error.message;
      $('#pass-lookup-error').hidden = false;
    } finally {
      passLookupMore.disabled = false;
    }
  });

  passLookupResults.addEventListener('click', (event) => {
    const button = event.target.closest('[data-lookup-pass-download]');
    if (!button) return;
    downloadAdminPass(
      button.dataset.lookupPassDownload,
      button,
      $('#pass-lookup-error'),
      $('#pass-lookup-status')
    );
  });

  $('#filters').addEventListener('submit', (event) => {
    event.preventDefault();
    loadReservations(true).catch(showDashboardError);
  });

  $('#filter-week').addEventListener('change', () => {
    const [from = '', to = ''] = $('#filter-week').value.split('|');
    $('#filter-date').value = '';
    $('#filter-from').value = from;
    $('#filter-to').value = to;
    $('#current-month-filter').classList.remove('is-active');
    $('#current-month-filter').setAttribute('aria-pressed', 'false');
    updateDateLabel($('#filter-date').closest('[data-calendar]'));
    loadReservations(true).catch(showDashboardError);
  });

  $('#current-month-filter').addEventListener('click', () => {
    const today = brazzavilleDate();
    const from = `${monthKey(today)}-01`;
    const [year, month] = monthKey(today).split('-').map(Number);
    const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    $('#filter-date').value = '';
    $('#filter-from').value = from;
    $('#filter-to').value = to;
    $('#filter-week').value = '';
    $('#current-month-filter').classList.add('is-active');
    $('#current-month-filter').setAttribute('aria-pressed', 'true');
    updateDateLabel($('#filter-date').closest('[data-calendar]'));
    setReservationCategory('all');
    loadReservations(true).catch(showDashboardError);
  });

  document.querySelectorAll('[data-reservation-category]').forEach((button) => {
    button.addEventListener('click', () => {
      setReservationCategory(button.dataset.reservationCategory);
      loadReservations(true).catch(showDashboardError);
    });
  });

  $('#clear-filters').addEventListener('click', () => {
    $('#filters').reset();
    const dateWidget = $('#filter-date').closest('[data-calendar]');
    const today = brazzavilleDate();
    dateWidgets.get(dateWidget).month = monthKey(today);
    $('#filter-week').value = '';
    $('#filter-from').value = '';
    $('#filter-to').value = '';
    $('#current-month-filter').classList.remove('is-active');
    $('#current-month-filter').setAttribute('aria-pressed', 'false');
    updateDateLabel(dateWidget);
    drawCalendar(dateWidget);
    closeCalendar(dateWidget);
    setReservationCategory('all');
    loadReservations(true).catch(showDashboardError);
  });

  loadMoreButton.addEventListener('click', () => loadReservations(false).catch(showDashboardError));
  window.setInterval(() => {
    updateReservationCountdowns();
    updateAdminCancellationButtons();
    refreshReservationCategories();
  }, 1000);

  document.querySelectorAll('[data-admin-view]').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('[data-admin-view]').forEach((item) => {
        const active = item === button;
        item.classList.toggle('is-active', active);
        if (active) item.setAttribute('aria-current', 'page');
        else item.removeAttribute('aria-current');
      });
      selectedAdminView = button.dataset.adminView;
      scheduleSlotTransition();
      $('#reservations-view').hidden = selectedAdminView !== 'reservations';
      slotsView.hidden = selectedAdminView !== 'slots';
      reportsView.hidden = selectedAdminView !== 'reports';
      if (selectedAdminView === 'slots' && !slotDataLoaded) loadSlots().catch((error) => {
        slotsError.textContent = error.message;
        slotsError.hidden = false;
      });
      if (selectedAdminView === 'slots' && slotDataLoaded) renderSlots();
      if (selectedAdminView === 'reports' && !reportDataLoaded) loadReport().catch((error) => {
        reportError.textContent = error.message;
        reportError.hidden = false;
      });
    });
  });

  $('#report-form').addEventListener('submit', (event) => {
    event.preventDefault();
    loadReport().catch((error) => {
      reportError.textContent = error.message;
      reportError.hidden = false;
    });
  });
  $('#report-download').addEventListener('click', downloadMonthlyReport);

  $('#report-search')?.addEventListener('input', (event) => {
    reportFilterState.search = event.target.value;
    updateReportTable();
  });

  document.querySelectorAll('[data-report-filter]').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('[data-report-filter]').forEach((btn) => btn.classList.remove('is-active'));
      pill.classList.add('is-active');
      reportFilterState.status = pill.dataset.reportFilter;
      updateReportTable();
    });
  });

  $('#report-space-filter')?.addEventListener('change', (event) => {
    reportFilterState.space = event.target.value;
    updateReportTable();
  });

  document.querySelectorAll('.report-table thead th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (reportFilterState.sortKey === key) {
        reportFilterState.sortAsc = !reportFilterState.sortAsc;
      } else {
        reportFilterState.sortKey = key;
        reportFilterState.sortAsc = true;
      }
      updateReportTable();
    });
  });

  $('#slot-filters').addEventListener('submit', (event) => {
    event.preventDefault();
    loadSlots().catch((error) => {
      slotsError.textContent = error.message;
      slotsError.hidden = false;
    });
  });

  $('#slot-prev-day')?.addEventListener('click', () => shiftSlotDate(-1));
  $('#slot-next-day')?.addEventListener('click', () => shiftSlotDate(1));
  $('#slot-jump-today')?.addEventListener('click', () => {
    const today = brazzavilleDate();
    const widget = $('#slot-date')?.closest('[data-calendar]');
    if (widget) chooseCalendarDate(widget, today);
  });

  document.querySelectorAll('[data-space-segment]').forEach((segment) => {
    segment.addEventListener('click', () => {
      const spaceKey = segment.dataset.spaceSegment;
      const spaceInput = $('#slot-space');
      if (spaceInput) spaceInput.value = spaceKey;
      syncSpaceSegments(spaceKey);
      loadSlots().catch((error) => {
        slotsError.textContent = error.message;
        slotsError.hidden = false;
      });
    });
  });

  slotGrid.addEventListener('click', async (event) => {
    const cancelReservation = event.target.closest('[data-slot-reservation-cancel]');
    if (cancelReservation) {
      if (!isCancellationAllowed(cancelReservation.dataset.cancelDeadline)) {
        updateAdminCancellationButtons();
        return;
      }
      const id = cancelReservation.dataset.slotReservationCancel;
      if (!await confirmAction(`Annuler uniquement la réservation ${id} ?`, {
        title: 'Annuler une réservation',
        confirmLabel: 'Annuler la réservation'
      })) return;
      cancelReservation.dataset.requestPending = 'true';
      updateAdminCancellationButtons();
      try {
        await api(`/api/admin/reservations/${encodeURIComponent(id)}/release`, { method: 'POST', body: '{}' });
        await loadSlots();
        await loadReservations(true);
      } catch (error) {
        await loadSlots().catch((refreshError) => {
          slotsError.textContent = refreshError.message;
          slotsError.hidden = false;
        });
        slotsError.textContent = error.message;
        slotsError.hidden = false;
        cancelReservation.dataset.requestPending = 'false';
        updateAdminCancellationButtons();
      }
      return;
    }
    const button = event.target.closest('[data-slot-action]');
    if (!button) return;
    const { slotAction, state, reservation, date, space, slot } = button.dataset;
    const actionLabel = slotAction === 'block'
      ? `Bloquer le créneau ${slot.replace('-', ' – ')} ?`
      : slotAction === 'reopen'
        ? `Ouvrir aux réservations le créneau Open ${slot.replace('-', ' – ')} ? Les réservations déjà enregistrées seront conservées.`
        : `Rendre disponible le créneau ${slot.replace('-', ' – ')} ?`;
    if (!await confirmAction(actionLabel, {
      title: slotAction === 'block' ? 'Bloquer ce créneau' : slotAction === 'reopen' ? 'Ouvrir les réservations' : 'Libérer ce créneau',
      confirmLabel: slotAction === 'block' ? 'Bloquer' : slotAction === 'reopen' ? 'Ouvrir aux réservations' : 'Libérer'
    })) return;
    button.disabled = true;
    try {
      const endpoint = slotAction === 'block' ? '/api/admin/slots/block'
        : slotAction === 'reopen' ? '/api/admin/slots/reopen'
          : '/api/admin/slots/release';
      await api(endpoint, {
        method: 'POST',
        body: JSON.stringify({ date, space, slot })
      });
      await loadSlots();
    } catch (error) {
      await loadSlots().catch((refreshError) => {
        slotsError.textContent = refreshError.message;
        slotsError.hidden = false;
      });
      slotsError.textContent = error.message;
      slotsError.hidden = false;
      button.disabled = false;
    }
  });

  reservationList.addEventListener('click', async (event) => {
    const detailsButton = event.target.closest('[data-reservation-details]');
    if (detailsButton) {
      const reservation = reservationPasses.get(detailsButton.dataset.reservationDetails);
      if (!reservation) {
        showDashboardError(new Error('Les détails de cette réservation ne sont plus disponibles. Actualisez la liste.'));
        return;
      }
      $('#reservation-detail-title').textContent = `Réservation ${reservation.id}`;
      reservationDetailContent.innerHTML = renderReservationDetails(reservation);
      reservationDetailDialog.showModal();
      return;
    }
    const passButton = event.target.closest('[data-pass-download]');
    if (passButton) {
      await downloadAdminPass(
        passButton.dataset.passDownload,
        passButton,
        dashboardError,
        resultsStatus
      );
      return;
    }
    const button = event.target.closest('[data-release]');
    if (!button) return;
    if (!isCancellationAllowed(button.dataset.cancelDeadline)) {
      updateAdminCancellationButtons();
      return;
    }
    if (!await confirmAction(`Annuler uniquement la réservation ${button.dataset.release} ?`, {
      title: 'Annuler une réservation',
      confirmLabel: 'Annuler la réservation'
    })) return;
    button.dataset.requestPending = 'true';
    updateAdminCancellationButtons();
    try {
      await api(`/api/admin/reservations/${encodeURIComponent(button.dataset.release)}/release`, { method: 'POST', body: '{}' });
      await loadReservations(true);
      slotDataLoaded = false;
    } catch (error) {
      await loadReservations(true).catch(showDashboardError);
      showDashboardError(error);
      button.dataset.requestPending = 'false';
      updateAdminCancellationButtons();
    }
  });

  $('#logout').addEventListener('click', async () => {
    try {
      await api('/api/admin/logout', { method: 'POST', body: '{}' });
      showLogin();
    } catch (error) {
      showDashboardError(error);
    }
  });

  api('/api/admin/session')
    .then(({ authenticated }) => authenticated ? showDashboard() : showLogin())
    .catch((error) => {
      showLogin();
      loginError.textContent = error.message;
      loginError.hidden = false;
    });
})();
