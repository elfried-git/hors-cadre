/* Hors Cadre — horloge locale, réservation en deux étapes, pass QR */
(function () {
  'use strict';

  /* ------------------------------------------------------------------
     Réglages
  ------------------------------------------------------------------ */
  const CONFIG = {
    timeZone: 'Africa/Brazzaville',
    storageKey: 'hors-cadre.passes.v1',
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
    const response = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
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
  const passSpaceLabel = (space) => space === 'open' ? 'Open Space' : spaceDetails(space).name;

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
     Pass enregistrés sur l'appareil
  ------------------------------------------------------------------ */
  let memoryPasses = [];

  function loadPasses() {
    try {
      const value = JSON.parse(localStorage.getItem(CONFIG.storageKey) || '[]');
      return Array.isArray(value) ? value : [];
    } catch (err) {
      return memoryPasses;
    }
  }

  function savePasses(list) {
    memoryPasses = list;
    try {
      localStorage.setItem(CONFIG.storageKey, JSON.stringify(list));
    } catch (err) {
      // Stockage indisponible (navigation privée) : conservation en mémoire seulement
    }
  }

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
    const passes = new Map(loadPasses().map((pass) => [pass.id, pass]));
    document.querySelectorAll('.pass-row[data-pass-id]').forEach((row) => {
      const pass = passes.get(row.dataset.passId);
      if (!pass) return;
      const state = passState(pass);
      if (state === row.dataset.passState) return;
      const previous = row.dataset.passState;
      row.classList.remove(`pass-row--${previous}`);
      row.classList.add(`pass-row--${state}`);
      row.classList.toggle('is-past', state === 'past' || state === 'cancelled');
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
    const pass = { ...result.reservation, cancelToken };
    savePasses(loadPasses().concat(pass));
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

  function passHtml(pass) {
    const state = passState(pass);
    const isAvailable = state === 'active' || state === 'upcoming';
    if (!isAvailable) {
      const reason = state === 'cancelled'
        ? 'Cette réservation a été annulée. Le pass d’accès n’est plus disponible.'
        : 'Ce créneau est passé. Le pass d’accès n’est plus disponible.';
      return `
        <h2 class="display modal__title" id="modal-title">Pass indisponible.</h2>
        <p class="modal__sub">${reason}</p>
        <div class="pass pass--unavailable">
          <dl class="pass__details">
            <div><dt>Espace</dt><dd>${passSpaceLabel(pass.space)}</dd></div>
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
          <button class="btn btn--ghost" type="button" data-close>Fermer</button>
        </div>`;
    }

    return `
      <h2 class="display modal__title" id="modal-title">Votre pass.</h2>
      <p class="modal__sub">Présentez ce code et votre pièce d'identité à l'équipe d'accueil.</p>
      <div class="pass">
        <div class="pass__qr"><canvas id="pass-qr" role="img" aria-label="QR code du pass ${esc(pass.id)}"></canvas></div>
        <dl class="pass__details">
          <div><dt>Espace</dt><dd>${passSpaceLabel(pass.space)}</dd></div>
          <div><dt>Tarif</dt><dd>${pass.price} FCFA</dd></div>
          <div><dt>Date</dt><dd>${longDate(pass.date)}</dd></div>
          <div><dt>Horaire</dt><dd>${prettySlot(pass.slot)}</dd></div>
          <div><dt>Personnes</dt><dd>${personLabel(pass.persons)}</dd></div>
          <div><dt>Nom</dt><dd>${esc(pass.name)}</dd></div>
          <div><dt>Pièce d'identité</dt><dd>${esc(pass.idType)} · ${esc(pass.idNumber)}</dd></div>
          <div><dt>Référence</dt><dd class="is-muted">${esc(pass.id)}</dd></div>
          ${pass.persons > 1 ? `<div class="is-wide"><dt>Participants</dt><dd>${pass.participants.map(esc).join(' · ')}</dd></div>` : ''}
        </dl>
      </div>
      <div class="modal__actions">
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

  async function downloadPass(pass) {
    const state = passState(pass);
    if (state === 'past' || state === 'cancelled') {
      showToast('Le pass n’est plus disponible pour une réservation passée ou annulée.');
      return;
    }
    try {
      await window.HorsCadrePass.download(pass);
    } catch (error) {
      showToast(error.message || 'Téléchargement impossible.');
    }
  }

  /* ------------------------------------------------------------------
     Mes pass
  ------------------------------------------------------------------ */
  function sortedPasses() {
    return loadPasses()
      .slice()
      .sort((a, b) => `${a.date} ${a.slot}`.localeCompare(`${b.date} ${b.slot}`));
  }

  let passSearchQuery = '';
  let passSearchSubmitted = false;

  function normalizePassSearch(value) {
    return String(value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('fr-FR')
      .trim();
  }

  function matchPass(pass, query) {
    if (!query) return true;
    const q = normalizePassSearch(query);
    const qNoDash = q.replace(/[\s-]+/g, '');
    const fields = [
      pass.id,
      (pass.id || '').replace(/[\s-]+/g, ''),
      pass.name,
      pass.email,
      pass.phone,
      pass.idNumber,
      ...(pass.participants || [])
    ];
    return fields.some((field) => {
      if (!field) return false;
      const val = normalizePassSearch(field);
      return val.includes(q) || (qNoDash.length >= 3 && val.includes(qNoDash));
    });
  }

  function passListHtml() {
    const allPasses = sortedPasses();
    const passes = passSearchSubmitted
      ? allPasses.filter((pass) => matchPass(pass, passSearchQuery))
      : allPasses;
    const intro = `
      <h2 class="display modal__title" id="modal-title">Mes pass.</h2>
      <p class="modal__sub">Retrouvez vos pass enregistrés ou recherchez par référence, nom ou e-mail.</p>
      <label class="pass-search__label" for="pass-search-query">Référence, nom, e-mail ou téléphone</label>
      <form class="pass-search" data-pass-search>
        <input class="input" id="pass-search-query" name="query" type="search" value="${esc(passSearchQuery)}" placeholder="Ex. HC-FE5SVB, nom ou e-mail" required>
        <button class="btn btn--lime" type="submit">Rechercher ${icon('arrow-right')}</button>
      </form>`;

    const rows = passes.map((pass) => {
      const state = passState(pass);
      const stateLabels = { active: 'Active', upcoming: 'À venir', past: 'Passé', cancelled: 'Annulée' };
      const isAvailable = state === 'active' || state === 'upcoming';
      return `
        <div class="pass-row pass-row--${state}${state === 'past' || state === 'cancelled' ? ' is-past' : ''}" data-pass-id="${esc(pass.id)}" data-pass-state="${state}">
          ${icon('qr')}
          <div class="pass-row__text">
            <span class="pass-row__name">${esc(passSpaceLabel(pass.space))}</span>
            <span class="pass-row__meta">${shortDate(pass.date)} · ${prettySlot(pass.slot)}</span>
            ${pass.persons > 1 ? `<span class="pass-row__meta">${personLabel(pass.persons)} · ${esc(pass.name)}</span>` : ''}
          </div>
          <div class="pass-row__actions">
            <span class="pass-row__state">${stateLabels[state]}</span>
            ${isAvailable ? `<button class="pass-row__open" type="button" data-see="${esc(pass.id)}" aria-label="Afficher le pass ${esc(pass.id)}">${icon('arrow-up-right')}</button>` : ''}
          </div>
        </div>`;
    }).join('');

    if (passSearchSubmitted && !passes.length) {
      return `${intro}
        <div class="empty">
          <p>Aucun pass trouvé pour « ${esc(passSearchQuery)} ».</p>
          <button class="btn btn--lime" type="button" data-book="open">Réserver un créneau ${icon('arrow-up-right')}</button>
        </div>`;
    }

    if (!passes.length) {
      return `${intro}
        <div class="empty">
          <p>Vous n'avez aucun pass enregistré sur cet appareil.</p>
          <button class="btn btn--lime" type="button" data-book="open">Réserver un créneau ${icon('arrow-up-right')}</button>
        </div>`;
    }

    return `${intro}
      <div class="pass-list">${rows}</div>
      <div class="modal__actions"><button class="btn btn--ghost" type="button" data-close>Fermer</button></div>`;
  }

  const renderPassList = () => renderModal(kicker('QR', '', 'Vos réservations'), passListHtml());
  const openPassList = () => {
    passSearchQuery = '';
    passSearchSubmitted = false;
    openModal(kicker('QR', '', 'Vos réservations'), passListHtml());
  };

  // Actions à l'intérieur de la fenêtre
  contentEl.addEventListener('submit', async (e) => {
    const searchForm = e.target.closest('[data-pass-search]');
    if (!searchForm) return;
    e.preventDefault();
    const query = new FormData(searchForm).get('query');
    passSearchQuery = typeof query === 'string' ? query.trim() : '';
    if (!passSearchQuery) {
      $('#pass-search-query').focus();
      return;
    }
    passSearchSubmitted = true;
    const submit = searchForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      let localPasses = loadPasses();

      // 1. Recherche distante sur le serveur (base de données PostgreSQL)
      try {
        const remoteResult = await apiRequest(`/api/reservations/lookup?q=${encodeURIComponent(passSearchQuery)}`);
        if (remoteResult && Array.isArray(remoteResult.reservations)) {
          const localMap = new Map(localPasses.map((p) => [p.id, p]));
          remoteResult.reservations.forEach((remotePass) => {
            if (localMap.has(remotePass.id)) {
              Object.assign(localMap.get(remotePass.id), remotePass);
            } else {
              localPasses.push(remotePass);
            }
          });
          savePasses(localPasses);
        }
      } catch (remoteError) {
        console.warn('Recherche distante indisponible :', remoteError);
      }

      // 2. Vérification de statut pour les pass avec token
      const matchesWithToken = localPasses.filter((pass) => matchPass(pass, passSearchQuery) && pass.cancelToken);
      if (matchesWithToken.length) {
        try {
          const result = await apiRequest('/api/reservations/status', {
            method: 'POST',
            body: JSON.stringify({ passes: matchesWithToken.map(({ id, cancelToken }) => ({ id, cancelToken })) })
          });
          if (result && Array.isArray(result.statuses)) {
            const statusMap = new Map(result.statuses.map(({ id, status }) => [id, status]));
            localPasses.forEach((pass) => {
              if (statusMap.has(pass.id)) pass.status = statusMap.get(pass.id);
            });
            savePasses(localPasses);
          }
        } catch (statusError) {
          console.warn('Vérification de statut indisponible :', statusError);
        }
      }

      renderPassList();
      $('#pass-search-query').focus();
    } catch (error) {
      showToast(error.message);
    } finally {
      if (submit.isConnected) submit.disabled = false;
    }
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

    const see = e.target.closest('[data-see]');
    if (see) {
      const pass = loadPasses().find((p) => p.id === see.dataset.see);
      if (pass) renderModal(kicker('QR', '', 'Votre réservation'), passHtml(pass), () => paintPassQr(pass));
      return;
    }

    const book = e.target.closest('[data-book]');
    if (book) {
      startBooking(book.dataset.book);
      return;
    }

    const download = e.target.closest('[data-download]');
    if (download) {
      const pass = loadPasses().find((p) => p.id === download.dataset.download);
      if (pass) downloadPass(pass);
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
