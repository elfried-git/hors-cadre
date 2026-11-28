(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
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
  const limit = 100;
  let offset = 0;
  let total = 0;
  let reservationCategory = 'all';
  let reservationRequestId = 0;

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
    if (!response.ok) throw new Error(data.error || `Erreur serveur (${response.status}).`);
    return data;
  };
  const formatAmount = (value) => `${new Intl.NumberFormat('fr-FR').format(value)} FCFA`;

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
    $('.admin-date-pop', widget).hidden = true;
    $('.admin-date-btn', widget).setAttribute('aria-expanded', 'false');
  }

  function chooseCalendarDate(widget, value) {
    $('input[type="hidden"]', widget).value = value;
    dateWidgets.get(widget).month = monthKey(value);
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
    offset = 0;
    loadReservations(true).catch(showDashboardError);
    const today = brazzavilleDate();
    $('#report-month').value = monthKey(today);
    $('#slot-date').min = today;
    $('#slot-date').max = lastBookingDate(today);
    $('#slot-date').value = today;
    setupCalendars();
  }

  function showLogin() {
    dashboard.hidden = true;
    loginPanel.hidden = false;
    $('#logout').hidden = true;
  }

  function showDashboardError(error) {
    dashboardError.textContent = error.message;
    dashboardError.hidden = false;
  }

  function renderReservation(reservation, current) {
    const category = categorizeReservation(reservation, current);
    const active = reservation.status === 'active';
    const stateLabels = { active: 'Active', upcoming: 'À venir', past: 'Passé', cancelled: 'Annulée' };
    const countdown = active && category !== 'past'
      ? `<p class="reservation-countdown" data-countdown-start="${brazzavilleTimestamp(reservation.date, reservation.slot.split('-')[0])}" data-countdown-end="${brazzavilleTimestamp(reservation.date, reservation.slot.split('-')[1])}" aria-live="off"></p>`
      : '';
    const participantItems = reservation.participants.map((participant) =>
      `<li>${esc(participant)} <span class="participant-time">${esc(reservation.slot.replace('-', ' – '))} · 2 h</span></li>`
    ).join('');
    return `
      <article class="reservation-card reservation-card--${category}">
        <div class="reservation-card__head">
          <div>
            <h2 class="reservation-card__title">${esc(reservation.id)} · ${esc(spaces[reservation.space] || reservation.space)}</h2>
            <p class="reservation-card__sub">${esc(dateLabel(reservation.date))} · ${esc(reservation.slot.replace('-', ' – '))} · ${reservation.persons} personne(s) · 2 h · ${reservation.price} FCFA</p>
            ${countdown}
          </div>
          <span class="reservation-card__state">${stateLabels[category]}</span>
        </div>
        <div class="reservation-card__body">
          <section><h3>Titulaire</h3><p>${esc(reservation.name)}</p><p>${esc(reservation.email)}</p><p>${esc(reservation.phone)}</p></section>
          <section><h3>Pièce d’identité</h3><p>${esc(reservation.idType)}</p><p>${esc(reservation.idNumber)}</p></section>
          <section><h3>Participants et durée</h3><ol class="participants">${participantItems}</ol></section>
        </div>
        ${active ? `<div class="reservation-card__actions"><button class="button button--outline" type="button" data-release="${esc(reservation.id)}">Libérer ce créneau</button></div>` : ''}
      </article>`;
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

  function filterQuery(requestedOffset) {
    const params = new URLSearchParams(new FormData($('#filters')));
    params.set('category', reservationCategory);
    params.set('offset', String(requestedOffset));
    params.set('limit', String(limit));
    return params;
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

  async function loadSlots() {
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
    const params = new URLSearchParams({ date, space });
    const { slots } = await api(`/api/admin/slots?${params}`);
    const counts = slots.reduce((result, item) => {
      result[item.state] = (result[item.state] || 0) + 1;
      return result;
    }, {});
    const availableCount = slots.filter((item) => item.available).length;
    const reservationCount = slots.reduce((sum, item) => sum + item.reservationCount, 0);
    slotSummary.innerHTML = `<span>${esc(dateLabel(date))}</span><span>${esc(spaces[space])}</span><span>${availableCount} créneau(x) réservable(s)</span><span>${reservationCount} réservation(s)</span><span>${counts.blocked || 0} bloqué(s)</span>`;
    slotGrid.innerHTML = slots.map((item) => {
      const time = item.slot.replace('-', ' – ');
      const action = item.state === 'free'
        ? `<button class="button button--block" type="button" data-slot-action="block" data-date="${esc(date)}" data-space="${esc(space)}" data-slot="${esc(item.slot)}">Bloquer</button>`
        : item.state === 'blocked'
          ? `<button class="button button--outline" type="button" data-slot-action="release" data-state="blocked" data-date="${esc(date)}" data-space="${esc(space)}" data-slot="${esc(item.slot)}">Libérer</button>`
          : '';
      const stateLabel = item.state === 'reservation'
        ? item.reservationCount >= item.capacity ? `Complet · ${item.reservationCount}/${item.capacity}` : `${item.reservationCount}/${item.capacity} réservation(s)`
        : { free: 'Libre', blocked: 'Bloqué', past: 'Passé' }[item.state];
      const details = item.state === 'reservation'
        ? item.reservations.map((reservation) => `<p class="slot-card__detail">${esc(reservation.id)} · ${esc(reservation.name)} · ${reservation.persons} pers. <button class="slot-card__release" type="button" data-slot-reservation-release="${esc(reservation.id)}">Libérer</button></p>`).join('')
        : item.state === 'blocked' ? '<p class="slot-card__detail">Indisponible à la réservation</p>' : '';
      return `<article class="slot-card slot-card--${esc(item.state)}">
        <div class="slot-card__time">${esc(time)}</div>
        <div class="slot-card__info"><span class="slot-card__state">${esc(stateLabel || item.state)}</span>${details}</div>
        ${action}
      </article>`;
    }).join('');
  }

  function renderMonthlyReport(report) {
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
        <td>${item.reservations}</td>
        <td>${item.persons}</td>
        <td>${esc(formatAmount(item.amount))}</td>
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
      : '<p class="report-empty">Aucune réservation non annulée pour ce mois.</p>';
    $('#report-reservations').innerHTML = report.reservations.length
      ? report.reservations.map((item) => `
        <tr>
          <td>${esc(item.id)}</td>
          <td>${esc(formatDay(item.date))}</td>
          <td>${esc(item.slot.replace('-', ' – '))}</td>
          <td>${esc(spaces[item.space])}</td>
          <td>${item.persons}</td>
          <td>${esc(formatAmount(item.price))}</td>
          <td><span class="report-state report-state--${item.status === 'cancelled' ? 'cancelled' : 'active'}">${item.status === 'cancelled' ? 'Annulée' : 'Non annulée'}</span></td>
        </tr>`).join('')
      : '<tr><td class="report-empty" colspan="7">Aucune réservation enregistrée pour ce mois.</td></tr>';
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
        body: JSON.stringify({ password: new FormData(loginForm).get('password') })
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

  $('#filters').addEventListener('submit', (event) => {
    event.preventDefault();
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
    $('#filter-date').value = today;
    dateWidgets.get(dateWidget).month = monthKey(today);
    updateDateLabel(dateWidget);
    drawCalendar(dateWidget);
    closeCalendar(dateWidget);
    setReservationCategory('all');
    loadReservations(true).catch(showDashboardError);
  });

  loadMoreButton.addEventListener('click', () => loadReservations(false).catch(showDashboardError));
  window.setInterval(updateReservationCountdowns, 1000);

  document.querySelectorAll('[data-admin-view]').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('[data-admin-view]').forEach((item) => item.classList.toggle('is-active', item === button));
      const selectedView = button.dataset.adminView;
      $('#reservations-view').hidden = selectedView !== 'reservations';
      slotsView.hidden = selectedView !== 'slots';
      reportsView.hidden = selectedView !== 'reports';
      if (selectedView === 'slots') loadSlots().catch((error) => {
        slotsError.textContent = error.message;
        slotsError.hidden = false;
      });
      if (selectedView === 'reports') loadReport().catch((error) => {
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

  $('#slot-filters').addEventListener('submit', (event) => {
    event.preventDefault();
    loadSlots().catch((error) => {
      slotsError.textContent = error.message;
      slotsError.hidden = false;
    });
  });

  slotGrid.addEventListener('click', async (event) => {
    const releaseReservation = event.target.closest('[data-slot-reservation-release]');
    if (releaseReservation) {
      const id = releaseReservation.dataset.slotReservationRelease;
      if (!await confirmAction(`Annuler la réservation ${id} et libérer sa place ?`, {
        title: 'Libérer la réservation',
        confirmLabel: 'Libérer la place'
      })) return;
      releaseReservation.disabled = true;
      try {
        await api(`/api/admin/reservations/${encodeURIComponent(id)}/release`, { method: 'POST', body: '{}' });
        await loadSlots();
        await loadReservations(true);
      } catch (error) {
        slotsError.textContent = error.message;
        slotsError.hidden = false;
        releaseReservation.disabled = false;
      }
      return;
    }
    const button = event.target.closest('[data-slot-action]');
    if (!button) return;
    const { slotAction, state, reservation, date, space, slot } = button.dataset;
    const actionLabel = slotAction === 'block'
      ? `Bloquer le créneau ${slot.replace('-', ' – ')} ?`
      : `Rendre disponible le créneau ${slot.replace('-', ' – ')} ?`;
    if (!await confirmAction(actionLabel, {
      title: slotAction === 'block' ? 'Bloquer ce créneau' : 'Libérer ce créneau',
      confirmLabel: slotAction === 'block' ? 'Bloquer' : 'Libérer'
    })) return;
    button.disabled = true;
    try {
      const endpoint = slotAction === 'block' ? '/api/admin/slots/block' : '/api/admin/slots/release';
      await api(endpoint, {
        method: 'POST',
        body: JSON.stringify({ date, space, slot })
      });
      await loadSlots();
    } catch (error) {
      slotsError.textContent = error.message;
      slotsError.hidden = false;
      button.disabled = false;
    }
  });

  reservationList.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-release]');
    if (!button) return;
    if (!await confirmAction(`Libérer le créneau de la réservation ${button.dataset.release} ?`, {
      title: 'Libérer la réservation',
      confirmLabel: 'Libérer le créneau'
    })) return;
    button.disabled = true;
    try {
      await api(`/api/admin/reservations/${encodeURIComponent(button.dataset.release)}/release`, { method: 'POST', body: '{}' });
      await loadReservations(true);
    } catch (error) {
      showDashboardError(error);
      button.disabled = false;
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
