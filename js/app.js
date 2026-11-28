/* Hors Cadre — horloge locale, réservation en deux étapes, pass QR */
(function () {
  'use strict';

  /* ------------------------------------------------------------------
     Réglages
  ------------------------------------------------------------------ */
  const CONFIG = {
    timeZone: 'Africa/Brazzaville',
    storageKey: 'hors-cadre.passes.v1',
    // Nombre de jours d'ouverture proposés dans le sélecteur de date
    daysAhead: 21,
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

  function nowInBrazzaville() {
    const parts = {};
    nowPartsFmt.formatToParts(new Date()).forEach(({ type, value }) => { parts[type] = value; });
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: Number(parts.hour) * 60 + Number(parts.minute)
    };
  }

  // Jours d'ouverture à venir (lundi à samedi)
  function openDays() {
    const days = [];
    let day = nowInBrazzaville().date;
    while (days.length < CONFIG.daysAhead) {
      if (weekday(day) >= 1 && weekday(day) <= 6) days.push(day);
      day = addDays(day, 1);
    }
    return days;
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

  async function fetchAvailability(space, from, to) {
    for (const date of openDays().filter((day) => day >= from && day <= to)) {
      loadedAvailability.delete(availabilityKey(space, date));
    }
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
    if (date === now.date && startOf(slot) <= now.minutes) return 'past';
    if (!loadedAvailability.has(availabilityKey(space, date))) return 'unavailable';
    const state = sharedSlotStates.get(`${space}|${date}|${slot}`);
    if (state && state.source === 'blocked') return 'blocked';
    if (space === 'open' && state && state.count >= CONFIG.openCapacity) return 'taken';
    if (space !== 'open' && state && state.source === 'reservation') return 'taken';
    return 'free';
  }

  /* ------------------------------------------------------------------
     Fenêtre modale
  ------------------------------------------------------------------ */
  const modal = $('#modal');
  const dialog = $('.modal__dialog', modal);
  const kickerEl = $('.modal__kicker', modal);
  const contentEl = $('.modal__content', modal);
  let lastFocus = null;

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
    const days = openDays();
    booking = { space, persons: 1, date: days[0], slot: null };
    try {
      await fetchAvailability(space, days[0], days[days.length - 1]);
    } catch (error) {
      showToast(`Disponibilités indisponibles : ${error.message}`);
      return;
    }
    booking.date = days.find((day) => slotsFor(day).some((slot) => slotStatus(day, space, slot) === 'free')) || days[0];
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
      const free = status === 'free';
      const selected = booking.slot === slot;
      const note = free
        ? selected ? 'Sélectionné' : 'Disponible'
        : status === 'past' ? 'Passé' : status === 'unavailable' || status === 'blocked' ? 'Indisponible' : 'Complet';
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
            ${Object.entries(CONFIG.spaces).map(([key, space]) => `<option value="${key}"${key === booking.space ? ' selected' : ''}>${space.name}</option>`).join('')}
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

  function refreshSlots() {
    $('#slots').innerHTML = slotsHtml();
    $('#btn-continue').disabled = !booking.slot || slotStatus(booking.date, booking.space, booking.slot) !== 'free';
  }

  async function reloadSlots() {
    const currentBooking = booking;
    const requestedSpace = booking.space;
    const requestedDate = booking.date;
    $('#btn-continue').disabled = true;
    $('#slots').innerHTML = '<p class="form-grid__note">Vérification des disponibilités…</p>';
    try {
      await fetchAvailability(requestedSpace, requestedDate, requestedDate);
      if (booking === currentBooking && booking.space === requestedSpace && booking.date === requestedDate && !modal.hidden) refreshSlots();
    } catch (error) {
      if (booking === currentBooking && booking.space === requestedSpace && booking.date === requestedDate && !modal.hidden) {
        refreshSlots();
        showToast(`Disponibilités indisponibles : ${error.message}`);
      }
    }
  }

  /* ------------------------------------------------------------------
     Calendrier du champ Date
  ------------------------------------------------------------------ */
  let calView = null; // mois affiché, au format « AAAA-MM »

  function calendarMonthBounds() {
    return {
      min: monthKey(nowInBrazzaville().date),
      max: monthKey(openDays().slice(-1)[0])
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
      // S'assure que le calendrier est entièrement visible dans la fenêtre
      pop.scrollIntoView({ block: 'nearest' });
    } else {
      pop.hidden = true;
    }
    btn.setAttribute('aria-expanded', String(openState));
  }

  function wireSlotStep() {
    $('#f-persons').addEventListener('change', (e) => {
      booking.persons = Number(e.target.value);
      $('#tarif').innerHTML = priceHtml();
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
    const space = spaceDetails(pass.space);
    return `
      <h2 class="display modal__title" id="modal-title">Votre pass.</h2>
      <p class="modal__sub">Présentez ce code et votre pièce d'identité à l'équipe d'accueil.</p>
      <div class="pass">
        <div class="pass__qr"><canvas id="pass-qr" role="img" aria-label="QR code du pass ${esc(pass.id)}"></canvas></div>
        <dl class="pass__details">
          <div><dt>Espace</dt><dd>${space.name} · ${space.type}</dd></div>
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

  /* ------------------------------------------------------------------
     Pass : image téléchargeable
  ------------------------------------------------------------------ */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function asterisk(ctx, cx, cy, r) {
    ctx.beginPath();
    [0, 60, 120].forEach((deg) => {
      const rad = (deg * Math.PI) / 180;
      ctx.moveTo(cx - r * Math.sin(rad), cy - r * Math.cos(rad));
      ctx.lineTo(cx + r * Math.sin(rad), cy + r * Math.cos(rad));
    });
    ctx.stroke();
  }

  function fitText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let trimmed = text;
    while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) trimmed = trimmed.slice(0, -1);
    return `${trimmed}…`;
  }

  function wrapText(ctx, text, maxWidth) {
    const lines = [];
    let line = '';
    text.split(' ').forEach((word) => {
      const candidate = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    });
    if (line) lines.push(line);
    return lines;
  }

  async function downloadPass(pass) {
    const display = 'Anton, "Arial Narrow", Impact, sans-serif';
    const mono = '"JetBrains Mono", Consolas, monospace';
    const sans = '"Segoe UI", system-ui, sans-serif';

    // Attendre les polices pour une image fidèle à l'écran
    if (document.fonts && document.fonts.load) {
      try {
        await Promise.all([
          document.fonts.load(`150px ${display}`),
          document.fonts.load(`500 20px ${mono}`),
          document.fonts.load(`600 32px ${sans}`)
        ]);
      } catch (err) {
        // Polices indisponibles : les substituts système sont utilisés
      }
    }

    const W = 1080;
    const H = 1740;
    const M = 80;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#1d1d1b';
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';

    // Logo
    ctx.save();
    ctx.translate(M + 44, 104);
    ctx.rotate((-8 * Math.PI) / 180);
    ctx.fillStyle = '#d4f224';
    roundRect(ctx, -44, -44, 88, 88, 16);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#1c1c1a';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    asterisk(ctx, M + 44, 104, 22);
    ctx.fillStyle = '#fff';
    ctx.font = `54px ${display}`;
    ctx.fillText('HORS CADRE', M + 112, 118);
    ctx.fillStyle = '#d4f224';
    ctx.font = `500 20px ${mono}`;
    ctx.fillText('C O W O R K I N G', M + 114, 150);

    // Titre
    ctx.font = `150px ${display}`;
    ctx.fillStyle = '#d4f224';
    ctx.fillText('VOTRE PASS.', M, 362);

    // QR
    const S = 560;
    const qx = (W - S) / 2;
    const qy = 420;
    ctx.fillStyle = '#fff';
    roundRect(ctx, qx, qy, S, S, 28);
    ctx.fill();
    const qr = buildQr(passPayload(pass));
    const inner = S - 64;
    const module = Math.floor(inner / (qr.count + 8));
    ctx.fillStyle = '#111';
    paintModules(ctx, qr, module, qx + 32 + Math.floor((inner - module * (qr.count + 8)) / 2) + module * 4, qy + 32 + Math.floor((inner - module * (qr.count + 8)) / 2) + module * 4);

    // Détails
    const space = spaceDetails(pass.space);
    const rows = [
      ['Espace', `${space.name} · ${space.type}`],
      ['Date', longDate(pass.date)],
      ['Horaire', prettySlot(pass.slot)],
      ['Personnes', personLabel(pass.persons)],
      ['Nom', pass.name],
      ["Pièce d'identité", `${pass.idType} · ${pass.idNumber}`],
      ['Tarif', `${pass.price} FCFA`],
      ['Référence', pass.id]
    ];
    if (pass.persons > 1) rows.splice(5, 0, ['Participants', pass.participants.join(' · ')]);

    let y = qy + S + 52;
    const panelX = M;
    const panelW = W - 2 * M;
    const rowH = 62;
    const panelH = rows.length * rowH + 32;

    ctx.fillStyle = '#181816';
    roundRect(ctx, panelX, y, panelW, panelH, 18);
    ctx.fill();
    ctx.strokeStyle = '#4a4a43';
    ctx.lineWidth = 2;
    roundRect(ctx, panelX, y, panelW, panelH, 18);
    ctx.stroke();
    ctx.fillStyle = '#d4f224';
    ctx.fillRect(panelX, y + 18, 6, panelH - 36);

    y += 16;
    const valueMaxWidth = panelW - 320;
    rows.forEach(([label, value], index) => {
      const rowY = y + 16 + index * rowH;
      ctx.font = `500 20px ${mono}`;
      ctx.fillStyle = '#d4f224';
      ctx.fillText(label.toUpperCase(), panelX + 30, rowY);
      ctx.font = `600 32px ${sans}`;
      ctx.fillStyle = '#fff';
      ctx.fillText(fitText(ctx, value, valueMaxWidth), panelX + 300, rowY);
      if (index < rows.length - 1) {
        ctx.strokeStyle = '#383833';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(panelX + 30, rowY + 28);
        ctx.lineTo(panelX + panelW - 30, rowY + 28);
        ctx.stroke();
      }
    });

    // Note
    y += panelH + 24;
    ctx.font = `26px ${sans}`;
    ctx.fillStyle = '#b9b9b0';
    wrapText(ctx, "Présentez ce QR code et votre pièce d'identité à l'équipe d'accueil.", W - 2 * M).forEach((line) => {
      ctx.fillText(line, M, y);
      y += 36;
    });

    canvas.toBlob((blob) => {
      if (!blob) {
        showToast('Téléchargement impossible.');
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `hors-cadre-pass-${pass.id}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, 'image/png');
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

  function passListHtml() {
    const query = normalizePassSearch(passSearchQuery);
    const passes = passSearchSubmitted
      ? sortedPasses().filter((pass) => [pass.id, pass.name, ...(pass.participants || [])]
        .some((value) => normalizePassSearch(value).includes(query)))
      : [];
    const intro = `
      <h2 class="display modal__title" id="modal-title">Mes pass.</h2>
      <p class="modal__sub">Recherchez un pass enregistré sur cet appareil.</p>
      <label class="pass-search__label" for="pass-search-query">Référence ou nom du titulaire</label>
      <form class="pass-search" data-pass-search>
        <input class="input" id="pass-search-query" name="query" type="search" value="${esc(passSearchQuery)}" placeholder="Référence ou nom" required>
        <button class="btn btn--lime" type="submit">Rechercher ${icon('arrow-right')}</button>
      </form>`;

    const rows = passes.map((pass) => {
      const state = passState(pass);
      const stateLabels = { active: 'Active', upcoming: 'À venir', past: 'Passé', cancelled: 'Annulée' };
      return `
        <div class="pass-row pass-row--${state}${state === 'past' || state === 'cancelled' ? ' is-past' : ''}">
          ${icon('qr')}
          <div class="pass-row__text">
            <span class="pass-row__name">${esc(spaceDetails(pass.space).name)}</span>
            <span class="pass-row__meta">${shortDate(pass.date)} · ${prettySlot(pass.slot)}</span>
            ${pass.persons > 1 ? `<span class="pass-row__meta">${personLabel(pass.persons)} · ${esc(pass.name)}</span>` : ''}
          </div>
          <div class="pass-row__actions">
            <span class="pass-row__state">${stateLabels[state]}</span>
            ${state === 'active' || state === 'upcoming' ? `<button class="btn-link" type="button" data-cancel="${esc(pass.id)}">Annuler</button>` : ''}
            <button class="pass-row__open" type="button" data-see="${esc(pass.id)}" aria-label="Afficher le pass ${esc(pass.id)}">${icon('arrow-up-right')}</button>
          </div>
        </div>`;
    }).join('');

    if (!passSearchSubmitted) {
      return `${intro}
        <div class="empty"><p>Saisissez la référence ou le nom du titulaire pour rechercher un pass.</p></div>`;
    }

    if (!passes.length) {
      return `${intro}
        <div class="empty">
          <p>Aucun pass trouvé pour « ${esc(passSearchQuery)} ».</p>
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
      const localPasses = loadPasses();
      const matches = localPasses.filter((pass) => [pass.id, pass.name, ...(pass.participants || [])]
        .some((value) => normalizePassSearch(value).includes(normalizePassSearch(passSearchQuery))));
      for (let index = 0; index < matches.length; index += 100) {
        const batch = matches.slice(index, index + 100);
        if (batch.some((pass) => !pass.cancelToken)) {
          throw new Error('Impossible de vérifier le statut d’un pass enregistré. Contactez l’équipe d’accueil.');
        }
        const result = await apiRequest('/api/reservations/status', {
          method: 'POST',
          body: JSON.stringify({ passes: batch.map(({ id, cancelToken }) => ({ id, cancelToken })) })
        });
        const statuses = new Map(result.statuses.map(({ id, status }) => [id, status]));
        if (batch.some((pass) => !statuses.has(pass.id))) {
          throw new Error('Impossible de vérifier le statut d’un pass enregistré. Contactez l’équipe d’accueil.');
        }
        batch.forEach((pass) => { pass.status = statuses.get(pass.id); });
      }
      savePasses(localPasses);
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
      if (pop) setCalOpen(pop.hidden);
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

    const cancel = e.target.closest('[data-cancel]');
    if (cancel) {
      const confirm = `<button class="btn-link" type="button" data-confirm-cancel="${esc(cancel.dataset.cancel)}">Oui</button>`;
      cancel.closest('.pass-row__actions').innerHTML = `<span class="pass-row__confirm">Annuler ce pass ?</span>${confirm}<button class="btn-link" type="button" data-keep>Non</button>`;
      return;
    }

    if (e.target.closest('[data-keep]')) {
      renderPassList();
      return;
    }

    const confirmed = e.target.closest('[data-confirm-cancel]');
    if (confirmed) {
      const pass = loadPasses().find((item) => item.id === confirmed.dataset.confirmCancel);
      if (!pass || !pass.cancelToken) {
        showToast('Impossible de vérifier ce pass. Contactez l’équipe d’accueil.');
        return;
      }
      confirmed.disabled = true;
      try {
        await apiRequest(`/api/reservations/${encodeURIComponent(pass.id)}`, {
          method: 'DELETE',
          body: JSON.stringify({ cancelToken: pass.cancelToken })
        });
        savePasses(loadPasses().filter((item) => item.id !== pass.id));
        const slotKey = `${pass.space}|${pass.date}|${pass.slot}`;
        const state = sharedSlotStates.get(slotKey);
        if (pass.space === 'open' && state && state.count > 1) {
          sharedSlotStates.set(slotKey, { ...state, count: state.count - 1 });
        } else {
          sharedSlotStates.delete(slotKey);
        }
        renderPassList();
        showToast('Pass annulé, créneau libéré.');
      } catch (error) {
        showToast(error.message);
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
