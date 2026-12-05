'use strict';

require('dotenv').config();

const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const { Pool } = require('pg');
const PDFDocument = require('pdfkit');
const { verifyPassword } = require('./js/admin-password');

const app = express();
const port = Number(process.env.PORT || 5501);
const isProduction = process.env.NODE_ENV === 'production';
const sessionCookie = 'hc_admin_session';
const sessionDuration = 2 * 60 * 60 * 1000;
const adminIdleDuration = 15 * 60 * 1000;
const adminCancellationWindow = 30 * 60 * 1000;
const loginAttempts = new Map();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
const root = __dirname;
const spaces = {
  box1: { name: 'Box1', price: 5000 },
  box2: { name: 'Box2', price: 5000 },
  box3: { name: 'Box3', price: 5000 },
  open: { name: 'Open', price: 2000 }
};
const openCapacity = 5;
const idAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const slots = {
  weekday: ['08:30-10:30', '10:30-12:30', '12:30-14:30', '14:50-16:50'],
  saturday: ['09:00-11:00', '11:00-13:00', '14:00-16:00']
};

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be configured.');
if (!process.env.ADMIN_PASSWORD_HASH || !/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(process.env.ADMIN_PASSWORD_HASH)) {
  throw new Error('ADMIN_PASSWORD_HASH must be a valid scrypt hash. Run npm run hash-admin-password.');
}
if (!process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_SESSION_SECRET.length < 32) {
  throw new Error('ADMIN_SESSION_SECRET must contain at least 32 characters.');
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
  });
  if (isProduction) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
app.use(express.json({ limit: '32kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function withinBookingWindow(date) {
  const firstDay = nowInBrazzaville().date;
  const cursor = new Date(`${firstDay}T00:00:00Z`);
  let openDays = 0;
  while (cursor.toISOString().slice(0, 10) <= date && openDays <= 21) {
    const weekday = cursor.getUTCDay();
    if (weekday >= 1 && weekday <= 6) openDays += 1;
    if (cursor.toISOString().slice(0, 10) === date) return openDays <= 21;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return false;
}

async function participantBookingWindow(db = pool) {
  const today = nowInBrazzaville().date;
  const currentMonthStart = `${today.slice(0, 7)}-01`;
  const nextMonthStartDate = new Date(`${currentMonthStart}T00:00:00Z`);
  nextMonthStartDate.setUTCMonth(nextMonthStartDate.getUTCMonth() + 1);
  const nextMonthStart = nextMonthStartDate.toISOString().slice(0, 10);
  const currentMonthEndDate = new Date(`${nextMonthStart}T00:00:00Z`);
  currentMonthEndDate.setUTCDate(currentMonthEndDate.getUTCDate() - 1);
  const currentMonthEnd = currentMonthEndDate.toISOString().slice(0, 10);
  const nextMonthEndDate = new Date(`${nextMonthStart}T00:00:00Z`);
  nextMonthEndDate.setUTCMonth(nextMonthEndDate.getUTCMonth() + 1);
  nextMonthEndDate.setUTCDate(nextMonthEndDate.getUTCDate() - 1);
  const nextMonthEnd = nextMonthEndDate.toISOString().slice(0, 10);
  const result = await db.query(
    `WITH slot_states AS (
       SELECT reservation_date, slot, SUM(persons)::int AS booked, FALSE AS blocked, FALSE AS reopened
       FROM reservations
       WHERE space = 'open' AND status = 'active' AND reservation_date BETWEEN $1 AND $2
       GROUP BY reservation_date, slot
       UNION ALL
       SELECT reservation_date, slot, 0 AS booked, TRUE AS blocked, FALSE AS reopened
       FROM blocked_slots WHERE space = 'open' AND reservation_date BETWEEN $1 AND $2
       UNION ALL
       SELECT reservation_date, slot, 0 AS booked, FALSE AS blocked, TRUE AS reopened
       FROM reopened_slots WHERE space = 'open' AND reservation_date BETWEEN $1 AND $2
     )
     SELECT to_char(reservation_date, 'YYYY-MM-DD') AS date, slot,
       SUM(booked)::int AS booked, BOOL_OR(blocked) AS blocked, BOOL_OR(reopened) AS reopened
     FROM slot_states GROUP BY reservation_date, slot`,
    [currentMonthStart, currentMonthEnd]
  );
  const states = new Map(result.rows.map((row) => [`${row.date}|${row.slot}`, row]));
  let remainingPlaces = 0;
  for (let cursor = new Date(`${today}T00:00:00Z`);
    cursor.toISOString().slice(0, 10) <= currentMonthEnd;
    cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = cursor.toISOString().slice(0, 10);
    for (const slot of allowedSlots(date)) {
      if (isSlotPast(date, slot)) continue;
      const state = states.get(`${date}|${slot}`);
      if (state?.blocked || (isSlotInProgress(date, slot) && !state?.reopened)) continue;
      remainingPlaces += Math.max(0, openCapacity - (state?.booked || 0));
    }
  }
  const nextMonthAllowed = remainingPlaces === 0;
  return {
    today,
    currentMonthStart,
    currentMonthEnd,
    nextMonthStart,
    nextMonthEnd,
    nextMonthAllowed,
    maxDate: nextMonthAllowed ? nextMonthEnd : currentMonthEnd
  };
}

function isParticipantDateAllowed(date, window) {
  return date >= window.today &&
    (date <= window.currentMonthEnd ||
      (window.nextMonthAllowed && date >= window.nextMonthStart && date <= window.nextMonthEnd));
}

async function lockCurrentMonthOpenCapacity(client, date, space) {
  const currentMonth = nowInBrazzaville().date.slice(0, 7);
  if (space === 'open' && date.slice(0, 7) === currentMonth) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`open-booking-window|${currentMonth}`]);
  }
}

function allowedSlots(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? [] : day === 6 ? slots.saturday : slots.weekday;
}

function nowInBrazzaville() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Brazzaville',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date()).reduce((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function isFutureSlot(date, slot) {
  const now = nowInBrazzaville();
  const start = slot.split('-')[0].split(':').map(Number);
  return date > now.date || (date === now.date && start[0] * 60 + start[1] > now.minutes);
}

function isSlotPast(date, slot) {
  const now = nowInBrazzaville();
  const end = slot.split('-')[1].split(':').map(Number);
  return date < now.date || (date === now.date && end[0] * 60 + end[1] <= now.minutes);
}

function isSlotInProgress(date, slot) {
  const now = nowInBrazzaville();
  if (date !== now.date) return false;
  const [startTime, endTime] = slot.split('-');
  const toMinutes = (time) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  return toMinutes(startTime) <= now.minutes && toMinutes(endTime) > now.minutes;
}

function isWithinOpenSlotCapacity(reservationCount) {
  return reservationCount < openCapacity;
}

function newPassId() {
  const bytes = crypto.randomBytes(6);
  return `HC-${Array.from(bytes, (byte) => idAlphabet[byte % idAlphabet.length]).join('')}`;
}

function isValidSameOrigin(origin, host) {
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function sameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin || !isValidSameOrigin(origin, req.get('host'))) {
    return res.status(403).json({ error: 'Origine de la requête refusée.' });
  }
  return next();
}

function sameOriginIfPresent(req, res, next) {
  const origin = req.get('origin');
  if (origin && !isValidSameOrigin(origin, req.get('host'))) {
    return res.status(403).json({ error: 'Origine de la requête refusée.' });
  }
  return next();
}

function sign(value) {
  return crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET).update(value).digest('base64url');
}

function makeSessionCookie(exp = Date.now() + sessionDuration) {
  const payload = Buffer.from(JSON.stringify({ exp, lastSeen: Date.now() })).toString('base64url');
  const value = `${payload}.${sign(payload)}`;
  return `${sessionCookie}=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${sessionDuration / 1000}${isProduction ? '; Secure' : ''}`;
}

function clearSessionCookie() {
  return `${sessionCookie}=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0${isProduction ? '; Secure' : ''}`;
}

function getAdminSession(req) {
  const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${sessionCookie}=`));
  if (!cookie) return null;
  const value = cookie.slice(sessionCookie.length + 1);
  const separator = value.lastIndexOf('.');
  if (separator < 1) return null;
  const payload = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  const expected = sign(payload);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(providedBuffer, expectedBuffer)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!Number.isFinite(session.exp) || !Number.isFinite(session.lastSeen)) return null;
    if (session.exp <= Date.now() || session.lastSeen + adminIdleDuration <= Date.now()) return null;
    return session;
  } catch {
    return null;
  }
}

function hasValidSession(req) {
  return getAdminSession(req) !== null;
}

function requireAdmin(req, res, next) {
  const session = getAdminSession(req);
  if (!session) return res.status(401).json({ error: 'Connexion administrateur requise.' });
  res.setHeader('Set-Cookie', makeSessionCookie(session.exp));
  return next();
}

function rateLimitLogin(req, res, next) {
  const now = Date.now();
  const key = req.ip;
  const current = loginAttempts.get(key);
  if (current && current.until <= now) loginAttempts.delete(key);
  const attempts = loginAttempts.get(key);
  if (attempts && attempts.count >= 5) {
    return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
  }
  return next();
}

function comparePassword(candidate) {
  return verifyPassword(candidate, process.env.ADMIN_PASSWORD_HASH);
}

function parseReservation(row) {
  return {
    id: row.id,
    space: row.space,
    date: row.date,
    slot: row.slot,
    persons: row.persons,
    price: row.price,
    name: row.name,
    email: row.email,
    phone: row.phone,
    idType: row.id_type,
    idNumber: row.id_number,
    participants: row.participants,
    status: row.status,
    createdAt: row.created_at
  };
}

function startupErrorMessage(error) {
  const causes = Array.isArray(error.errors) ? error.errors : [error.cause || error];
  const details = causes.map((cause) => {
    const location = [cause.address, cause.port].filter(Boolean).join(':');
    return [cause.code, cause.syscall, location].filter(Boolean).join(' ');
  }).filter(Boolean);
  const summary = error.message || error.code || error.name || 'Erreur inconnue';
  return details.length ? `${summary} (${[...new Set(details)].join('; ')})` : summary;
}

app.get('/api/booking-window', async (req, res, next) => {
  try {
    return res.json(await participantBookingWindow());
  } catch (error) {
    return next(error);
  }
});

app.get('/api/availability', async (req, res, next) => {
  const { space, from, to } = req.query;
  if (!spaces[space] || !validDate(from) || !validDate(to) || from > to) {
    return res.status(400).json({ error: 'Filtres de disponibilités invalides.' });
  }
  if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 62 * 86400000) {
    return res.status(400).json({ error: 'La période demandée est trop longue.' });
  }
  try {
    const window = await participantBookingWindow();
    if (from < window.today || to > window.maxDate ||
        (!window.nextMonthAllowed && to > window.currentMonthEnd)) {
      return res.status(400).json({ error: 'Les disponibilités sont consultables pour le mois en cours; le mois suivant s’ouvre lorsque les places Open sont toutes réservées.' });
    }
    const result = await pool.query(
      `WITH slot_states AS (
         SELECT to_char(reservation_date, 'YYYY-MM-DD') AS date, slot,
           CASE WHEN $1 = 'open' THEN SUM(persons)::int ELSE COUNT(*)::int END AS count,
           'reservation' AS source
         FROM reservations
         WHERE space = $1 AND status = 'active' AND reservation_date BETWEEN $2 AND $3
         GROUP BY reservation_date, slot
         UNION ALL
         SELECT to_char(reservation_date, 'YYYY-MM-DD') AS date, slot, 0::int AS count, 'blocked' AS source
         FROM blocked_slots
         WHERE space = $1 AND reservation_date BETWEEN $2 AND $3
         UNION ALL
         SELECT to_char(reservation_date, 'YYYY-MM-DD') AS date, slot, 0::int AS count, 'reopened' AS source
         FROM reopened_slots
         WHERE space = $1 AND reservation_date BETWEEN $2 AND $3
       )
       SELECT date, slot, SUM(count)::int AS count,
         BOOL_OR(source = 'blocked') AS blocked,
         BOOL_OR(source = 'reopened') AS reopened,
         CASE WHEN BOOL_OR(source = 'blocked') THEN 'blocked'
              WHEN BOOL_OR(source = 'reservation') THEN 'reservation'
              ELSE 'reopened' END AS source
       FROM slot_states
       GROUP BY date, slot`,
      [space, from, to]
    );
    return res.json({ taken: result.rows });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/reservations', sameOrigin, async (req, res, next) => {
  const data = req.body;
  const { id, space, date, slot, persons, name, email, phone, idType, idNumber, participants, cancelToken } = data || {};
  const allowedPersons = [1, 3, 4, 5];
  if (!spaces[space] || !validDate(date) ||
      !allowedSlots(date).includes(slot) ||
      (!isFutureSlot(date, slot) && !(space === 'open' && isSlotInProgress(date, slot)))) {
    return res.status(400).json({ error: 'Espace, date ou horaire invalide.' });
  }
  if (!allowedPersons.includes(persons) || !Array.isArray(participants) || participants.length !== persons ||
      participants.some((person) => typeof person !== 'string' || person.trim().length < 3 || person.trim().length > 120)) {
    return res.status(400).json({ error: 'La liste des participants est invalide.' });
  }
  if (typeof name !== 'string' || name.trim().length < 3 || name.trim().length > 120 ||
      typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim()) ||
      typeof phone !== 'string' || phone.length > 40 || !/^\+?[0-9][0-9\s.-]{7,}$/.test(phone.trim()) ||
      typeof idType !== 'string' || !["Carte nationale d'identité", 'Passeport', 'Permis de conduire'].includes(idType) ||
      typeof idNumber !== 'string' || idNumber.trim().length < 3 || idNumber.trim().length > 80 ||
      typeof cancelToken !== 'string' || !/^[a-f0-9]{64}$/.test(cancelToken)) {
    return res.status(400).json({ error: 'Les informations personnelles fournies sont invalides.' });
  }
  if (typeof id !== 'string' || !/^HC-[A-Z2-9]{6}$/.test(id)) {
    return res.status(400).json({ error: 'Référence de réservation invalide.' });
  }

  try {
    const client = await pool.connect();
    let result;
    try {
      await client.query('BEGIN');
      const currentMonth = nowInBrazzaville().date.slice(0, 7);
      if (space === 'open' || date.slice(0, 7) !== currentMonth) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`open-booking-window|${currentMonth}`]);
      }
      const bookingWindow = await participantBookingWindow(client);
      if (!isParticipantDateAllowed(date, bookingWindow)) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Les réservations sont limitées au mois en cours (${bookingWindow.currentMonthStart.slice(0, 7)}). Le mois suivant s’ouvre uniquement lorsque toutes les places Open restantes sont réservées.`
        });
      }
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${date}|${space === 'open' ? 'open' : space}|${slot}`]);
      if (!isFutureSlot(date, slot)) {
        const reopened = await client.query(
          'SELECT 1 FROM reopened_slots WHERE reservation_date = $1 AND space = $2 AND slot = $3',
          [date, space, slot]
        );
        if (!reopened.rowCount || !isSlotInProgress(date, slot)) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'Ce créneau Open en cours n’est pas ouvert aux réservations.' });
        }
      }
      const blocked = await client.query(
        'SELECT 1 FROM blocked_slots WHERE reservation_date = $1 AND space = $2 AND slot = $3',
        [date, space, slot]
      );
      if (blocked.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Ce créneau est bloqué par l’équipe. Choisissez-en un autre.' });
      }
      if (space === 'open') {
        const count = await client.query(
          "SELECT COALESCE(SUM(persons), 0)::int AS total FROM reservations WHERE reservation_date = $1 AND space = 'open' AND slot = $2 AND status = 'active'",
          [date, slot]
        );
        if (count.rows[0].total + persons > openCapacity) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'Il ne reste pas assez de places sur ce créneau Open pour ce groupe.' });
        }
      }
      result = await client.query(
      `INSERT INTO reservations
       (id, space, reservation_date, slot, persons, price, name, email, phone, id_type, id_number, participants, cancel_token_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
       RETURNING id, space, to_char(reservation_date, 'YYYY-MM-DD') AS date, slot, persons, price,
         name, email, phone, id_type, id_number, participants, status, created_at`,
      [
        id, space, date, slot, persons, spaces[space].price * persons,
        name.trim(), email.trim(), phone.trim(), idType, idNumber.trim(),
        JSON.stringify(participants.map((person) => person.trim())),
        crypto.createHash('sha256').update(cancelToken).digest('hex')
      ]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return res.status(201).json({ reservation: parseReservation(result.rows[0]) });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Ce créneau vient d’être réservé. Choisissez-en un autre.' });
    return next(error);
  }
});

app.post('/api/reservations/status', sameOrigin, async (req, res, next) => {
  const passes = req.body && req.body.passes;
  if (!Array.isArray(passes) || passes.length < 1 || passes.length > 100 ||
      passes.some((pass) => !pass || typeof pass.id !== 'string' || !/^HC-[A-Z2-9]{6}$/.test(pass.id) ||
        typeof pass.cancelToken !== 'string' || !/^[a-f0-9]{64}$/.test(pass.cancelToken))) {
    return res.status(400).json({ error: 'Liste de pass invalide.' });
  }
  const params = [];
  const values = passes.map((pass) => {
    params.push(pass.id, crypto.createHash('sha256').update(pass.cancelToken).digest('hex'));
    const index = params.length;
    return `($${index - 1}, $${index})`;
  });
  try {
    const result = await pool.query(
      `SELECT id, status FROM reservations WHERE (id, cancel_token_hash) IN (${values.join(', ')})`,
      params
    );
    return res.json({ statuses: result.rows });
  } catch (error) {
    return next(error);
  }
});

const accentSource = 'àáâãäåçèéêëìíîïñòóôõöùúûüýÿÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ';
const accentTarget = 'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY';

function normalizeLookupText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function escapeSqlLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

function sqlNormalize(column) {
  return `TRANSLATE(LOWER(${column}), '${accentSource}', '${accentTarget}')`;
}

app.get(['/api/reservations/lookup', '/api/reservations/lookup/'], sameOriginIfPresent, async (req, res, next) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  if (query.length < 2) {
    return res.status(400).json({ error: 'La recherche doit comporter au moins 2 caractères.' });
  }
  const stateFilter = ['all', 'available', 'active', 'upcoming', 'past', 'cancelled'].includes(req.query.state)
    ? req.query.state
    : 'all';
  const normalizedQuery = normalizeLookupText(query);
  if (normalizedQuery.length < 2) {
    return res.status(400).json({ error: 'La recherche doit comporter au moins 2 caractères.' });
  }
  const cleanRefLower = normalizedQuery.replace(/\s+/g, '-');
  const cleanNoSep = normalizedQuery.replace(/[\s.+()-]+/g, '');
  const rawTokens = normalizedQuery.split(/\s+/).filter(Boolean).slice(0, 5);
  const tokens = rawTokens.length ? rawTokens : [normalizedQuery];
  const now = nowInBrazzaville();

  const params = [cleanRefLower, cleanNoSep, stateFilter, now.date, now.minutes];
  const tokenClauses = tokens.map((token) => {
    const likeParam = `$${params.push(`%${escapeSqlLike(token)}%`)}`;
    const compactToken = token.replace(/[\s.+()-]+/g, '');
    const compactParam = `$${params.push(compactToken.length >= 2 ? `%${escapeSqlLike(compactToken)}%` : null)}`;
    return `(
      ${sqlNormalize('id')} LIKE ${likeParam} ESCAPE '\\'
      OR REPLACE(LOWER(id), '-', '') LIKE ${likeParam} ESCAPE '\\'
      OR ${sqlNormalize('name')} LIKE ${likeParam} ESCAPE '\\'
      OR ${sqlNormalize('email')} LIKE ${likeParam} ESCAPE '\\'
      OR ${sqlNormalize('phone')} LIKE ${likeParam} ESCAPE '\\'
      OR (${compactParam}::text IS NOT NULL AND REGEXP_REPLACE(LOWER(phone), '[\\s.+()-]+', '', 'g') LIKE ${compactParam} ESCAPE '\\')
      OR ${sqlNormalize('id_number')} LIKE ${likeParam} ESCAPE '\\'
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(participants) AS participant(value)
        WHERE ${sqlNormalize('participant.value')} LIKE ${likeParam} ESCAPE '\\'
      )
    )`;
  });

  let searchPredicate = tokenClauses.join(' AND ');
  if (cleanNoSep.length >= 3) {
    const fullCompactParam = `$${params.push(`%${escapeSqlLike(cleanNoSep)}%`)}`;
    searchPredicate = `(
      (${searchPredicate})
      OR REPLACE(LOWER(id), '-', '') LIKE ${fullCompactParam} ESCAPE '\\'
      OR REGEXP_REPLACE(LOWER(phone), '[\\s.+()-]+', '', 'g') LIKE ${fullCompactParam} ESCAPE '\\'
    )`;
  }

  try {
    const result = await pool.query(
      `WITH matched AS (
         SELECT id, space, to_char(reservation_date, 'YYYY-MM-DD') AS date, slot,
           persons, price, name, email, phone, id_type, id_number, participants, status, created_at,
           CASE
             WHEN status = 'cancelled' THEN 'cancelled'
             WHEN reservation_date < $4::date
               OR (reservation_date = $4::date AND (EXTRACT(EPOCH FROM split_part(slot, '-', 2)::time) / 60) <= $5)
               THEN 'past'
             WHEN reservation_date = $4::date
               AND (EXTRACT(EPOCH FROM split_part(slot, '-', 1)::time) / 60) <= $5
               AND (EXTRACT(EPOCH FROM split_part(slot, '-', 2)::time) / 60) > $5
               THEN 'active'
             ELSE 'upcoming'
           END AS computed_state,
           (LOWER(id) = $1 OR REPLACE(LOWER(id), '-', '') = $2) AS exact_ref
         FROM reservations
         WHERE ${searchPredicate}
       ),
       counts AS (
         SELECT
           COUNT(*)::int AS all,
           COUNT(*) FILTER (WHERE computed_state IN ('active', 'upcoming'))::int AS available,
           COUNT(*) FILTER (WHERE computed_state = 'active')::int AS active,
           COUNT(*) FILTER (WHERE computed_state = 'upcoming')::int AS upcoming,
           COUNT(*) FILTER (WHERE computed_state = 'past')::int AS past,
           COUNT(*) FILTER (WHERE computed_state = 'cancelled')::int AS cancelled
         FROM matched
       ),
       ordered AS (
         SELECT *,
           ROW_NUMBER() OVER (
             ORDER BY
               exact_ref DESC,
               CASE computed_state
                 WHEN 'active' THEN 0
                 WHEN 'upcoming' THEN 1
                 WHEN 'past' THEN 2
                 ELSE 3
               END ASC,
               CASE WHEN computed_state IN ('active', 'upcoming') THEN date END ASC NULLS LAST,
               CASE WHEN computed_state IN ('active', 'upcoming') THEN slot END ASC NULLS LAST,
               date DESC,
               slot DESC,
               created_at DESC
           ) AS rn
         FROM matched
         WHERE (
           $3 = 'all'
           OR ($3 = 'available' AND computed_state IN ('active', 'upcoming'))
           OR computed_state = $3
         )
       ),
       limited AS (
         SELECT id, space, date, slot, persons, price, name, email, phone,
           id_type, id_number, participants, status, created_at, rn
         FROM ordered
         ORDER BY rn ASC
         LIMIT 50
       )
       SELECT
         (SELECT row_to_json(counts) FROM counts) AS counts,
         COALESCE((SELECT json_agg(limited ORDER BY limited.rn ASC) FROM limited), '[]'::json) AS rows`,
      params
    );
    const payload = result.rows[0] || {};
    const counts = payload.counts || { all: 0, available: 0, active: 0, upcoming: 0, past: 0, cancelled: 0 };
    const reservations = Array.isArray(payload.rows) ? payload.rows.map(parseReservation) : [];
    const total = counts[stateFilter] ?? counts.all;
    return res.json({ reservations, total, counts });
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/reservations/:id', sameOrigin, (_req, res) => {
  return res.status(403).json({
    error: 'L’annulation ne peut pas être effectuée en ligne. Appelez le +242 0 65 20 558 ou écrivez à horscadre91@gmail.com dans les 30 minutes suivant la confirmation.'
  });
});

app.get('/api/admin/slots', requireAdmin, async (req, res, next) => {
  const { date, space } = req.query;
  if (!spaces[space] || !validDate(date) || !withinBookingWindow(date) || !allowedSlots(date).length) {
    return res.status(400).json({ error: 'Choisissez une date ouverte dans les 21 prochains jours.' });
  }
  const dailySlots = allowedSlots(date);
  try {
    const [reservationsResult, blockedResult, reopenedResult] = await Promise.all([
      pool.query(
        `SELECT slot, id, name, persons, created_at
       FROM reservations
       WHERE reservation_date = $1 AND space = $2 AND status = 'active'
       ORDER BY created_at ASC`,
        [date, space]
      ),
      pool.query(
        'SELECT slot FROM blocked_slots WHERE reservation_date = $1 AND space = $2',
        [date, space]
      ),
      pool.query(
        'SELECT slot FROM reopened_slots WHERE reservation_date = $1 AND space = $2',
        [date, space]
      )
    ]);
    const reservationsBySlot = new Map();
    reservationsResult.rows.forEach((row) => {
      if (!reservationsBySlot.has(row.slot)) reservationsBySlot.set(row.slot, []);
      reservationsBySlot.get(row.slot).push({
        id: row.id,
        name: row.name,
        persons: row.persons,
        createdAt: row.created_at
      });
    });
    const blockedSlots = new Set(blockedResult.rows.map((row) => row.slot));
    const reopenedSlots = new Set(reopenedResult.rows.map((row) => row.slot));
    return res.json({
      slots: dailySlots.map((slot) => {
        const reservations = reservationsBySlot.get(slot) || [];
        const reservationCount = space === 'open'
          ? reservations.reduce((count, reservation) => count + reservation.persons, 0)
          : reservations.length;
        const blocked = blockedSlots.has(slot);
        const reopened = reopenedSlots.has(slot);
        const past = isSlotPast(date, slot);
        const ongoing = !past && isSlotInProgress(date, slot);
        const available = !past && !blocked && (!ongoing || (space === 'open' && reopened)) && (space === 'open'
          ? reservationCount < openCapacity
          : reservations.length === 0);
        return {
          slot,
          state: past ? 'past' : ongoing ? 'ongoing' : blocked ? 'blocked' : reservations.length ? 'reservation' : 'free',
          blocked,
          reopened,
          available,
          reservationCount,
          capacity: space === 'open' ? openCapacity : 1,
          reservations
        };
      })
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/admin/slots/reopen', sameOrigin, requireAdmin, async (req, res, next) => {
  const { date, space, slot } = req.body || {};
  if (space !== 'open' || !validDate(date) || !withinBookingWindow(date) ||
      !allowedSlots(date).includes(slot) || !isSlotInProgress(date, slot)) {
    return res.status(400).json({ error: 'Seul un créneau Open en cours peut être rouvert.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCurrentMonthOpenCapacity(client, date, space);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${date}|${space}|${slot}`]);
    if (!isSlotInProgress(date, slot)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ce créneau Open vient de se terminer.' });
    }
    const blocked = await client.query(
      'SELECT 1 FROM blocked_slots WHERE reservation_date = $1 AND space = $2 AND slot = $3',
      [date, space, slot]
    );
    if (blocked.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Retirez d’abord le blocage de ce créneau.' });
    }
    const countResult = await client.query(
      "SELECT COALESCE(SUM(persons), 0)::int AS total FROM reservations WHERE reservation_date = $1 AND space = 'open' AND slot = $2 AND status = 'active'",
      [date, slot]
    );
    const count = countResult.rows[0].total;
    if (!isWithinOpenSlotCapacity(count)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ce créneau Open est complet (5/5 places) et ne peut pas être rouvert.' });
    }
    const inserted = await client.query(
      'INSERT INTO reopened_slots (reservation_date, space, slot) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING slot',
      [date, space, slot]
    );
    if (!inserted.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ce créneau est déjà ouvert aux réservations.' });
    }
    await client.query('COMMIT');
    return res.json({ ok: true, reservationCount: count, capacity: openCapacity });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});

app.post('/api/admin/slots/block', sameOrigin, requireAdmin, async (req, res, next) => {
  const { date, space, slot } = req.body || {};
  if (!spaces[space] || !validDate(date) || !withinBookingWindow(date) ||
      !allowedSlots(date).includes(slot) || !isFutureSlot(date, slot)) {
    return res.status(400).json({ error: 'Espace, date ou horaire invalide.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCurrentMonthOpenCapacity(client, date, space);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${date}|${space}|${slot}`]);
    if (isSlotPast(date, slot)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ce créneau est terminé; son statut est désormais « Passé ».' });
    }
    const reservation = await client.query(
      "SELECT id FROM reservations WHERE reservation_date = $1 AND space = $2 AND slot = $3 AND status = 'active' LIMIT 1",
      [date, space, slot]
    );
    if (reservation.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ce créneau possède déjà une réservation. Libérez-la depuis la grille avant de le bloquer.' });
    }
    await client.query(
      'INSERT INTO blocked_slots (reservation_date, space, slot) VALUES ($1, $2, $3)',
      [date, space, slot]
    );
    await client.query('COMMIT');
    return res.status(201).json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return res.status(409).json({ error: 'Ce créneau est déjà bloqué.' });
    return next(error);
  } finally {
    client.release();
  }
});

app.post('/api/admin/slots/release', sameOrigin, requireAdmin, async (req, res, next) => {
  const { date, space, slot } = req.body || {};
  if (!spaces[space] || !validDate(date) || !withinBookingWindow(date) || !allowedSlots(date).includes(slot)) {
    return res.status(400).json({ error: 'Espace, date ou horaire invalide.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCurrentMonthOpenCapacity(client, date, space);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${date}|${space}|${slot}`]);
    const reservation = await client.query(
      "SELECT id FROM reservations WHERE reservation_date = $1 AND space = $2 AND slot = $3 AND status = 'active' LIMIT 1",
      [date, space, slot]
    );
    if (reservation.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Libérez les réservations une par une depuis la rubrique Réservations.' });
    }
    const blocked = await client.query(
      'DELETE FROM blocked_slots WHERE reservation_date = $1 AND space = $2 AND slot = $3 RETURNING slot',
      [date, space, slot]
    );
    if (!blocked.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Ce créneau n’est ni réservé ni bloqué.' });
    }
    await client.query('COMMIT');
    return res.json({ released: 'block' });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});

app.get('/api/admin/session', (req, res) => res.json({ authenticated: hasValidSession(req) }));

app.post('/api/admin/login', sameOrigin, rateLimitLogin, (req, res) => {
  const password = req.body && req.body.password;
  if (typeof password !== 'string' || password.length > 1024 || !comparePassword(password)) {
    const current = loginAttempts.get(req.ip) || { count: 0, until: Date.now() + 15 * 60 * 1000 };
    current.count += 1;
    loginAttempts.set(req.ip, current);
    return res.status(401).json({
      error: 'Mot de passe incorrect.'
    });
  }
  loginAttempts.delete(req.ip);
  res.setHeader('Set-Cookie', makeSessionCookie());
  return res.json({ authenticated: true });
});

app.post('/api/admin/logout', sameOrigin, (req, res) => {
  res.setHeader('Set-Cookie', clearSessionCookie());
  return res.json({ authenticated: false });
});

function validReportMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

async function getMonthlyReport(month) {
  const start = `${month}-01`;
  const [year, monthNumber] = month.split('-').map(Number);
  const endDate = new Date(Date.UTC(year, monthNumber, 1));
  const end = endDate.toISOString().slice(0, 10);
  const result = await pool.query(
    `SELECT id, space, to_char(reservation_date, 'YYYY-MM-DD') AS date, slot,
       persons, price, status
     FROM reservations
     WHERE reservation_date >= $1::date AND reservation_date < $2::date
     ORDER BY reservation_date ASC, slot ASC, created_at ASC`,
    [start, end]
  );
  const reservations = result.rows;
  const confirmed = reservations.filter((reservation) => reservation.status === 'active');
  const cancelled = reservations.filter((reservation) => reservation.status === 'cancelled');
  const bySpace = Object.keys(spaces).map((space) => {
    const items = confirmed.filter((reservation) => reservation.space === space);
    return {
      space,
      reservations: items.length,
      persons: items.reduce((total, reservation) => total + reservation.persons, 0),
      amount: items.reduce((total, reservation) => total + reservation.price, 0)
    };
  });
  const dailyCounts = new Map();
  confirmed.forEach(({ date }) => dailyCounts.set(date, (dailyCounts.get(date) || 0) + 1));
  return {
    month,
    label: new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' })
      .format(new Date(`${start}T00:00:00Z`)),
    generatedAt: new Date().toISOString(),
    summary: {
      total: reservations.length,
      confirmed: confirmed.length,
      cancelled: cancelled.length,
      persons: confirmed.reduce((total, reservation) => total + reservation.persons, 0),
      amount: confirmed.reduce((total, reservation) => total + reservation.price, 0),
      cancelledAmount: cancelled.reduce((total, reservation) => total + reservation.price, 0)
    },
    bySpace,
    dailyCounts: Array.from(dailyCounts, ([date, count]) => ({ date, count })),
    reservations
  };
}

app.get('/api/admin/reports/monthly', requireAdmin, async (req, res, next) => {
  const month = req.query.month;
  if (!validReportMonth(month)) return res.status(400).json({ error: 'Mois invalide. Utilisez le format AAAA-MM.' });
  try {
    return res.json(await getMonthlyReport(month));
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/reports/monthly.pdf', requireAdmin, async (req, res, next) => {
  const month = req.query.month;
  if (!validReportMonth(month)) return res.status(400).json({ error: 'Mois invalide. Utilisez le format AAAA-MM.' });
  try {
    const report = await getMonthlyReport(month);
    const filename = `rapport-hors-cadre-${month}.pdf`;
    const document = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 38, bufferPages: true });
    const pageWidth = document.page.width;
    const lime = '#D4F224';
    const ink = '#1D1D1B';
    const muted = '#66665F';
    const formatAmount = (amount) => `${new Intl.NumberFormat('fr-FR').format(amount)} FCFA`;
    const formatDate = (iso) => new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'UTC', day: '2-digit', month: 'short'
    }).format(new Date(`${iso}T00:00:00Z`));
    const labelSpace = (space) => spaces[space].name;
    const pageTop = 42;
    const contentBottom = () => document.page.height - 44;
    const drawSingleLine = (value, x, y, width, { color = ink, font = 'Helvetica', fontSize = 8 } = {}) => {
      document.font(font).fontSize(fontSize);
      let text = String(value);
      if (width != null && document.widthOfString(text) > width) {
        const suffix = '…';
        while (text && document.widthOfString(`${text}${suffix}`) > width) text = text.slice(0, -1);
        text = `${text}${suffix}`;
      }
      document.fillColor(color).text(text, x, y, { lineBreak: false });
    };
    const addContentPage = () => {
      document.addPage();
      drawSingleLine(`RAPPORT D’ACTIVITÉ · ${report.label.toLocaleUpperCase('fr-FR')}`, 38, 24, pageWidth - 76, {
        color: muted, font: 'Helvetica-Bold'
      });
      return pageTop;
    };
    const drawSectionTitle = (title, y) => {
      if (y + 32 + 24 + 24 > contentBottom()) y = addContentPage();
      drawSingleLine(title.toUpperCase(), 38, y, pageWidth - 76, { color: ink, font: 'Helvetica-Bold', fontSize: 13 });
      document.moveTo(38, y + 20).lineTo(pageWidth - 38, y + 20).strokeColor(lime).lineWidth(2).stroke();
      return y + 32;
    };
    const drawTable = (headers, rows, widths, y, rowHeight = 24, colorByStatus = false) => {
      const startX = 38;
      const tableWidth = widths.reduce((total, width) => total + width, 0);
      if (y + 24 + rowHeight > contentBottom()) y = addContentPage();
      document.rect(startX, y, tableWidth, 24).fill(ink);
      let x = startX;
      headers.forEach((header, index) => {
        drawSingleLine(header, x + 7, y + 8, widths[index] - 14, { color: lime, font: 'Helvetica-Bold' });
        x += widths[index];
      });
      y += 24;
      rows.forEach((row) => {
        if (y + rowHeight > contentBottom()) {
          y = addContentPage();
          document.rect(startX, y, tableWidth, 24).fill(ink);
          let headerX = startX;
          headers.forEach((header, index) => {
            drawSingleLine(header, headerX + 7, y + 8, widths[index] - 14, { color: lime, font: 'Helvetica-Bold' });
            headerX += widths[index];
          });
          y += 24;
        }
        const isCancelled = colorByStatus && row[6] === 'Annulée';
        const isActive = colorByStatus && (row[6] === 'Confirmée' || row[6] === 'Non annulée');
        const rowFill = isCancelled ? '#FBE8E8' : isActive ? '#E8F4EA' : '#F1F1ED';
        document.rect(startX, y, tableWidth, rowHeight).fill(rowFill);
        x = startX;
        row.forEach((value, index) => {
          const statusColor = isCancelled ? '#A61B29' : '#176B3A';
          drawSingleLine(value, x + 7, y + 7, widths[index] - 14, {
            color: colorByStatus && index === 6 && (isCancelled || isActive) ? statusColor : ink
          });
          x += widths[index];
        });
        y += rowHeight;
      });
      return y;
    };

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    document.pipe(res);
    document.rect(0, 0, pageWidth, 116).fill(ink);
    document.rect(38, 35, 5, 48).fill(lime);
    drawSingleLine('HORS CADRE  /  RAPPORT D’ACTIVITÉ', 56, 38, pageWidth - 112, { color: lime, font: 'Helvetica-Bold', fontSize: 10 });
    drawSingleLine(report.label, 56, 57, pageWidth - 112, { color: '#FFFFFF', font: 'Helvetica-Bold', fontSize: 26 });
    drawSingleLine('Synthèse des réservations · Brazzaville · Montants en FCFA', 56, 91, pageWidth - 112, { color: '#D0D0C8', fontSize: 9 });

    const summaryY = 138;
    const metrics = [
      ['RÉSERVATIONS', report.summary.total],
      ['CONFIRMÉES', report.summary.confirmed],
      ['PARTICIPANTS', report.summary.persons],
      ['MONTANT RÉSERVÉ', formatAmount(report.summary.amount)]
    ];
    const cardGap = 12;
    const cardWidth = (pageWidth - 76 - cardGap * 3) / 4;
    metrics.forEach(([label, value], index) => {
      const x = 38 + index * (cardWidth + cardGap);
      document.roundedRect(x, summaryY, cardWidth, 62, 4).fill('#F1F1ED');
      drawSingleLine(label, x + 12, summaryY + 12, cardWidth - 24, { color: muted, font: 'Helvetica-Bold' });
      drawSingleLine(value, x + 12, summaryY + 31, cardWidth - 24, { color: ink, font: 'Helvetica-Bold', fontSize: index === 3 ? 14 : 21 });
    });
    drawSingleLine(`Annulées : ${report.summary.cancelled} · Montant annulé : ${formatAmount(report.summary.cancelledAmount)} · Le mois correspond à la date du créneau; les paiements ne sont pas suivis dans l’application.`, 38, 211, pageWidth - 76, { color: muted });

    let y = drawSectionTitle('Activité par espace', 240);
    y = drawTable(
      ['ESPACE', 'RÉSERVATIONS CONFIRMÉES', 'PARTICIPANTS', 'MONTANT RÉSERVÉ'],
      report.bySpace.map((item) => [labelSpace(item.space), item.reservations, item.persons, formatAmount(item.amount)]),
      [150, 210, 150, pageWidth - 76 - 510],
      y
    );
    y += 18;
    y = drawSectionTitle('Activité quotidienne · réservations confirmées', y);
    y = drawTable(
      ['DATE DU CRÉNEAU', 'RÉSERVATIONS'],
      report.dailyCounts.length
        ? report.dailyCounts.map((item) => [formatDate(item.date), item.count])
        : [['Aucune réservation', 0]],
      [160, 160],
      y
    );
    y += 18;
    y = drawSectionTitle('Détail des réservations', y);
    drawTable(
      ['RÉFÉRENCE', 'DATE', 'HORAIRE', 'ESPACE', 'PERS.', 'MONTANT', 'STATUT'],
      report.reservations.length
        ? report.reservations.map((item) => [
          item.id, formatDate(item.date), item.slot.replace('-', ' – '), labelSpace(item.space),
          item.persons, formatAmount(item.price), item.status === 'cancelled' ? 'Annulée' : 'Confirmée'
        ])
        : [['—', '—', '—', '—', '—', '—', 'Aucune réservation']],
      [105, 75, 90, 75, 45, 115, pageWidth - 76 - 505],
        y,
        24,
        true
    );

    const pages = document.bufferedPageRange();
    for (let index = 0; index < pages.count; index += 1) {
      document.switchToPage(index);
      document.moveTo(38, document.page.height - 30).lineTo(pageWidth - 38, document.page.height - 30)
        .strokeColor('#D7D7D0').lineWidth(0.7).stroke();
      drawSingleLine(`Hors Cadre · Rapport global du mois · ${report.label}`, 38, document.page.height - 22, pageWidth - 150, { color: muted });
      const pageNumber = `${index + 1}/${pages.count}`;
      const pageNumberWidth = document.font('Helvetica').fontSize(8).widthOfString(pageNumber);
      drawSingleLine(pageNumber, pageWidth - 38 - pageNumberWidth, document.page.height - 22, pageNumberWidth, { color: muted });
    }
    document.end();
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/reservations', requireAdmin, async (req, res, next) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const category = ['all', 'active', 'upcoming', 'past', 'cancelled'].includes(req.query.category)
    ? req.query.category
    : 'all';
  const date = req.query.date || '';
  const from = req.query.from || '';
  const to = req.query.to || '';
  const limit = Number(req.query.limit || 100);
  const offset = Number(req.query.offset || 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isInteger(offset) || offset < 0 || offset > 1000000) {
    return res.status(400).json({ error: 'Pagination invalide.' });
  }
  if (date && !validDate(date)) return res.status(400).json({ error: 'Date invalide.' });
  if ((from || to) && (!validDate(from) || !validDate(to) || from > to ||
      Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 62 * 86400000)) {
    return res.status(400).json({ error: 'Plage de dates invalide.' });
  }
  if (date && (from || to)) return res.status(400).json({ error: 'Choisissez une date ou une plage de dates, pas les deux.' });
  const params = [];
  const clauses = [];
  if (['active', 'upcoming', 'past'].includes(category)) {
    const now = nowInBrazzaville();
    const todayParam = `$${params.push(now.date)}::date`;
    const minuteParam = `$${params.push(now.minutes)}`;
    const startMinute = `(EXTRACT(EPOCH FROM split_part(slot, '-', 1)::time) / 60)`;
    const endMinute = `(EXTRACT(EPOCH FROM split_part(slot, '-', 2)::time) / 60)`;
    if (category === 'active') {
      clauses.push(`status = 'active' AND reservation_date = ${todayParam} AND ${startMinute} <= ${minuteParam} AND ${endMinute} > ${minuteParam}`);
    } else if (category === 'upcoming') {
      clauses.push(`status = 'active' AND (reservation_date > ${todayParam} OR (reservation_date = ${todayParam} AND ${startMinute} > ${minuteParam}))`);
    } else {
      clauses.push(`status = 'active' AND (reservation_date < ${todayParam} OR (reservation_date = ${todayParam} AND ${endMinute} <= ${minuteParam}))`);
    }
  } else if (category === 'cancelled') {
    clauses.push("status = 'cancelled'");
  }
  if (date) {
    params.push(date);
    clauses.push(`reservation_date = $${params.length}`);
  } else if (from && to) {
    params.push(from, to);
    clauses.push(`reservation_date BETWEEN $${params.length - 1} AND $${params.length}`);
  }
  if (query) {
    params.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`);
    const index = params.length;
    clauses.push(`(id LIKE $${index} OR name LIKE $${index} OR email LIKE $${index} OR phone LIKE $${index} OR id_number LIKE $${index} OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(participants) AS participant(value) WHERE value LIKE $${index}))`);
  }
  try {
    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total FROM reservations ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}`,
      params
    );
    const pageParams = params.concat([limit, offset]);
    const result = await pool.query(
      `SELECT id, space, to_char(reservation_date, 'YYYY-MM-DD') AS date, slot, persons, price,
       name, email, phone, id_type, id_number, participants, status, created_at
       FROM reservations ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
       ORDER BY reservation_date DESC, slot ASC, created_at DESC
       LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
      pageParams
    );
    return res.json({ reservations: result.rows.map(parseReservation), total: countResult.rows[0].total });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/admin/reservations/:id/release', sameOrigin, requireAdmin, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const target = await client.query(
      `SELECT to_char(reservation_date, 'YYYY-MM-DD') AS date, space, slot, created_at
       FROM reservations WHERE id = $1 AND status = 'active'`,
      [req.params.id]
    );
    if (!target.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Réservation active introuvable.' });
    }
    const { date, space, slot } = target.rows[0];
    await lockCurrentMonthOpenCapacity(client, date, space);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${date}|${space}|${slot}`]);
    if (Date.now() >= new Date(target.rows[0].created_at).getTime() + adminCancellationWindow) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Le délai de 30 minutes après la réservation est dépassé; elle ne peut plus être annulée par l’administration.' });
    }
    const result = await client.query(
      `UPDATE reservations SET status = 'cancelled', cancelled_at = NOW()
       WHERE id = $1 AND status = 'active'
       RETURNING id, space, to_char(reservation_date, 'YYYY-MM-DD') AS date, slot, persons, price,
         name, email, phone, id_type, id_number, participants, status, created_at`,
      [req.params.id]
    );
    if (!result.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Réservation introuvable ou déjà annulée.' });
    }
    await client.query('COMMIT');
    return res.json({ reservation: parseReservation(result.rows[0]) });
  } catch (error) {
    await client.query('ROLLBACK');
    return next(error);
  } finally {
    client.release();
  }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint API introuvable.' }));

app.get('/admin', (req, res) => res.sendFile(path.join(root, 'admin.html')));
app.get(['/', '/homepage'], (req, res) => res.sendFile(path.join(root, 'homepage.html')));
app.get('/index.html', (req, res) => res.redirect(301, '/homepage'));
app.use((req, res, next) => {
  if (/^\/(?:node_modules|\.git|server\.js|package(?:-lock)?\.json)(?:\/|$)/.test(req.path)) {
    return res.sendStatus(404);
  }
  return next();
});
app.use(express.static(root, { dotfiles: 'ignore', index: 'homepage.html' }));
app.use((error, req, res, next) => {
  console.error('Request failed:', error.message);
  if (res.headersSent) return next(error);
  return res.status(500).json({ error: 'Erreur interne du serveur.' });
});

async function start() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reservations (
      id TEXT PRIMARY KEY,
      space TEXT NOT NULL CHECK (space IN ('box1', 'box2', 'box3', 'open')),
      reservation_date DATE NOT NULL,
      slot TEXT NOT NULL,
      persons INTEGER NOT NULL CHECK (persons IN (1, 3, 4, 5)),
      price INTEGER NOT NULL CHECK (price > 0),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      id_type TEXT NOT NULL,
      id_number TEXT NOT NULL,
      participants JSONB NOT NULL,
      cancel_token_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      cancelled_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS reservations_date_status ON reservations (reservation_date, status);
    CREATE TABLE IF NOT EXISTS blocked_slots (
      reservation_date DATE NOT NULL,
      space TEXT NOT NULL CHECK (space IN ('box1', 'box2', 'box3', 'open')),
      slot TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (reservation_date, space, slot)
    );
    CREATE TABLE IF NOT EXISTS reopened_slots (
      reservation_date DATE NOT NULL,
      space TEXT NOT NULL CHECK (space = 'open'),
      slot TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (reservation_date, space, slot)
    );
  `);
  await pool.query(`
    DROP INDEX IF EXISTS reservations_active_slot;
    ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_space_check;
    UPDATE reservations SET space = 'box1' WHERE space = 'box';
    ALTER TABLE reservations
      ADD CONSTRAINT reservations_space_check CHECK (space IN ('box1', 'box2', 'box3', 'open'));
    CREATE UNIQUE INDEX IF NOT EXISTS reservations_active_box_slot
      ON reservations (reservation_date, space, slot)
      WHERE status = 'active' AND space <> 'open';

    ALTER TABLE blocked_slots DROP CONSTRAINT IF EXISTS blocked_slots_space_check;
    UPDATE blocked_slots SET space = 'box1' WHERE space = 'box';
    ALTER TABLE blocked_slots
      ADD CONSTRAINT blocked_slots_space_check CHECK (space IN ('box1', 'box2', 'box3', 'open'));
  `);
  const server = app.listen(port, () => console.log(`Hors Cadre server listening on port ${port}`));
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Le port ${port} est déjà utilisé par un autre processus. Arrêtez l’ancien serveur avant de relancer.`);
    } else {
      console.error(`Server error: ${startupErrorMessage(error)}`);
    }
    process.exitCode = 1;
  });
}

start().catch((error) => {
  console.error(`Server startup failed: ${startupErrorMessage(error)}`);
  if (error.code === 'ECONNREFUSED') {
    console.error('Vérifiez que PostgreSQL est démarré et que DATABASE_URL cible le bon hôte et le bon port.');
  } else if (process.env.NODE_ENV !== 'production' && error.stack) {
    console.error(error.stack);
  }
  process.exitCode = 1;
});
