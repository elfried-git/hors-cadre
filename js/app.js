/* Hors Cadre — horloge locale, réservation en deux étapes, pass QR */
(function () {
  'use strict';

  /* ------------------------------------------------------------------
     Réglages
  ------------------------------------------------------------------ */
  const CONFIG = {
    timeZone: 'Africa/Brazzaville',
    spaces: {
      box1: { name: 'Box1', type: 'Bureau privatif', price: 5000 },
      box2: { name: 'Box2', type: 'Bureau privatif', price: 5000 },
      box3: { name: 'Box3', type: 'Bureau privatif', price: 5000 },
      open: { name: 'Open', type: 'Poste en open space', price: 2000 }
    },
    openCapacity: 5,
    // Solo ou groupe de 3 à 5 personnes
    groupSizes: [1, 3, 4, 5],
    // Créneaux de 2 h selon le jour (dimanche fermé)
    slots: {
      weekday: ['08:30-10:30', '10:30-12:30', '12:30-14:30', '14:50-16:50'],
      saturday: ['09:00-11:00', '11:00-13:00', '14:00-16:00']
    },
    idTypes: ["Carte nationale d'identité", 'Passeport', 'Permis de conduire']
  };

  /* ------------------------------------------------------------------
     Outils
  ------------------------------------------------------------------ */
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const apiRequest = async (url, options = {}) => {
    const hasBody = options.body !== undefined;
    const response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: {
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `Erreur serveur (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  };
  const esc = (value) =>
    String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const icon = (name) => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

  /* ------------------------------------------------------------------
     Dates (toujours raisonnées dans le fuseau de Brazzaville)
  ------------------------------------------------------------------ */
  const TZ = CONFIG.timeZone;
  const clockDateFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const clockTimeFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  // Les dates de réservation sont des clés « AAAA-MM-JJ » : on les formate en UTC
  const longDateFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const shortDateFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
  // Format court du sélecteur de date : « 28 nov. 2026 »
  const selectDateFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const nowPartsFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
  const addDays = (iso, n) => {
    const date = toDate(iso);
    date.setUTCDate(date.getUTCDate() + n);
    return date.toISOString().slice(0, 10);
  };
  const weekday = (iso) => toDate(iso).getUTCDay();
  const longDate = (iso) => longDateFmt.format(toDate(iso));
  const shortDate = (iso) => shortDateFmt.format(toDate(iso));
  const selectDate = (iso) => selectDateFmt.format(toDate(iso));
  const monthKey = (iso) => iso.slice(0, 7);
  let bookingWindow = null;
  const shiftMonth = (ym, delta) => {
    const [y, m] = ym.split('-').map(Number);
    const shifted = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const monthLabelFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const toMinutes = (hhmm) => {
    const [h, m] = hhmm.split(':');
    return Number(h) * 60 + Number(m);
  };
  const startOf = (slot) => toMinutes(slot.split('-')[0]);
  const endOf = (slot) => toMinutes(slot.split('-')[1]);
  const prettySlot = (slot) => slot.replace('-', ' – ');
  const personLabel = (n) => (n === 1 ? '1 personne' : `${n} personnes`);
  const spaceDetails = (space) => CONFIG.spaces[space] || (space === 'box' ? CONFIG.spaces.box1 : undefined);
  const passSpaceLabel = (space) => space === 'open' ? 'Open Space' : (spaceDetails(space)?.name || space);

  function nowInBrazzaville() {
    const parts = {};
    nowPartsFmt.formatToParts(new Date()).forEach(({ type, value }) => { parts[type] = value; });
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: Number(parts.hour) * 60 + Number(parts.minute)
    };
  }

  // Jours d'ouverture disponibles dans la fenêtre de réservation courante.
  function openDays() {
    if (!bookingWindow) return [];
    const days = [];
    let day = bookingWindow.today;
    while (day <= bookingWindow.maxDate) {
      if (weekday(day) >= 1 && weekday(day) <= 6) days.push(day);
      day = addDays(day, 1);
    }
    return days;
  }

  async function refreshBookingWindow() {
    bookingWindow = await apiRequest('/api/booking-window');
    return bookingWindow;
  }

  const slotsFor = (iso) => (weekday(iso) === 6 ? CONFIG.slots.saturday : CONFIG.slots.weekday);

  /* ------------------------------------------------------------------
     États des pass
  ------------------------------------------------------------------ */
  const passState = (pass) => {
    if (pass.status === 'cancelled') return 'cancelled';
    const now = nowInBrazzaville();
    if (pass.date < now.date || (pass.date === now.date && endOf(pass.slot) <= now.minutes)) return 'past';
    if (pass.date > now.date || startOf(pass.slot) > now.minutes) return 'upcoming';
    return 'active';
  };

  /* ------------------------------------------------------------------
     Disponibilité des créneaux partagée par le serveur
  ------------------------------------------------------------------ */
  const sharedSlotStates = new Map();
  const loadedAvailability = new Set();
  const availabilityKey = (space, date) => `${space}|${date}`;
  let lastBookingMinuteKey = '';
  let lastAvailabilityCheck = 0;
  let availabilityRequestsInFlight = 0;
  let availabilityCheckError = '';
  const availabilityCheckInterval = 45 * 1000;

  async function fetchAvailability(space, from, to) {
    const params = new URLSearchParams({ space, from, to });
    const result = await apiRequest(`/api/availability?${params}`);
    for (const date of openDays().filter((day) => day >= from && day <= to)) {
      for (const slot of slotsFor(date)) sharedSlotStates.delete(`${space}|${date}|${slot}`);
      loadedAvailability.add(availabilityKey(space, date));
    }
    for (const item of result.taken) sharedSlotStates.set(`${space}|${item.date}|${item.slot}`, item);
  }

  function slotStatus(date, space, slot) {
    const now = nowInBrazzaville();
    if (date < now.date || (date === now.date && endOf(slot) <= now.minutes)) return 'past';
    const state = sharedSlotStates.get(`${space}|${date}|${slot}`);
    const ongoing = date === now.date && startOf(slot) <= now.minutes;
    if (ongoing && state && (state.blocked || state.source === 'blocked')) return 'blocked';
    if (ongoing && space === 'open' && state && state.reopened &&
        state.count + booking.persons <= CONFIG.openCapacity) {
      return 'reopened';
    }
    if (ongoing) return 'ongoing';
    if (!loadedAvailability.has(availabilityKey(space, date))) return 'unavailable';
    if (state && state.source === 'blocked') return 'blocked';
    if (space === 'open' && state && state.count + booking.persons > CONFIG.openCapacity) return 'taken';
    if (space !== 'open' && state && state.source === 'reservation') return 'taken';
    return 'free';
  }

  function refreshLivePassStates() {
    if (modal.hidden) return;
    document.querySelectorAll('.pass-row[data-pass-id]').forEach((row) => {
      const pass = searchedPassesMap.get(row.dataset.passId);
      if (!pass) return;
      const state = passState(pass);
      if (state === row.dataset.passState) return;
      const previous = row.dataset.passState;
      row.classList.remove(`pass-row--${previous}`);
      row.classList.add(`pass-row--${state}`);
      row.classList.toggle('is-past', state === 'past' || state === 'cancelled');
      row.classList.toggle('pass-row--clickable', state === 'active' || state === 'upcoming');
      row.dataset.passState = state;
      row.querySelector('.pass-row__state').textContent =
        { active: 'Active', upcoming: 'À venir', past: 'Passé', cancelled: 'Annulée' }[state];
      const openBtn = row.querySelector('.pass-row__open');
      if (openBtn) {
        openBtn.hidden = state === 'past' || state === 'cancelled';
      }
    });
  }

  /* ------------------------------------------------------------------
     Fenêtre modale
  ------------------------------------------------------------------ */
  const modal = $('#modal');
  const dialog = $('.modal__dialog', modal);
  const kickerEl = $('.modal__kicker', modal);
  const contentEl = $('.modal__content', modal);
  const imageViewer = $('#image-viewer');
  const imageViewerImage = $('.image-viewer__image', imageViewer);
  const imageViewerCaption = $('.image-viewer__caption', imageViewer);
  let lastFocus = null;

  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('.space__image-trigger');
    if (!trigger) return;
    const image = $('img', trigger);
    imageViewerImage.src = image.currentSrc || image.src;
    imageViewerImage.alt = image.alt;
    imageViewerCaption.textContent = $('.space__name', trigger.closest('.space')).textContent;
    imageViewer.showModal();
  });

  imageViewer.addEventListener('click', (e) => {
    if (e.target === imageViewer || e.target.closest('.image-viewer__close')) imageViewer.close();
  });
  imageViewer.addEventListener('close', () => {
    imageViewerImage.removeAttribute('src');
    imageViewerImage.alt = '';
    imageViewerCaption.textContent = '';
  });

  const kicker = (num, total, label) => `<b>${num}</b><span class="kicker__sep">/ ${total}</span>${esc(label)}`;

  function renderModal(kickerHtml, html, wire) {
    kickerEl.innerHTML = kickerHtml;
    contentEl.innerHTML = html;
    dialog.scrollTop = 0;
    if (wire) wire();
  }

  function openModal(kickerHtml, html, wire) {
    if (modal.hidden) {
      lastFocus = document.activeElement;
      modal.hidden = false;
      document.body.classList.add('has-modal');
    }
    renderModal(kickerHtml, html, wire);
    dialog.focus();
  }

  function closeModal() {
    if (typeof cancelPendingPassSearch === 'function') cancelPendingPassSearch();
    modal.hidden = true;
    document.body.classList.remove('has-modal');
    contentEl.innerHTML = '';
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }

  modal.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeModal();
  });

  // Échap ferme d'abord le calendrier, puis la fenêtre
  modal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      const pop = $('#date-pop');
      if (pop && !pop.hidden) {
        setCalOpen(false);
        return;
      }
      closeModal();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusables = $$('button, [href], input, select, textarea', dialog).filter((el) => !el.disabled && el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  /* ------------------------------------------------------------------
     Réservation — étape 1 : créneau
  ------------------------------------------------------------------ */
  let booking = null;

  async function startBooking(space) {
    if (space === 'box') space = 'box1';
    booking = { space, spaceGroup: space === 'open' ? 'open' : 'box', persons: 1, date: '', slot: null };
    let days;
    try {
      await refreshBookingWindow();
      days = openDays();
      if (!days.length) throw new Error('Aucun jour de réservation n’est actuellement disponible.');
      booking.date = days[0];
      await fetchAvailability(space, days[0], days[days.length - 1]);
    } catch (error) {
      showToast(`Disponibilités indisponibles : ${error.message}`);
      return;
    }
    lastAvailabilityCheck = Date.now();
    const now = nowInBrazzaville();
    lastBookingMinuteKey = `${now.date}|${now.minutes}`;
    booking.date = days.find((day) => slotsFor(day).some((slot) => {
      const status = slotStatus(day, space, slot);
      return status === 'free' || status === 'reopened';
    })) || days[0];
    openModal(kicker('01', '02', 'Réservation'), slotStepHtml(), wireSlotStep);
  }

  const renderSlotStep = () =>
    renderModal(
      kicker('01', '02', 'Réservation'),
      slotStepHtml(),
      wireSlotStep
    );

  function priceHtml() {
    const space = CONFIG.spaces[booking.space];
    return `
      <span class="tarif__label">${booking.persons > 1 ? 'Tarif groupe' : 'Tarif individuel'}</span>
      <span class="tarif__value"><b>${space.price * booking.persons} FCFA</b> <span>/ 2 h</span></span>`;
  }

  function slotsHtml() {
    return slotsFor(booking.date).map((slot) => {
      const status = slotStatus(booking.date, booking.space, slot);
      const free = status === 'free' || status === 'reopened';
      const selected = booking.slot === slot;
      const note = status === 'reopened'
        ? selected ? 'Sélectionné' : 'Réservation ouverte'
        : free
        ? selected ? 'Sélectionné' : 'Disponible'
        : status === 'past' ? 'Passé' : status === 'ongoing' ? 'En cours' : status === 'unavailable' || status === 'blocked' ? 'Indisponible' : 'Complet';
      return `
        <button class="slot${selected ? ' is-selected' : ''}" type="button" data-slot="${slot}" aria-pressed="${selected}"${free ? '' : ' disabled'}>
          <span>${prettySlot(slot)}</span><small>${note}</small>
        </button>`;
    }).join('');
  }

  function slotStepHtml() {
    return `
      <h2 class="display modal__title" id="modal-title">Votre créneau.</h2>
      <div class="form-grid form-grid--persons">
        <div class="field">
          <label class="field__label" for="f-persons">Nombre de personnes</label>
          <select class="select" id="f-persons">
            ${CONFIG.groupSizes.map((n) => `<option value="${n}"${n === booking.persons ? ' selected' : ''}>${personLabel(n)}</option>`).join('')}
          </select>
        </div>
        <div class="tarif" id="tarif" aria-live="polite">${priceHtml()}</div>
        <p class="form-grid__note">Heure locale de Brazzaville.</p>
      </div>
      <div class="form-grid form-grid--2">
        <div class="field">
          <label class="field__label" for="f-space">Espace</label>
          <select class="select" id="f-space">
            ${Object.entries(CONFIG.spaces)
              .filter(([key]) => booking.spaceGroup === 'open' ? key === 'open' : key !== 'open')
              .map(([key, space]) => `<option value="${key}"${key === booking.space ? ' selected' : ''}>${space.name}</option>`)
              .join('')}
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="f-date">Date</label>
          <div class="date-field">
            <button class="date-btn" id="f-date" type="button" aria-haspopup="dialog" aria-expanded="false">
              <svg class="ico" aria-hidden="true"><use href="#i-calendar"></use></svg>
              <span id="f-date-value">${selectDate(booking.date)}</span>
              <svg class="ico date-btn__chev" aria-hidden="true"><use href="#i-chevron"></use></svg>
            </button>
            <div class="date-pop" id="date-pop" role="dialog" aria-label="Choisir une date" hidden>
              <div class="date-pop__head">
                <button class="date-pop__nav" type="button" data-nav="-1" aria-label="Mois précédent">
                  <svg class="ico" aria-hidden="true"><use href="#i-chev-left"></use></svg>
                </button>
                <span class="date-pop__month" id="date-pop-month"></span>
                <button class="date-pop__nav" type="button" data-nav="1" aria-label="Mois suivant">
                  <svg class="ico" aria-hidden="true"><use href="#i-chev-right"></use></svg>
                </button>
              </div>
              <div class="date-pop__grid" id="date-pop-grid"></div>
              <p class="date-pop__note">Fermé le dimanche.</p>
            </div>
          </div>
        </div>
      </div>
      <span class="form-label" id="slots-label">Horaires</span>
      <div class="slots" id="slots" role="group" aria-labelledby="slots-label">${slotsHtml()}</div>
      <div class="modal__actions">
        <button class="btn btn--lime" id="btn-continue" type="button"${booking.slot ? '' : ' disabled'}>Continuer ${icon('arrow-right')}</button>
      </div>`;
  }

  function updateSlotButtons() {
    const container = $('#slots');
    if (!container) return;
    if (!container.querySelector('.slot')) container.innerHTML = slotsHtml();
    slotsFor(booking.date).forEach((slot) => {
      const button = container.querySelector(`[data-slot="${slot}"]`);
      if (!button) return;
      const status = slotStatus(booking.date, booking.space, slot);
      const free = status === 'free' || status === 'reopened';
      const selected = booking.slot === slot;
      const note = status === 'reopened'
        ? selected ? 'Sélectionné' : 'Réservation ouverte'
        : free
          ? selected ? 'Sélectionné' : 'Disponible'
          : status === 'past' ? 'Passé' : status === 'ongoing' ? 'En cours' : status === 'unavailable' || status === 'blocked' ? 'Indisponible' : 'Complet';
      const label = prettySlot(slot);
      if (button.querySelector('span').textContent !== label) button.querySelector('span').textContent = label;
      if (button.querySelector('small').textContent !== note) button.querySelector('small').textContent = note;
      if (button.disabled === free) button.disabled = !free;
      if (button.classList.contains('is-selected') !== selected) button.classList.toggle('is-selected', selected);
      if (button.getAttribute('aria-pressed') !== String(selected)) button.setAttribute('aria-pressed', String(selected));
    });
    const status = booking.slot ? slotStatus(booking.date, booking.space, booking.slot) : null;
    $('#btn-continue').disabled = !booking.slot || (status !== 'free' && status !== 'reopened');
  }

  function refreshSlots() {
    updateSlotButtons();
  }

  async function reloadSlots({ silent = false } = {}) {
    const currentBooking = booking;
    const requestedSpace = booking.space;
    const requestedDate = booking.date;
    lastAvailabilityCheck = Date.now();
    availabilityRequestsInFlight += 1;
    if (!silent) {
      $('#btn-continue').disabled = true;
      $('#slots').innerHTML = '<p class="form-grid__note">Vérification des disponibilités…</p>';
    }
    try {
      await fetchAvailability(requestedSpace, requestedDate, requestedDate);
      availabilityCheckError = '';
      if (booking === currentBooking && booking.space === requestedSpace && booking.date === requestedDate && !modal.hidden) {
        refreshSlots();
      }
    } catch (error) {
      if (booking === currentBooking && booking.space === requestedSpace && booking.date === requestedDate && !modal.hidden) {
        refreshSlots();
        if (!silent || availabilityCheckError !== error.message) {
          showToast(`Disponibilités indisponibles : ${error.message}`);
        }
        availabilityCheckError = error.message;
      }
    } finally {
      availabilityRequestsInFlight -= 1;
      lastAvailabilityCheck = Date.now();
    }
  }

  function checkAvailabilityInBackground(now) {
    if (document.hidden || modal.hidden || !booking || !$('#slots') ||
        availabilityRequestsInFlight || now - lastAvailabilityCheck < availabilityCheckInterval) {
      return;
    }
    reloadSlots({ silent: true });
  }

  /* ------------------------------------------------------------------
     Calendrier du champ Date
  ------------------------------------------------------------------ */
  let calView = null; // mois affiché, au format « AAAA-MM »

  function calendarMonthBounds() {
    return {
      min: bookingWindow.currentMonthStart.slice(0, 7),
      max: monthKey(bookingWindow.maxDate)
    };
  }

  function renderCal() {
    const pop = $('#date-pop');
    if (!pop || !calView) return;
    const { min, max } = calendarMonthBounds();
    $('#date-pop-month').textContent = monthLabelFmt.format(toDate(`${calView}-01`));
    $('[data-nav="-1"]', pop).disabled = calView <= min;
    $('[data-nav="1"]', pop).disabled = calView >= max;

    const [year, month] = calView.split('-').map(Number);
    const firstDow = (toDate(`${calView}-01`).getUTCDay() + 6) % 7; // lundi = 0
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const open = new Set(openDays());
    const today = nowInBrazzaville().date;
    const cells = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'].map((day) => `<span class="date-pop__dow">${day}</span>`);
    for (let i = 0; i < firstDow; i++) cells.push('<span></span>');
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${calView}-${String(d).padStart(2, '0')}`;
      const selectable = open.has(iso);
      const classes = ['date-pop__day'];
      if (iso === booking.date) classes.push('is-selected');
      if (iso === today) classes.push('is-today');
      if (!selectable) classes.push('is-off');
      cells.push(`<button class="${classes.join(' ')}" type="button" data-popday="${iso}"${selectable ? '' : ' disabled'}${weekday(iso) === 0 ? ' title="Fermé le dimanche"' : ''}>${d}</button>`);
    }
    $('#date-pop-grid').innerHTML = cells.join('');
  }

  function setCalOpen(openState) {
    const pop = $('#date-pop');
    const btn = $('#f-date');
    if (!pop || !btn) return;
    if (openState) {
      calView = monthKey(booking.date);
      renderCal();
      pop.hidden = false;
      pop.scrollIntoView({ block: 'nearest' });
      const field = pop.parentElement;
      const fieldRect = field.getBoundingClientRect();
      const availableBelow = window.innerHeight - fieldRect.bottom;
      const availableAbove = fieldRect.top;
      const positionAbove = availableBelow < pop.offsetHeight && availableAbove > availableBelow;
      const availableSpace = positionAbove ? availableAbove : availableBelow;
      pop.classList.toggle('is-above', positionAbove);
      pop.style.maxHeight = `${Math.max(120, Math.min(440, availableSpace - 16))}px`;
    } else {
      pop.hidden = true;
      pop.classList.remove('is-above');
      pop.style.maxHeight = '';
    }
    btn.setAttribute('aria-expanded', String(openState));
  }

  function wireSlotStep() {
    $('#f-persons').addEventListener('change', (e) => {
      booking.persons = Number(e.target.value);
      $('#tarif').innerHTML = priceHtml();
      refreshSlots();
    });

    // La même fenêtre sert pour la Box et pour l'Open
    $('#f-space').addEventListener('change', (e) => {
      booking.space = e.target.value;
      booking.slot = null;
      reloadSlots().then(() => {
        if (!modal.hidden && booking) renderSlotStep();
      });
    });

    $('#slots').addEventListener('click', (e) => {
      const button = e.target.closest('.slot');
      if (!button || button.disabled) return;
      booking.slot = button.dataset.slot;
      refreshSlots();
      $('#slots .is-selected').focus();
    });

    $('#btn-continue').addEventListener('click', () => {
      if (!booking.slot) return;
      renderModal(
        kicker('02', '02', 'Réservation'),
        detailsStepHtml(),
        wireDetailsStep
      );
    });
  }

  /* ------------------------------------------------------------------
     Réservation — étape 2 : coordonnées et pièce d'identité
  ------------------------------------------------------------------ */
  const fieldHtml = (id, label, type, extra = 'autocomplete="off"') => `
    <div class="field">
      <label class="field__label" for="f-${id}">${label}</label>
      <input class="input" id="f-${id}" name="${id}" type="${type}" ${extra} required>
      <span class="field__error" aria-live="polite"></span>
    </div>`;

  function recapHtml() {
    const space = spaceDetails(booking.space);
    const items = [
      `<b>${space.name}</b> · ${space.type}`,
      longDate(booking.date),
      prettySlot(booking.slot),
      personLabel(booking.persons),
      `<b>${space.price * booking.persons} FCFA</b>`
    ];
    return items.map((item) => `<span>${item}</span>`).join('<span class="recap__sep">·</span>');
  }

  function detailsStepHtml() {
    const guests = [];
    for (let n = 2; n <= booking.persons; n++) guests.push(fieldHtml(`guest-${n}`, `Participant ${n} (nom complet)`, 'text'));

    return `
      <h2 class="display modal__title" id="modal-title">Vos coordonnées.</h2>
      <div class="recap">${recapHtml()}</div>
      <form id="form-details" novalidate>
        <div class="form-grid form-grid--2">
          ${fieldHtml('name', 'Nom complet', 'text', 'autocomplete="name"')}
          ${fieldHtml('email', 'Email', 'email', 'autocomplete="email" inputmode="email"')}
          ${fieldHtml('phone', 'Téléphone', 'tel', 'autocomplete="tel" inputmode="tel"')}
          <div class="field">
            <label class="field__label" for="f-id-type">Pièce d'identité</label>
            <select class="select" id="f-id-type" name="id-type" required>
              <option value="" selected disabled>Sélectionner…</option>
              ${CONFIG.idTypes.map((type) => `<option value="${esc(type)}">${esc(type)}</option>`).join('')}
            </select>
            <span class="field__error" aria-live="polite"></span>
          </div>
          ${fieldHtml('id-number', 'Numéro de la pièce', 'text')}
          ${guests.length ? `
            <div class="field field--full">
              <span class="field__label">Autres participants</span>
              <span class="field__hint">Chaque participant nommé devra présenter une pièce d'identité valide à l'accueil.</span>
            </div>
            ${guests.join('')}` : ''}
        </div>
        <fieldset class="payment-methods" disabled>
          <legend class="field__label">Modes de paiement en ligne</legend>
          <div class="payment-methods__options">
            <label class="payment-option payment-option--mtn">
              <input type="radio" name="payment-method" value="mtn-momo">
              <span class="payment-option__name">MTN MoMo</span>
              <span class="payment-option__status">Bientôt disponible</span>
            </label>
            <label class="payment-option payment-option--airtel">
              <input type="radio" name="payment-method" value="airtel-money">
              <span class="payment-option__name">Airtel Money</span>
              <span class="payment-option__status">Bientôt disponible</span>
            </label>
          </div>
          <p class="payment-methods__note">Le paiement en ligne n’est pas encore disponible. Confirmer la réservation ne déclenche aucun paiement. Pour connaître les modalités de règlement, appelez le <a href="tel:+24206520558">+242 0 65 20 558</a>.</p>
        </fieldset>
        <p class="pass__note">À l'arrivée, présentez votre pass QR et votre pièce d'identité. Sans pièce d'identité, l'accès est refusé, même si la réservation est confirmée.</p>
        <div class="modal__actions">
          <button class="btn btn--ghost" id="btn-back" type="button">Retour</button>
          <button class="btn btn--lime" type="submit">Confirmer ${icon('arrow-right')}</button>
        </div>
      </form>`;
  }

  function validateForm(form) {
    const rules = [
      { id: 'name', ok: (v) => v.trim().length >= 3, msg: 'Indiquez votre nom complet.' },
      { id: 'email', ok: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()), msg: 'Indiquez un email valide.' },
      { id: 'phone', ok: (v) => /^\+?[0-9][0-9\s.-]{7,}$/.test(v.trim()), msg: 'Indiquez un numéro de téléphone valide.' },
      { id: 'id-type', ok: (v) => v !== '', msg: 'Choisissez le type de pièce.' },
      { id: 'id-number', ok: (v) => v.trim().length >= 3, msg: 'Indiquez le numéro de la pièce.' }
    ];
    for (let n = 2; n <= booking.persons; n++) {
      rules.push({ id: `guest-${n}`, ok: (v) => v.trim().length >= 3, msg: 'Indiquez le nom du participant.' });
    }

    let firstInvalid = null;
    rules.forEach(({ id, ok, msg }) => {
      const input = form.elements.namedItem(id);
      const valid = ok(input.value);
      const field = input.closest('.field');
      field.classList.toggle('has-error', !valid);
      field.querySelector('.field__error').textContent = valid ? '' : msg;
      if (valid) input.removeAttribute('aria-invalid');
      else input.setAttribute('aria-invalid', 'true');
      if (!valid && !firstInvalid) firstInvalid = input;
    });

    if (firstInvalid) {
      firstInvalid.focus();
      firstInvalid.scrollIntoView({ block: 'center' });
    }
    return !firstInvalid;
  }

  function wireDetailsStep() {
    const form = $('#form-details');

    $('#btn-back').addEventListener('click', renderSlotStep);

    const clearError = (e) => {
      const field = e.target.closest('.field');
      if (!field) return;
      field.classList.remove('has-error');
      e.target.removeAttribute('aria-invalid');
    };
    form.addEventListener('input', clearError);
    form.addEventListener('change', clearError);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!validateForm(form)) return;
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        await confirmBooking(form);
      } catch (error) {
        showToast(error.message);
        if (error.status === 409) {
          renderSlotStep();
          await reloadSlots();
        }
      } finally {
        if (submit.isConnected) submit.disabled = false;
      }
    });
  }

  function newId() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const pick = () => Math.floor(Math.random() * alphabet.length);
    const secure = typeof crypto !== 'undefined' && crypto.getRandomValues;
    const bytes = secure ? crypto.getRandomValues(new Uint8Array(6)) : null;
    return `HC-${Array.from({ length: 6 }, (_, i) => alphabet[bytes ? bytes[i] % alphabet.length : pick()]).join('')}`;
  }

  async function confirmBooking(form) {
    const space = CONFIG.spaces[booking.space];
    const value = (id) => form.elements.namedItem(id).value.trim();
    const participants = [value('name')];
    for (let n = 2; n <= booking.persons; n++) participants.push(value(`guest-${n}`));

    const cancelToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const request = {
      id: newId(),
      space: booking.space,
      date: booking.date,
      slot: booking.slot,
      persons: booking.persons,
      price: space.price * booking.persons,
      name: value('name'),
      email: value('email'),
      phone: value('phone'),
      idType: value('id-type'),
      idNumber: value('id-number'),
      participants,
      cancelToken
    };

    const result = await apiRequest('/api/reservations', {
      method: 'POST',
      body: JSON.stringify(request)
    });
    const pass = result.reservation;
    searchedPassesMap.set(pass.id, pass);
    loadedAvailability.add(availabilityKey(pass.space, pass.date));
    const slotKey = `${pass.space}|${pass.date}|${pass.slot}`;
    const previousState = sharedSlotStates.get(slotKey);
    sharedSlotStates.set(slotKey, {
      source: 'reservation',
      count: pass.space === 'open' ? (previousState ? previousState.count : 0) + 1 : 1
    });
    renderModal(kicker('QR', '', 'Réservation confirmée'), passHtml(pass), () => paintPassQr(pass));
  }

  /* ------------------------------------------------------------------
     Pass : QR et détails
  ------------------------------------------------------------------ */
  // Contenu du QR : JSON limité à l'ASCII (la bibliothèque n'encode pas l'UTF-8)
  function passPayload(pass) {
    const data = {
      v: 1,
      id: pass.id,
      espace: pass.space,
      date: pass.date,
      horaire: pass.slot,
      personnes: pass.persons,
      tarif: pass.price,
      nom: pass.name,
      piece: pass.idNumber
    };
    return JSON.stringify(data).replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  }

  function buildQr(text) {
    const qr = qrcode(0, 'M');
    qr.addData(text, 'Byte');
    qr.make();
    return { count: qr.getModuleCount(), isDark: (row, col) => qr.isDark(row, col) };
  }

  function paintModules(ctx, qr, module, x, y) {
    for (let row = 0; row < qr.count; row++) {
      for (let col = 0; col < qr.count; col++) {
        if (qr.isDark(row, col)) ctx.fillRect(x + col * module, y + row * module, module, module);
      }
    }
  }

  function passHtml(pass, { allowBack = false } = {}) {
    const state = passState(pass);
    const isAvailable = state === 'active' || state === 'upcoming';
    const backBtn = allowBack ? '<button class="btn btn--ghost" type="button" data-back-pass-list>Retour</button>' : '';
    const viewAttrs = `data-pass-view-id="${esc(pass.id)}" data-pass-view-state="${state}" data-pass-allow-back="${allowBack ? '1' : ''}"`;
    const participantsList = Array.isArray(pass.participants) && pass.participants.length
      ? pass.participants
      : [pass.name];
    if (!isAvailable) {
      const reason = state === 'cancelled'
        ? 'Cette réservation a été annulée. Le pass d’accès n’est plus disponible.'
        : 'Ce créneau est passé. Le pass d’accès n’est plus disponible.';
      return `
        <h2 class="display modal__title" id="modal-title">Pass indisponible.</h2>
        <p class="modal__sub">${reason}</p>
        <div class="pass pass--unavailable" ${viewAttrs}>
          <dl class="pass__details">
            <div><dt>Espace</dt><dd>${esc(passSpaceLabel(pass.space))}</dd></div>
            <div><dt>Tarif</dt><dd>${pass.price} FCFA</dd></div>
            <div><dt>Date</dt><dd>${longDate(pass.date)}</dd></div>
            <div><dt>Horaire</dt><dd>${prettySlot(pass.slot)}</dd></div>
            <div><dt>Personnes</dt><dd>${personLabel(pass.persons)}</dd></div>
            <div><dt>Nom</dt><dd>${esc(pass.name)}</dd></div>
            <div><dt>Pièce d'identité</dt><dd>${esc(pass.idType)} · ${esc(pass.idNumber)}</dd></div>
            <div><dt>Référence</dt><dd class="is-muted">${esc(pass.id)}</dd></div>
            <div><dt>Statut</dt><dd><strong>${state === 'cancelled' ? 'Annulée' : 'Passé'}</strong></dd></div>
          </dl>
        </div>
        <div class="modal__actions">
          ${backBtn}
          <button class="btn btn--ghost" type="button" data-close>Fermer</button>
        </div>`;
    }

    return `
      <h2 class="display modal__title" id="modal-title">Votre pass.</h2>
      <p class="modal__sub">Présentez ce code et votre pièce d'identité à l'équipe d'accueil.</p>
      <div class="pass" ${viewAttrs}>
        <div class="pass__qr"><canvas id="pass-qr" role="img" aria-label="QR code du pass ${esc(pass.id)}"></canvas></div>
        <dl class="pass__details">
          <div><dt>Espace</dt><dd>${esc(passSpaceLabel(pass.space))}</dd></div>
          <div><dt>Tarif</dt><dd>${pass.price} FCFA</dd></div>
          <div><dt>Date</dt><dd>${longDate(pass.date)}</dd></div>
          <div><dt>Horaire</dt><dd>${prettySlot(pass.slot)}</dd></div>
          <div><dt>Personnes</dt><dd>${personLabel(pass.persons)}</dd></div>
          <div><dt>Nom</dt><dd>${esc(pass.name)}</dd></div>
          <div><dt>Pièce d'identité</dt><dd>${esc(pass.idType)} · ${esc(pass.idNumber)}</dd></div>
          <div><dt>Référence</dt><dd class="is-muted">${esc(pass.id)}</dd></div>
          ${pass.persons > 1 ? `<div class="is-wide"><dt>Participants</dt><dd>${participantsList.map(esc).join(' · ')}</dd></div>` : ''}
        </dl>
      </div>
      <div class="modal__actions">
        ${backBtn}
        <button class="btn btn--ghost" type="button" data-close>Fermer</button>
        <button class="btn btn--lime" type="button" data-download="${esc(pass.id)}">Télécharger le pass ${icon('arrow-down')}</button>
      </div>`;
  }

  function paintPassQr(pass) {
    const canvas = $('#pass-qr');
    if (!canvas || typeof qrcode !== 'function') return;
    const state = passState(pass);
    if (state === 'past' || state === 'cancelled') return;
    const qr = buildQr(passPayload(pass));
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    // Modules entiers pour un code net ; 4 modules de marge blanche autour
    const module = Math.max(1, Math.floor((224 * ratio) / (qr.count + 8)));
    const size = module * (qr.count + 8);
    canvas.width = canvas.height = size;
    canvas.style.width = canvas.style.height = `${size / ratio}px`;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#111';
    paintModules(ctx, qr, module, module * 4, module * 4);
  }

  async function downloadPass(pass, { allowBack = false } = {}) {
    let latestPass = pass;
    try {
      latestPass = await fetchFreshPass(pass);
    } catch (error) {
      showToast(error.message || 'Impossible de vérifier le statut de la réservation.');
      return;
    }
    const state = passState(latestPass);
    if (state === 'past' || state === 'cancelled') {
      if (!modal.hidden && $(`[data-pass-view-id="${latestPass.id}"]`)) {
        renderModal(kicker('QR', '', 'Votre réservation'), passHtml(latestPass, { allowBack }));
      }
      showToast(state === 'cancelled'
        ? 'Cette réservation a été annulée. Le pass n’est plus disponible.'
        : 'Le pass n’est plus disponible pour une réservation passée.');
      return;
    }
    try {
      await window.HorsCadrePass.download(latestPass);
    } catch (error) {
      showToast(error.message || 'Téléchargement impossible.');
    }
  }

  /* ------------------------------------------------------------------
     Mes pass (recherche exclusivement en base de données)
  ------------------------------------------------------------------ */
  let passSearchQuery = '';
  let passSearchFilter = 'all';
  let passSearchResults = null;
  let passSearchAllResults = null;
  let passSearchCounts = null;
  let passSearchTotal = 0;
  let passSearchError = '';
  let passSearchLoading = false;
  let passSearchRequestId = 0;
  let passSearchDebounceTimer = null;
  let passSearchAbortController = null;
  let lastPassStatusCheck = 0;
  let passStatusRequestsInFlight = 0;
  const passStatusCheckInterval = 5 * 1000;
  const searchedPassesMap = new Map();

  function cancelPendingPassSearch() {
    window.clearTimeout(passSearchDebounceTimer);
    passSearchDebounceTimer = null;
    if (passSearchAbortController) {
      passSearchAbortController.abort();
      passSearchAbortController = null;
    }
    passSearchLoading = false;
  }

  function syncPassRecords(reservations) {
    if (!Array.isArray(reservations) || !reservations.length) return;
    const byId = new Map();
    reservations.forEach((pass) => {
      searchedPassesMap.set(pass.id, pass);
      byId.set(pass.id, pass);
    });
    if (Array.isArray(passSearchResults)) {
      passSearchResults = passSearchResults.map((pass) => byId.get(pass.id) || pass);
    }
    if (Array.isArray(passSearchAllResults)) {
      passSearchAllResults = passSearchAllResults.map((pass) => byId.get(pass.id) || pass);
      passSearchCounts = computePassCounts(passSearchAllResults);
      if (passSearchFilter !== 'all') {
        passSearchResults = passSearchAllResults.filter((pass) => matchesPassFilter(pass, passSearchFilter));
        passSearchTotal = passSearchResults.length;
      }
    }
  }

  function computePassCounts(list) {
    const counts = { all: 0, available: 0, active: 0, upcoming: 0, past: 0, cancelled: 0 };
    list.forEach((pass) => {
      const state = passState(pass);
      counts.all += 1;
      counts[state] += 1;
      if (state === 'active' || state === 'upcoming') counts.available += 1;
    });
    return counts;
  }

  function matchesPassFilter(pass, filter) {
    if (filter === 'all') return true;
    const state = passState(pass);
    if (filter === 'available') return state === 'active' || state === 'upcoming';
    return state === filter;
  }

  async function fetchFreshPass(pass) {
    const data = await apiRequest(`/api/reservations/lookup?q=${encodeURIComponent(pass.id)}`);
    const match = (data && Array.isArray(data.reservations))
      ? data.reservations.find((item) => item.id === pass.id)
      : null;
    if (match) {
      syncPassRecords([match]);
      return match;
    }
    throw new Error('Réservation introuvable dans la base de données.');
  }

  async function refreshDisplayedPassStatuses(force = false) {
    if (modal.hidden || document.hidden || passStatusRequestsInFlight || passSearchLoading) return;
    const now = Date.now();
    if (!force && now - lastPassStatusCheck < passStatusCheckInterval) return;

    const passView = $('[data-pass-view-id]');
    const hasPassList = Boolean($('.pass-list') && passSearchQuery.length >= 2);
    if (!passView && !hasPassList) return;

    lastPassStatusCheck = now;
    passStatusRequestsInFlight += 1;
    try {
      if (passView) {
        const id = passView.dataset.passViewId;
        const knownPass = searchedPassesMap.get(id);
        if (!knownPass) return;
        const freshPass = await fetchFreshPass(knownPass);
        const currentView = $('[data-pass-view-id]');
        if (modal.hidden || !currentView || currentView.dataset.passViewId !== id) return;
        const nextState = passState(freshPass);
        if (nextState !== currentView.dataset.passViewState) {
          const allowBack = currentView.dataset.passAllowBack === '1';
          renderModal(
            kicker('QR', '', 'Votre réservation'),
            passHtml(freshPass, { allowBack }),
            () => paintPassQr(freshPass)
          );
        }
        return;
      }

      const querySnapshot = passSearchQuery;
      const filterSnapshot = passSearchFilter;
      const params = new URLSearchParams({ q: querySnapshot, state: filterSnapshot });
      const data = await apiRequest(`/api/reservations/lookup?${params}`);
      if (modal.hidden || passSearchQuery !== querySnapshot || passSearchFilter !== filterSnapshot || !$('#pass-search-area')) return;
      const results = (data && Array.isArray(data.reservations)) ? data.reservations : [];
      syncPassRecords(results);
      passSearchResults = results;
      passSearchCounts = data.counts || computePassCounts(results);
      passSearchTotal = typeof data.total === 'number' ? data.total : results.length;
      if (filterSnapshot === 'all' && passSearchTotal <= results.length) {
        passSearchAllResults = results;
      }
      renderPassSearchArea();
    } catch {
      // Conservation silencieuse de l'affichage en cours lors d'une vérification périodique
    } finally {
      passStatusRequestsInFlight -= 1;
      lastPassStatusCheck = Date.now();
    }
  }

  function focusPassSearchInput() {
    const input = $('#pass-search-query');
    if (!input) return;
    input.focus();
    const len = input.value.length;
    if (typeof input.setSelectionRange === 'function') {
      input.setSelectionRange(len, len);
    }
  }

  function passFilterBarHtml() {
    const counts = passSearchCounts;
    if (!counts || !counts.all) return '';
    const defs = [
      ['all', 'Tous', counts.all],
      ['available', 'Disponibles', counts.available],
      ['active', 'En cours', counts.active],
      ['upcoming', 'À venir', counts.upcoming],
      ['past', 'Passés', counts.past],
      ['cancelled', 'Annulées', counts.cancelled]
    ];
    const buttons = defs
      .filter(([key, , count]) => key === 'all' || key === passSearchFilter || count > 0)
      .map(([key, label, count]) => {
        const active = key === passSearchFilter;
        return `<button class="pass-filter${active ? ' is-active' : ''}" type="button" data-pass-filter="${key}" aria-pressed="${active}">${label} <span>(${count})</span></button>`;
      })
      .join('');
    return `<div class="pass-filters" role="group" aria-label="Filtrer les réservations par statut">${buttons}</div>`;
  }

  function passSearchAreaHtml() {
    if (passSearchLoading && passSearchResults === null) {
      return `
        <div class="empty" aria-live="polite">
          <p>Recherche en base de données…</p>
        </div>`;
    }

    if (passSearchError) {
      return `
        <div class="empty" role="alert">
          <p>${esc(passSearchError)}</p>
        </div>`;
    }

    if (passSearchResults === null) {
      const hint = passSearchQuery.length === 1
        ? 'Continuez votre saisie (au moins 2 caractères) pour rechercher dans la base de données.'
        : 'Saisissez votre référence (ex. HC-FE5SVB), votre nom, votre e-mail ou votre téléphone.';
      return `
        <div class="empty">
          <p>${hint}</p>
        </div>`;
    }

    const counts = passSearchCounts || computePassCounts(passSearchResults);
    const totalAll = counts.all || 0;
    if (!totalAll) {
      return `
        <div class="empty">
          <p>Aucune réservation trouvée pour « ${esc(passSearchQuery)} ».</p>
          <button class="btn btn--lime" type="button" data-book="open">Réserver un créneau ${icon('arrow-up-right')}</button>
        </div>`;
    }

    const filterBar = passFilterBarHtml();

    if (!passSearchResults.length) {
      const filterNames = {
        available: 'disponible',
        active: 'en cours',
        upcoming: 'à venir',
        past: 'passé',
        cancelled: 'annulé'
      };
      return `${filterBar}
        <div class="empty">
          <p>Aucun pass ${filterNames[passSearchFilter] || ''} pour « ${esc(passSearchQuery)} ».</p>
          <button class="btn btn--ghost" type="button" data-pass-filter="all">Voir tous les résultats (${totalAll})</button>
        </div>`;
    }

    const summaryText = passSearchTotal > passSearchResults.length
      ? `${passSearchResults.length} affichés sur ${passSearchTotal} résultat(s) · affinez votre recherche si besoin`
      : `${passSearchResults.length} réservation${passSearchResults.length > 1 ? 's' : ''} trouvée${passSearchResults.length > 1 ? 's' : ''}`;

    const rows = passSearchResults.map((pass) => {
      const state = passState(pass);
      const stateLabels = { active: 'Active', upcoming: 'À venir', past: 'Passé', cancelled: 'Annulée' };
      const isAvailable = state === 'active' || state === 'upcoming';
      return `
        <div class="pass-row pass-row--${state}${state === 'past' || state === 'cancelled' ? ' is-past' : ''}${isAvailable ? ' pass-row--clickable' : ''}" data-pass-id="${esc(pass.id)}" data-pass-state="${state}">
          ${icon('qr')}
          <div class="pass-row__text">
            <span class="pass-row__name">${esc(passSpaceLabel(pass.space))}</span>
            <span class="pass-row__meta">${shortDate(pass.date)} · ${prettySlot(pass.slot)}</span>
            <span class="pass-row__meta">${esc(pass.id)} · ${esc(pass.name)}${pass.persons > 1 ? ` · ${personLabel(pass.persons)}` : ''}</span>
          </div>
          <div class="pass-row__actions">
            <span class="pass-row__state">${stateLabels[state]}</span>
            ${isAvailable ? `<button class="pass-row__open" type="button" data-see="${esc(pass.id)}" aria-label="Afficher le pass ${esc(pass.id)}">${icon('arrow-up-right')}</button>` : ''}
          </div>
        </div>`;
    }).join('');

    return `${filterBar}
      <p class="pass-results__meta" aria-live="polite">${passSearchLoading ? 'Actualisation…' : summaryText}</p>
      <div class="pass-list">${rows}</div>`;
  }

  function passListHtml() {
    return `
      <h2 class="display modal__title" id="modal-title">Mes pass.</h2>
      <p class="modal__sub">Retrouvez votre pass depuis n'importe quel navigateur ou téléphone.</p>
      <label class="pass-search__label" for="pass-search-query">Référence, nom, e-mail ou téléphone</label>
      <form class="pass-search" data-pass-search>
        <input class="input" id="pass-search-query" name="query" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" value="${esc(passSearchQuery)}" placeholder="Ex. HC-FE5SVB, nom, e-mail ou tél." required autofocus>
        <button class="btn btn--lime" type="submit">Rechercher ${icon('arrow-right')}</button>
      </form>
      <div id="pass-search-area">${passSearchAreaHtml()}</div>
      <div class="modal__actions"><button class="btn btn--ghost" type="button" data-close>Fermer</button></div>`;
  }

  function renderPassSearchArea() {
    const area = $('#pass-search-area');
    if (area) {
      area.innerHTML = passSearchAreaHtml();
      return;
    }
    renderPassList();
  }

  const renderPassList = () => renderModal(kicker('QR', '', 'Vos réservations'), passListHtml(), focusPassSearchInput);
  const openPassList = () => {
    cancelPendingPassSearch();
    passSearchQuery = '';
    passSearchFilter = 'all';
    passSearchResults = null;
    passSearchAllResults = null;
    passSearchCounts = null;
    passSearchTotal = 0;
    passSearchError = '';
    openModal(kicker('QR', '', 'Vos réservations'), passListHtml(), focusPassSearchInput);
  };

  async function executePassSearch({ query, state = passSearchFilter, showButtonBusy = false } = {}) {
    const trimmed = typeof query === 'string' ? query.trim() : '';
    passSearchQuery = trimmed;
    passSearchFilter = state;

    if (trimmed.length < 2) {
      cancelPendingPassSearch();
      const msg = 'La recherche doit comporter au moins 2 caractères.';
      passSearchResults = null;
      passSearchAllResults = null;
      passSearchCounts = null;
      passSearchTotal = 0;
      passSearchError = msg;
      renderPassSearchArea();
      showToast(msg);
      return;
    }

    cancelPendingPassSearch();
    const requestId = ++passSearchRequestId;
    const controller = new AbortController();
    passSearchAbortController = controller;
    passSearchLoading = true;
    passSearchError = '';

    const submit = showButtonBusy ? $('.pass-search button[type="submit"]') : null;
    if (submit) {
      submit.disabled = true;
      submit.textContent = 'Recherche…';
    }
    renderPassSearchArea();

    try {
      const params = new URLSearchParams({ q: trimmed, state });
      const data = await apiRequest(`/api/reservations/lookup?${params}`, { signal: controller.signal });
      if (requestId !== passSearchRequestId || modal.hidden) return;
      const results = (data && Array.isArray(data.reservations)) ? data.reservations : [];
      syncPassRecords(results);
      passSearchResults = results;
      passSearchCounts = data.counts || computePassCounts(results);
      passSearchTotal = typeof data.total === 'number' ? data.total : results.length;
      if (state === 'all' && passSearchTotal <= results.length) {
        passSearchAllResults = results;
      } else if (state === 'all') {
        passSearchAllResults = null;
      }
      passSearchError = '';
      lastPassStatusCheck = Date.now();
    } catch (error) {
      if (error.name === 'AbortError' || requestId !== passSearchRequestId) return;
      const msg = error.status === 404
        ? 'Service de recherche introuvable sur le serveur actif (404). Redémarrez le serveur Node.js pour charger la mise à jour.'
        : (error.message || 'La recherche a échoué.');
      passSearchResults = null;
      passSearchAllResults = null;
      passSearchCounts = null;
      passSearchTotal = 0;
      passSearchError = msg;
      showToast(msg);
    } finally {
      if (requestId === passSearchRequestId) {
        passSearchLoading = false;
        if (passSearchAbortController === controller) passSearchAbortController = null;
        if (!modal.hidden) renderPassSearchArea();
      }
      if (submit && submit.isConnected) {
        submit.disabled = false;
        submit.innerHTML = `Rechercher ${icon('arrow-right')}`;
      }
    }
  }

  // Actions à l'intérieur de la fenêtre
  contentEl.addEventListener('input', (e) => {
    const input = e.target.closest('#pass-search-query');
    if (!input) return;
    const value = input.value.trim();
    passSearchQuery = value;
    passSearchFilter = 'all';
    passSearchError = '';

    if (value.length < 2) {
      cancelPendingPassSearch();
      passSearchResults = null;
      passSearchAllResults = null;
      passSearchCounts = null;
      passSearchTotal = 0;
      renderPassSearchArea();
      return;
    }

    window.clearTimeout(passSearchDebounceTimer);
    passSearchDebounceTimer = window.setTimeout(() => {
      executePassSearch({ query: value, state: 'all', showButtonBusy: false });
    }, 260);
  });

  contentEl.addEventListener('submit', (e) => {
    const searchForm = e.target.closest('[data-pass-search]');
    if (!searchForm) return;
    e.preventDefault();
    const query = new FormData(searchForm).get('query');
    executePassSearch({
      query: typeof query === 'string' ? query : '',
      state: passSearchFilter,
      showButtonBusy: true
    });
  });

  contentEl.addEventListener('click', async (e) => {
    const dateBtn = e.target.closest('.date-btn');
    if (dateBtn) {
      const pop = $('#date-pop');
      if (pop?.hidden) {
        setCalOpen(true);
        refreshBookingWindow().then(() => {
          if (!pop.hidden && !modal.hidden) renderCal();
        }).catch((error) => showToast(`Dates de réservation indisponibles : ${error.message}`));
      } else if (pop) {
        setCalOpen(false);
      }
      return;
    }

    const nav = e.target.closest('.date-pop__nav');
    if (nav && !nav.disabled) {
      calView = shiftMonth(calView, Number(nav.dataset.nav));
      renderCal();
      return;
    }

    const dayBtn = e.target.closest('[data-popday]');
    if (dayBtn && !dayBtn.disabled) {
      booking.date = dayBtn.dataset.popday;
      booking.slot = null;
      setCalOpen(false);
      $('#f-date-value').textContent = selectDate(booking.date);
      $('#f-date').focus();
      reloadSlots();
      return;
    }

    const filterBtn = e.target.closest('[data-pass-filter]');
    if (filterBtn) {
      const nextFilter = filterBtn.dataset.passFilter;
      if (!nextFilter || nextFilter === passSearchFilter) return;
      if (passSearchAllResults) {
        passSearchFilter = nextFilter;
        passSearchResults = passSearchAllResults.filter((pass) => matchesPassFilter(pass, nextFilter));
        passSearchTotal = passSearchResults.length;
        renderPassSearchArea();
      } else if (passSearchQuery.length >= 2) {
        executePassSearch({ query: passSearchQuery, state: nextFilter, showButtonBusy: false });
      }
      return;
    }

    const backPassList = e.target.closest('[data-back-pass-list]');
    if (backPassList) {
      renderPassList();
      refreshDisplayedPassStatuses(true);
      return;
    }

    const see = e.target.closest('[data-see]');
    const clickableRow = !see ? e.target.closest('.pass-row--clickable') : null;
    if (see || clickableRow) {
      const id = see ? see.dataset.see : clickableRow.dataset.passId;
      const pass = searchedPassesMap.get(id);
      if (!pass) return;
      const openBtn = see || clickableRow.querySelector('[data-see]');
      if (openBtn) openBtn.disabled = true;
      try {
        const freshPass = await fetchFreshPass(pass);
        lastPassStatusCheck = Date.now();
        if (modal.hidden) return;
        const state = passState(freshPass);
        if (state === 'cancelled' || state === 'past') {
          renderPassSearchArea();
          showToast(state === 'cancelled'
            ? 'Cette réservation a été annulée. Le pass n’est plus disponible.'
            : 'Le pass n’est plus disponible pour une réservation passée.');
          return;
        }
        renderModal(
          kicker('QR', '', 'Votre réservation'),
          passHtml(freshPass, { allowBack: true }),
          () => paintPassQr(freshPass)
        );
      } catch (error) {
        showToast(error.message || 'Impossible de vérifier le statut de la réservation.');
      } finally {
        if (openBtn && openBtn.isConnected) openBtn.disabled = false;
      }
      return;
    }

    const book = e.target.closest('[data-book]');
    if (book) {
      startBooking(book.dataset.book);
      return;
    }

    const download = e.target.closest('[data-download]');
    if (download) {
      const id = download.dataset.download;
      const pass = searchedPassesMap.get(id);
      if (!pass) return;
      const allowBack = Boolean(download.closest('.modal__actions')?.querySelector('[data-back-pass-list]'));
      download.disabled = true;
      try {
        await downloadPass(pass, { allowBack });
      } finally {
        if (download.isConnected) download.disabled = false;
      }
    }
  });

  // Ferme le calendrier dès qu'on clique en dehors du champ date
  document.addEventListener('click', (e) => {
    if (e.target.closest('.date-field')) return;
    const pop = $('#date-pop');
    if (pop && !pop.hidden) setCalOpen(false);
  });

  // Actions sur la page
  document.addEventListener('click', (e) => {
    if (e.target.closest('.modal')) return;
    const trigger = e.target.closest('[data-book], [data-open-pass]');
    if (!trigger) return;
    if (trigger.hasAttribute('data-open-pass')) openPassList();
    else startBooking(trigger.dataset.book);
  });

  /* ------------------------------------------------------------------
     Notification
  ------------------------------------------------------------------ */
  let toastTimer = null;

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3200);
  }

  /* ------------------------------------------------------------------
     Horloge de Brazzaville
  ------------------------------------------------------------------ */
  const clockDate = $('#clock-date');
  const clockTime = $('#clock-time');

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !modal.hidden) refreshDisplayedPassStatuses(true);
  });

  function tickClock() {
    const now = new Date();
    clockDate.textContent = capitalize(clockDateFmt.format(now));
    clockTime.textContent = clockTimeFmt.format(now);
    clockTime.dateTime = now.toISOString();
    const brazzavilleNow = nowInBrazzaville();
    const minuteKey = `${brazzavilleNow.date}|${brazzavilleNow.minutes}`;
    if (minuteKey !== lastBookingMinuteKey) {
      lastBookingMinuteKey = minuteKey;
      if (!modal.hidden && $('#slots')) refreshSlots();
    }
    checkAvailabilityInBackground(now.getTime());
    refreshLivePassStates();
    refreshDisplayedPassStatuses();
    setTimeout(tickClock, 1000 - (now.getMilliseconds() % 1000));
  }
  tickClock();

  /* ------------------------------------------------------------------
     Infos pratiques : accordéon
  ------------------------------------------------------------------ */
  $$('.acc__head').forEach((head) => {
    head.addEventListener('click', () => {
      const open = head.getAttribute('aria-expanded') === 'true';
      head.setAttribute('aria-expanded', String(!open));
      head.closest('.acc').classList.toggle('is-open', !open);
    });
  });
})();
