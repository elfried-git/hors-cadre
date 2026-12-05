(() => {
  'use strict';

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
    return JSON.stringify(data).replace(/[\u007f-\uffff]/g, (char) =>
      `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  }

  function buildQr(text) {
    if (typeof qrcode !== 'function') throw new Error('Le générateur du code QR est indisponible.');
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

  function roundRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
  }

  function asterisk(ctx, cx, cy, radius) {
    ctx.beginPath();
    [0, 60, 120].forEach((degree) => {
      const radian = (degree * Math.PI) / 180;
      ctx.moveTo(cx - radius * Math.sin(radian), cy - radius * Math.cos(radian));
      ctx.lineTo(cx + radius * Math.sin(radian), cy + radius * Math.cos(radian));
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

  const date = (iso) => new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  }).format(new Date(`${iso}T00:00:00Z`));
  const space = (value) => value === 'open' ? 'Open Space' : ({
    box1: 'Box1', box2: 'Box2', box3: 'Box3'
  }[value] || value);

  async function download(pass) {
    if (pass.status === 'cancelled') {
      throw new Error('Le pass n’est plus disponible pour une réservation annulée.');
    }
    if (pass.date && pass.slot) {
      const slotParts = (pass.slot || '').split('-');
      if (slotParts.length === 2) {
        const [endHour, endMinute] = slotParts[1].split(':').map(Number);
        const [year, month, day] = pass.date.split('-').map(Number);
        const endUtc = Date.UTC(year, month - 1, day, endHour - 1, endMinute, 0);
        if (Date.now() >= endUtc) {
          throw new Error('Le pass n’est plus disponible pour un créneau passé.');
        }
      }
    }

    const display = 'Anton, "Arial Narrow", Impact, sans-serif';
    const mono = '"JetBrains Mono", Consolas, monospace';
    const sans = '"Segoe UI", system-ui, sans-serif';

    if (document.fonts && document.fonts.load) {
      try {
        await Promise.all([
          document.fonts.load(`150px ${display}`),
          document.fonts.load(`500 20px ${mono}`),
          document.fonts.load(`600 32px ${sans}`)
        ]);
      } catch (error) {
        console.warn('Certaines polices du pass sont indisponibles; les polices système seront utilisées.', error);
      }
    }

    const width = 1080;
    const height = 1740;
    const margin = 80;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Impossible de préparer l’image du pass.');

    ctx.fillStyle = '#1d1d1b';
    ctx.fillRect(0, 0, width, height);
    ctx.textBaseline = 'alphabetic';

    ctx.save();
    ctx.translate(margin + 44, 104);
    ctx.rotate((-8 * Math.PI) / 180);
    ctx.fillStyle = '#d4f224';
    roundRect(ctx, -44, -44, 88, 88, 16);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#1c1c1a';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    asterisk(ctx, margin + 44, 104, 22);
    ctx.fillStyle = '#fff';
    ctx.font = `54px ${display}`;
    ctx.fillText('HORS CADRE', margin + 112, 118);
    ctx.fillStyle = '#d4f224';
    ctx.font = `500 20px ${mono}`;
    ctx.fillText('C O W O R K I N G', margin + 114, 150);

    ctx.font = `150px ${display}`;
    ctx.fillStyle = '#d4f224';
    ctx.fillText('VOTRE PASS.', margin, 362);

    const qrSize = 560;
    const qrX = (width - qrSize) / 2;
    const qrY = 420;
    ctx.fillStyle = '#fff';
    roundRect(ctx, qrX, qrY, qrSize, qrSize, 28);
    ctx.fill();
    const qr = buildQr(passPayload(pass));
    const inner = qrSize - 64;
    const module = Math.floor(inner / (qr.count + 8));
    ctx.fillStyle = '#111';
    const qrOffset = 32 + Math.floor((inner - module * (qr.count + 8)) / 2) + module * 4;
    paintModules(ctx, qr, module, qrX + qrOffset, qrY + qrOffset);

    const rows = [
      ['Espace', space(pass.space)],
      ['Date', date(pass.date)],
      ['Horaire', pass.slot.replace('-', ' – ')],
      ['Personnes', pass.persons === 1 ? '1 personne' : `${pass.persons} personnes`],
      ['Nom', pass.name],
      ["Pièce d'identité", `${pass.idType} · ${pass.idNumber}`],
      ['Tarif', `${pass.price} FCFA`],
      ['Référence', pass.id]
    ];
    if (pass.persons > 1) rows.splice(5, 0, ['Participants', pass.participants.join(' · ')]);

    let y = qrY + qrSize + 52;
    const panelX = margin;
    const panelWidth = width - 2 * margin;
    const rowHeight = 62;
    const panelHeight = rows.length * rowHeight + 32;
    ctx.fillStyle = '#181816';
    roundRect(ctx, panelX, y, panelWidth, panelHeight, 18);
    ctx.fill();
    ctx.strokeStyle = '#4a4a43';
    ctx.lineWidth = 2;
    roundRect(ctx, panelX, y, panelWidth, panelHeight, 18);
    ctx.stroke();
    ctx.fillStyle = '#d4f224';
    ctx.fillRect(panelX, y + 18, 6, panelHeight - 36);

    y += 16;
    rows.forEach(([label, value], index) => {
      const rowY = y + 16 + index * rowHeight;
      ctx.font = `500 20px ${mono}`;
      ctx.fillStyle = '#d4f224';
      ctx.fillText(label.toUpperCase(), panelX + 30, rowY);
      ctx.font = `600 32px ${sans}`;
      ctx.fillStyle = '#fff';
      ctx.fillText(fitText(ctx, value, panelWidth - 320), panelX + 300, rowY);
      if (index < rows.length - 1) {
        ctx.strokeStyle = '#383833';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(panelX + 30, rowY + 28);
        ctx.lineTo(panelX + panelWidth - 30, rowY + 28);
        ctx.stroke();
      }
    });

    y += panelHeight + 24;
    ctx.font = `26px ${sans}`;
    ctx.fillStyle = '#b9b9b0';
    wrapText(ctx, "Présentez ce QR code et votre pièce d'identité à l'équipe d'accueil.", width - 2 * margin)
      .forEach((line) => {
        ctx.fillText(line, margin, y);
        y += 36;
      });

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Impossible de créer le fichier du pass.')), 'image/png');
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hors-cadre-pass-${pass.id}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  window.HorsCadrePass = { download };
})();
