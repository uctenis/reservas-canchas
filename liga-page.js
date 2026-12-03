/* UCTenis · Página del Campeonato de Liga (liga.html).
 * El cálculo (fixture, puntajes, plazos) vive en liga.js; aquí solo se pinta
 * y se manejan la inscripción y las acciones de la comisión organizadora. */
(function () {
  'use strict';

  const L = window.UCTennisLeague;
  const season = L.getSeason();
  // Admins del sitio y la comisión organizadora de la liga (en el backend:
  // CONFIG.LEAGUE_ADMIN_EMAILS).
  const ADMIN_EMAILS = ['uctenisclub@gmail.com', 'dsilva@uct.cl', 'profesorbermudez@gmail.com'];
  const PURE_ADMIN_EMAILS = ['uctenisclub@gmail.com'];
  const FINAL_STATES = ['jugado', 'wo', 'wo_doble'];
  const GENDER_LABEL = { M: 'Varones', F: 'Damas' };

  const state = {
    gender: 'M',
    tab: '',
    round: null,
    players: [],
    matches: [],
    session: null,
    me: null,
    isAdmin: false,
    loaded: false,
    busy: false,
    // Cantidad y reparto de grupos elegidos en el panel, por categoría.
    groupDraft: {},
    // Propuestas de horario pendientes en las que participo.
    proposals: [],
    // Anima la aparición de los grupos recién armados.
    revealGroups: false
  };

  // ── Utilidades ────────────────────────────────────────────────────────
  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  // Chile escribe las fechas día-mes-año, nunca ISO.
  function fmt(iso, opts = { day: 'numeric', month: 'short' }) {
    const date = new Date(`${iso}T00:00:00Z`);
    return isNaN(date) ? iso : date.toLocaleDateString('es-CL', { ...opts, timeZone: 'UTC' }).replace('.', '');
  }
  function fmtLong(iso) { return fmt(iso, { day: 'numeric', month: 'long' }); }
  function fmtRange(window) {
    const sameMonth = window.start.slice(0, 7) === window.end.slice(0, 7);
    return sameMonth
      ? `${Number(window.start.slice(8))}–${fmt(window.end)}`
      : `${fmt(window.start)} – ${fmt(window.end)}`;
  }
  function daysLabel(days) { return days === 1 ? '1 día' : `${days} días`; }

  function initials(name) {
    return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  }
  function avatar(entrant, size = '') {
    const photo = entrant && entrant.foto;
    const cls = `lg-avatar${size ? ` lg-avatar-${size}` : ''}`;
    if (photo) return `<span class="${cls}"><img src="${esc(photo)}" alt="" loading="lazy" onerror="this.remove()"><b>${esc(initials(entrant.nombre))}</b></span>`;
    return `<span class="${cls}"><b>${esc(initials(entrant && entrant.nombre))}</b></span>`;
  }

  const CATEGORY_LABELS = { primera: 'Primera', '1ra': 'Primera', 1: 'Primera', segunda: 'Segunda', '2da': 'Segunda', 2: 'Segunda', tercera: 'Tercera', '3ra': 'Tercera', 3: 'Tercera', cuarta: 'Cuarta', '4ta': 'Cuarta', 4: 'Cuarta', quinta: 'Quinta', '5ta': 'Quinta', 5: 'Quinta', abierta: 'Quinta', principiante: 'Quinta' };
  function category(value) {
    const raw = String(value || '').trim();
    const key = raw.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return CATEGORY_LABELS[key] || raw;
  }

  function toast(message, kind = 'ok') {
    const el = document.getElementById('lgToast');
    el.textContent = message;
    el.className = `lg-toast show ${kind}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.className = 'lg-toast'; }, kind === 'bad' ? 9000 : 4200);
  }

  // La liga es para cualquier socio activo; la cuenta administradora no juega.
  // participaRanking es un flag de la escalerilla (los socios nuevos parten en
  // false hasta que el admin los suma), por eso NO condiciona la liga.
  function isLeagueEligible(player) {
    const email = String(player?.email || '').trim().toLowerCase();
    const activo = player && player.activo !== false && player.activo !== 'false';
    return Boolean(activo) && !PURE_ADMIN_EMAILS.includes(email);
  }

  function findMe() {
    const session = state.session;
    if (!session) return null;
    const email = String(session.email || '').trim().toLowerCase();
    return state.players.find(player => (email && String(player.email || '').toLowerCase() === email) || (session.id && player.id === session.id)) || null;
  }

  function view(gender = state.gender) {
    return L.buildSeasonView(state.players, state.matches, { season, gender, today: L.todayIso() });
  }

  const STATE_CHIP = {
    proximo: ['Próxima', 'muted'],
    por_agendar: ['Por agendar', 'warn'],
    invitado: ['Invitación enviada', 'info'],
    agendado: ['Agendado', 'info'],
    por_confirmar: ['Por confirmar', 'info'],
    jugado: ['Jugado', 'ok'],
    wo: ['W.O.', 'ok'],
    wo_doble: ['W.O. doble', 'bad']
  };
  function chip(stateKey, extra = '') {
    const [label, tone] = STATE_CHIP[stateKey] || [stateKey, 'muted'];
    return `<span class="lg-chip ${tone}">${esc(extra || label)}</span>`;
  }

  function scheduleLink(rival) {
    return `ranking.html?liga=1&rival=${encodeURIComponent(rival.id || rival.email)}`;
  }

  // ── Estado de la temporada (tarjeta del hero) ────────────────────────
  function renderStatus(v) {
    const el = document.getElementById('lgStatus');
    const today = v.today;
    if (v.phase === 'inscripcion') {
      const days = L.daysBetween(today, season.inicio);
      const open = today <= season.cierreInscripcion;
      el.innerHTML = `
        <span class="lg-status-label">${open ? 'Inscripciones abiertas' : 'Inscripción cerrada'}</span>
        <div class="lg-status-big"><strong>${days}</strong><span>${days === 1 ? 'día' : 'días'} para la 1ª fecha</span></div>
        <div class="lg-status-sub">Cierre de inscripción: ${fmtLong(season.cierreInscripcion)} · Inicio: ${fmtLong(season.inicio)}</div>
        <div class="lg-status-sub">${v.entrants.length} ${v.entrants.length === 1 ? 'inscrito' : 'inscritos'} en ${GENDER_LABEL[v.gender]}</div>`;
      return;
    }
    if (v.phase === 'maestros') {
      el.innerHTML = `
        <span class="lg-status-label">Fase regular terminada</span>
        <div class="lg-status-big"><strong>🏆</strong><span>Torneo de Maestros</span></div>
        <div class="lg-status-sub">Clasifican los ${v.maestros} mejores de ${GENDER_LABEL[v.gender]}.</div>`;
      return;
    }
    const round = v.currentRound;
    const daysLeft = round ? L.daysBetween(today, round.window.end) : 0;
    el.innerHTML = `
      <span class="lg-status-label">Fecha ${round ? round.numero : '–'} de ${v.rounds.length} · ${GENDER_LABEL[v.gender]}</span>
      <div class="lg-status-big"><strong>${Math.max(0, daysLeft)}</strong><span>${daysLeft === 0 ? 'último día de la fecha' : `${daysLeft === 1 ? 'día' : 'días'} para cerrar la fecha`}</span></div>
      <div class="lg-status-sub">${round ? `Del ${fmtLong(round.window.start)} al ${fmtLong(round.window.end)}` : ''}</div>
      <div class="lg-meter" role="progressbar" aria-label="Avance de la temporada" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(v.progress.pct)}"><span style="width:${v.progress.pct}%"></span></div>
      <div class="lg-status-sub">${v.progress.resueltos} de ${v.progress.total} partidos resueltos · ${v.progress.pct}%</div>
      ${postponementNotice(v)}`;
  }

  function postponementLabel(item) {
    const days = Math.abs(item.dias);
    return `${item.dias > 0 ? 'Se postergó' : 'Se adelantó'} ${days === 1 ? '1 día' : `${days} días`} desde la Fecha ${item.desde}${item.motivo ? ` (${item.motivo})` : ''}`;
  }

  // La postergación más reciente, para que nadie se pierda el cambio.
  function postponementNotice(v) {
    const last = (v.postergaciones || [])[v.postergaciones.length - 1];
    return last ? `<div class="lg-status-sub lg-status-notice">⛈️ ${esc(postponementLabel(last))}: el calendario ya está actualizado.</div>` : '';
  }

  // ── Mi liga ───────────────────────────────────────────────────────────
  function renderMine() {
    const el = document.getElementById('lgMine');
    const today = L.todayIso();
    const enrollmentOpen = today <= season.cierreInscripcion;

    if (!state.session) {
      el.innerHTML = `
        <div class="lg-mine-card lg-mine-cta">
          <div>
            <h2>¿Juegas esta temporada?</h2>
            <p>Ingresa con tu cuenta del club para ${enrollmentOpen ? 'inscribirte y ' : ''}ver tu rival de cada fecha.</p>
          </div>
          <a class="lg-btn" href="ranking.html?volver=liga">Ingresar</a>
        </div>`;
      return;
    }
    const me = state.me;
    if (!me && !state.isAdmin) {
      // Pasa cuando se entra con una cuenta de Google distinta a la de la
      // ficha (p. ej. un Gmail personal): se muestra con cuál entró.
      el.innerHTML = `
        <div class="lg-mine-card lg-mine-cta">
          <div>
            <h2>No encontramos tu ficha</h2>
            <p>Entraste con <strong>${esc(state.session.email || 'una cuenta sin correo')}</strong>, que no corresponde a ningún socio del club. Cierra sesión y vuelve a ingresar eligiendo la cuenta de Google del correo con que te inscribiste en el club (normalmente tu correo @uct.cl).</p>
          </div>
          <button class="lg-btn" type="button" data-action="switch-account">Cambiar de cuenta</button>
        </div>`;
      return;
    }
    if (!me || !isLeagueEligible(me)) {
      el.innerHTML = state.isAdmin ? '' : `
        <div class="lg-mine-card"><p class="lg-muted">El Campeonato de Liga es para jugadores activos del club. Si crees que tu ficha debería estar activa, escríbele a la comisión.</p></div>`;
      return;
    }
    const enrollment = L.getEnrollment(me, season);
    const gender = L.entrantGender(me, enrollment);

    if (!enrollment) {
      // La categoría (damas o varones) sale de la ficha; solo si la ficha no
      // la tiene se le pide elegirla.
      const buttons = gender
        ? `<button class="lg-btn" type="button" data-action="enroll-self" data-rama="${gender}">Inscribirme en ${GENDER_LABEL[gender]}</button>`
        : ['F', 'M'].map(g => `<button class="lg-btn ${g === 'F' ? 'ghost' : ''}" type="button" data-action="enroll-self" data-rama="${g}">Inscribirme en ${GENDER_LABEL[g]}</button>`).join('');
      el.innerHTML = enrollmentOpen ? `
        <div class="lg-mine-card lg-mine-cta lg-enroll">
          <div>
            <span class="lg-eyebrow">Inscripción abierta hasta el ${fmtLong(season.cierreInscripcion)}</span>
            <h2>Súmate al Campeonato de Liga ${esc(season.id)}</h2>
            <p>Participación voluntaria y gratuita para jugadores activos con sus cuotas al día. Hay categoría damas y varones: ${gender ? `según tu ficha, compites en <strong>${GENDER_LABEL[gender]}</strong> y jugarás una vez contra cada inscrito de esa categoría` : 'elige en cuál compites'}.</p>
          </div>
          <div class="lg-inline">${buttons}</div>
        </div>` : `
        <div class="lg-mine-card"><p class="lg-muted">La inscripción cerró el ${fmtLong(season.cierreInscripcion)}. Si quieres sumarte, habla con la comisión organizadora.</p></div>`;
      return;
    }

    const v = view(gender);
    const entrant = L.findEntrant(v, me);
    if (!entrant) { el.innerHTML = ''; return; }
    const row = v.standings.find(r => r.key === entrant.key);
    const group = L.groupOf(v, entrant);
    const fixture = L.getPlayerFixture(v, entrant);
    const next = fixture.find(item => item.partido && !FINAL_STATES.includes(item.partido.state)) ||
      fixture.find(item => item.partido && item.partido.state === 'wo_doble' && !item.partido.retiro);
    const started = v.phase !== 'inscripcion';

    const head = `
      <div class="lg-mine-head">
        ${avatar(entrant, 'lg')}
        <div>
          <span class="lg-eyebrow">${entrant.retirado ? 'Retirado de la liga'
            : v.grouped && !group ? `Inscrito en ${GENDER_LABEL[gender]} · grupo por asignar`
              : `Inscrito · ${v.grouped ? `${groupName(group.numero)} · ` : ''}N° ${entrant.numero} en el fixture de ${GENDER_LABEL[gender]}`}</span>
          <h2>${esc(entrant.nombre)}</h2>
        </div>
        <div class="lg-mine-stats">
          ${started ? `<div><strong>${row ? `${row.pos}°` : '–'}</strong><span>Lugar</span></div>
          <div><strong>${row ? row.pts : 0}</strong><span>Puntos</span></div>
          <div><strong>${row ? `${row.pg}-${row.pp}` : '0-0'}</strong><span>G-P</span></div>`
          : group ? `<div><strong>${group.rounds.length}</strong><span>Fechas</span></div><div><strong>${group.entrants.length - 1}</strong><span>Rivales</span></div>` : ''}
        </div>
      </div>`;

    let nextHtml = '';
    if (next && !entrant.retirado) {
      const p = next.partido;
      const r = next.round;
      const rival = next.rival;
      const opensIn = L.daysBetween(v.today, r.window.start);
      const closesIn = L.daysBetween(v.today, p.deadline);
      // Se puede adelantar cualquier fecha futura o recuperar una fecha vencida.
      const canSchedule = ['por_agendar', 'proximo', 'wo_doble'].includes(p.state) && !p.retiro;
      const resultButton = (label, ghost) => canRecordResult(p)
        ? `<button class="lg-btn ${ghost ? 'ghost' : ''}" type="button" data-action="record-result" data-gender="${esc(gender)}" data-round="${r.numero}" data-a="${esc(entrant.key)}" data-b="${esc(rival.key)}">${label}</button>`
        : '';
      let detail = '';
      let action = '';
      if (p.state === 'por_agendar' || p.state === 'proximo' || p.state === 'wo_doble') {
        detail = p.state === 'proximo'
          ? `La fecha abre el ${fmtLong(r.window.start)}${opensIn > 0 ? ` (en ${daysLabel(opensIn)})` : ''}. Si se ponen de acuerdo, pueden adelantarlo.`
          : p.state === 'wo_doble' || closesIn < 0
            ? `El plazo de la fecha venció el ${fmtLong(p.deadline)}. Por condiciones climáticas aún pueden jugarlo y anotar el resultado.`
            : `Tienes ${daysLabel(closesIn + 1)} para jugarlo (hasta el ${fmtLong(p.deadline)}).`;
        const sentToRival = state.proposals.some(pr => pr.fromEmail === myEmail() && pr.toEmail === rival.email);
        action = canSchedule
          ? `<div class="lg-inline lg-next-actions">
              <button class="lg-btn" type="button" data-action="propose" data-rival="${esc(rival.key)}">${sentToRival ? 'Cambiar mi propuesta' : '📅 Proponer horarios'}</button>
              <a class="lg-btn ghost" href="${scheduleLink(rival)}">Reservar directo</a>
            </div>
            <p class="lg-hint">Propón hasta 3 horarios con cancha libre y ${esc(rival.nombre.split(' ')[0])} elige uno con un clic desde su correo.</p>
            ${resultButton('🎾 Ya jugamos: anotar resultado', true) ? `<p class="lg-hint">¿Lo coordinaron por fuera y ya jugaron? ${resultButton('🎾 Ya jugamos: anotar resultado', true)}</p>` : ''}`
          : `<span class="lg-muted">Podrás agendarlo desde el ${fmtLong(L.addDays(r.window.start, -10))}.</span>`;
      } else if (p.state === 'invitado') {
        const mine = p.invitedBy && p.invitedBy.key === entrant.key;
        detail = `${mine ? `Esperando que ${esc(rival.nombre)} acepte` : `${esc(rival.nombre)} te invitó`} para el ${fmtLong(p.date)}${p.slot ? ` a las ${esc(p.slot)}` : ''}.`;
        action = `<div class="lg-inline lg-next-actions"><a class="lg-btn ${mine ? 'ghost' : ''}" href="ranking.html">${mine ? 'Ver invitación' : 'Responder invitación'}</a>${resultButton('🎾 Ya jugamos: anotar resultado', true)}</div>`;
      } else if (p.state === 'agendado') {
        detail = `Juegan el ${fmtLong(p.date)}${p.slot ? ` a las ${esc(p.slot)}` : ''}${p.cancha ? ` · ${esc(p.cancha)}` : ''}. Al terminar, registra el resultado.`;
        action = resultButton('🎾 Anotar resultado') || `<a class="lg-btn" href="ranking.html">Registrar resultado</a>`;
      } else if (p.state === 'por_confirmar') {
        detail = 'Hay un resultado registrado esperando confirmación (se confirma solo a las 48 horas).';
        action = `<a class="lg-btn ghost" href="ranking.html">Revisar resultado</a>`;
      }
      nextHtml = `
        <div class="lg-next">
          <div class="lg-next-meta">
            <span class="lg-eyebrow">Tu partido · Fecha ${r.numero} · ${esc(fmtRange(r.window))}</span>
            ${chip(p.state)}${p.exception ? '<span class="lg-chip info">Plazo extendido</span>' : ''}
          </div>
          <div class="lg-next-body">
            <div class="lg-versus">
              ${avatar(entrant)}<span class="lg-vs">vs</span>${avatar(rival)}
              <div><strong>${esc(rival.nombre)}</strong><small>${esc(category(rival.categoria) || 'Jugador')} · N° ${rival.numero}</small></div>
            </div>
            <p>${detail}</p>
            ${action}
            ${whatsAppButton(rival, r)}
          </div>
        </div>`;
    } else if (started && !entrant.retirado) {
      nextHtml = `<div class="lg-next"><p class="lg-muted">No te quedan partidos pendientes. ${row && row.maestros ? '¡Vas en zona de Maestros!' : ''}</p></div>`;
    }

    const strip = fixture.length ? `
      <ol class="lg-myfixture" aria-label="Mis fechas">
        ${fixture.map(item => {
          const r = item.round;
          if (item.libre) return `<li class="is-free"><span>F${r.numero}</span><em>Libre</em></li>`;
          if (!item.partido) return '';
          const p = item.partido;
          let result = '';
          let tone = '';
          if (p.state === 'jugado' || p.state === 'wo') {
            const won = p.winner.key === entrant.key;
            tone = won ? 'win' : 'loss';
            result = `${won ? 'G' : 'P'} ${p.state === 'wo' ? 'W.O.' : esc(won ? p.winnerScore : reverseScore(p.winnerScore))}${p.inconcluso ? ' (inc.)' : ''}`;
          } else if (p.state === 'wo_doble') { tone = 'void'; result = 'W.O. doble'; }
          else result = STATE_CHIP[p.state][0];
          const report = p.state === 'wo_doble' && canRecordResult(p)
            ? `<button class="lg-link" type="button" data-action="record-result" data-gender="${esc(gender)}" data-round="${r.numero}" data-a="${esc(entrant.key)}" data-b="${esc(item.rival.key)}">Anotar resultado</button>`
            : '';
          return `<li class="${report ? '' : tone} ${next && next.round === r ? 'is-next' : ''}"><span>F${r.numero}</span><b>${esc(item.rival.nombre)}</b><em>${result}</em>${report}</li>`;
        }).join('')}
      </ol>` : '';

    const leave = v.phase === 'inscripcion' && enrollmentOpen
      ? `<button class="lg-link" type="button" data-action="unenroll-self">Darme de baja</button>` : '';

    el.innerHTML = `<div class="lg-mine-card">${head}${proposalsHtml()}${nextHtml}${strip}${leave}</div>`;
  }

  // ── Propuestas de horario ─────────────────────────────────────────────
  function myEmail() { return String(state.session?.email || '').trim().toLowerCase(); }

  function courtName(courtId) {
    if (courtId === 'otro') return 'Otro lugar (fuera del club)';
    const court = (DB.COURTS || []).find(c => c.id === courtId);
    return court ? court.label.replace(/\s*–\s*/, ' · ') : String(courtId || '').toUpperCase();
  }

  function optionParts(option) {
    const date = new Date(`${option.date}T00:00:00Z`);
    const day = date.toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(/[.,]/g, '');
    return { day: day.charAt(0).toUpperCase() + day.slice(1), slot: option.slot, court: courtName(option.courtId) };
  }
  function optionLabel(option) { const o = optionParts(option); return `${o.day} · ${o.slot} · ${o.court}`; }

  // WhatsApp a teléfonos chilenos guardados como 9XXXXXXXX, +56 9…, etc.
  function waUrl(phone, message) {
    let digits = String(phone || '').replace(/[^0-9]/g, '');
    if (digits.length === 8) digits = `569${digits}`;
    else if (digits.length === 9 && digits[0] === '9') digits = `56${digits}`;
    return digits.length >= 10 ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : '';
  }

  function whatsAppButton(rival, round) {
    const phone = rival.player && rival.player.telefono;
    const url = waUrl(phone, `Hola ${rival.nombre.split(' ')[0]}, nos toca la Fecha ${round.numero} de la liga UCTenis 🎾 ¿Qué días te acomodan?`);
    return url ? `<a class="lg-wa" href="${esc(url)}" target="_blank" rel="noopener"><span aria-hidden="true">💬</span> WhatsApp de ${esc(rival.nombre.split(' ')[0])} · ${esc(phone)}</a>` : '';
  }

  // Propuestas pendientes en las que participo: recibidas (para elegir) y
  // enviadas (esperando respuesta).
  function proposalsHtml() {
    const me = myEmail();
    if (!state.proposals.length || !me) return '';
    return state.proposals.map(pr => {
      const received = pr.toEmail === me;
      const other = received ? pr.fromNombre : pr.toNombre;
      const options = (pr.options || []).map((o, i) => {
        const parts = optionParts(o);
        const inner = `<span>${esc(parts.day)}</span><b>${esc(parts.slot)}</b><small>${esc(parts.court)}</small>`;
        return received
          ? `<button type="button" class="lg-option" data-action="accept-proposal" data-id="${esc(pr.id)}" data-opcion="${i + 1}">${inner}</button>`
          : `<div class="lg-option is-static">${inner}</div>`;
      }).join('');
      return `
        <div class="lg-proposal ${received ? 'is-received' : 'is-sent'}">
          <div class="lg-proposal-head">
            <span class="lg-eyebrow">${received ? `${esc(other)} te propone horarios` : `Le propusiste horarios a ${esc(other)}`}${pr.fecha ? ` · Fecha ${pr.fecha}` : ''}</span>
            <span class="lg-chip ${received ? 'warn' : 'info'}">${received ? 'Elige uno' : 'Esperando respuesta'}</span>
          </div>
          ${pr.nota ? `<p class="lg-proposal-note">“${esc(pr.nota)}”</p>` : ''}
          <div class="lg-options">${options}</div>
          ${received
            ? `<p class="lg-hint">Al elegir se reserva la cancha y el partido queda confirmado para los dos.</p>
               <button class="lg-link" type="button" data-action="counter-proposal" data-id="${esc(pr.id)}">Ninguna me sirve · proponer otros horarios</button>`
            : `<button class="lg-link" type="button" data-action="propose" data-rival-email="${esc(pr.toEmail)}">Cambiar propuesta</button>`}
        </div>`;
    }).join('');
  }

  async function api(action, payload) {
    if (!window.CONFIG || !window.CONFIG.API_URL) throw new Error('No hay conexión con el servidor del club.');
    const idToken = await DB.getIdTokenOrReauth();
    if (!idToken) throw new Error(DB.lastAuthError || 'Tu sesión venció. Vuelve a ingresar.');
    const res = await fetch(window.CONFIG.API_URL, { method: 'POST', body: JSON.stringify({ action, ...payload, idToken }) });
    const data = await res.json().catch(() => null);
    if (!data || data.ok !== true) {
      const error = new Error((data && data.msg) || 'No se pudo completar la acción. Intenta de nuevo.');
      error.data = data;
      throw error;
    }
    return data;
  }

  async function loadProposals() {
    if (!state.session || !window.CONFIG || !window.CONFIG.API_URL) return;
    try {
      const data = await api('league_my_proposals', {});
      state.proposals = Array.isArray(data.proposals) ? data.proposals : [];
    } catch (err) {
      // Backend sin la acción nueva todavía: la página sigue igual.
      console.warn('No se pudieron leer las propuestas de horario:', err.message);
      state.proposals = [];
    }
    render();
  }

  // Cruce pendiente entre yo y un rival (por clave o correo).
  function pairingWith(ref) {
    if (!state.me) return null;
    const gender = L.entrantGender(state.me, L.getEnrollment(state.me, season));
    const v = view(gender);
    const me = L.findEntrant(v, state.me);
    if (!me) return null;
    const item = L.getPlayerFixture(v, me).find(it => it.partido && it.rival &&
      ((ref.key && it.rival.key === ref.key) || (ref.email && it.rival.email === ref.email)) &&
      !it.partido.retiro && ['por_agendar', 'proximo', 'invitado', 'wo_doble'].includes(it.partido.state));
    return item ? { me, rival: item.rival, round: item.round, deadline: item.partido.deadline, gender } : null;
  }

  // ── Diálogo para proponer horarios ────────────────────────────────────
  const ELSEWHERE_SLOTS = ['09:00', '10:30', '12:00', '13:30', '15:00', '16:30', '18:00', '19:30', '20:00', '21:00'];
  const propose = { ctx: null, day: '', slots: {}, picked: [], note: '', elsewhere: false };

  function dialog() {
    let dlg = document.getElementById('lgDialog');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'lgDialog';
      dlg.className = 'lg-dialog';
      document.body.appendChild(dlg);
      dlg.addEventListener('click', onDialogClick);
      dlg.addEventListener('input', event => { if (event.target.id === 'lgProposeNote') propose.note = event.target.value; });
      dlg.addEventListener('change', event => {
        if (event.target.id === 'lgProposeElsewhere') {
          propose.elsewhere = event.target.checked;
          propose.picked = [];
          renderPropose();
          if (!propose.elsewhere && propose.day) loadDay(propose.day);
        }
      });
      dlg.addEventListener('close', () => { propose.ctx = null; result.ctx = null; dlg.onconfirm = null; dlg.oninput = null; });
    }
    return dlg;
  }

  function proposeDates() {
    const today = L.todayIso();
    // Desde hoy (aunque la fecha aún no abra o su plazo haya vencido por
    // clima) hasta los próximos 21 días de anticipación de reserva.
    const from = today;
    const to = L.addDays(today, 21);
    const dates = [];
    for (let d = from; d <= to && dates.length < 21; d = L.addDays(d, 1)) dates.push(d);
    return dates;
  }

  function openPropose(ctx) {
    propose.ctx = ctx;
    propose.picked = [];
    propose.note = '';
    propose.elsewhere = false;
    const dates = proposeDates(ctx);
    propose.day = dates[0] || '';
    const dlg = dialog();
    dlg.onconfirm = null;
    renderPropose();
    if (!dlg.open) dlg.showModal();
    if (propose.day) loadDay(propose.day);
  }

  async function loadDay(date) {
    if (propose.slots[date] && propose.slots[date] !== 'error') { renderPropose(); return; }
    propose.slots[date] = 'loading';
    renderPropose();
    try {
      const data = await DB.getSlotsAPI(date);
      const isAdminCtx = Boolean(propose.ctx && propose.ctx.admin);
      // Jugadores: la misma anticipación mínima de las reservas; la comisión
      // puede agendar cualquier horario que aún no empiece (incluidos los
      // bloques de Clases UCTenis, a su criterio).
      const leadHours = isAdminCtx ? 0 : window.parseMinLeadHours(undefined);
      const minStart = Date.now() + leadHours * 3600000;
      const courts = {};
      const classSlots = {};
      Object.entries((data && data.ok && data.courts) || {}).forEach(([courtId, list]) => {
        if (!Array.isArray(list)) return;
        const busyLabels = (data.busyLabels && data.busyLabels[courtId]) || {};
        const playable = (data.playable && Array.isArray(data.playable[courtId])) ? data.playable[courtId] : list;
        const cSlots = new Set();
        const combined = isAdminCtx
          ? playable.filter(slot => {
              if (list.includes(slot)) return true;
              if (busyLabels[slot] === 'Clases UCTenis') { cSlots.add(slot); return true; }
              return false;
            })
          : list;
        const free = combined.filter(slot => new Date(`${date}T${slot}:00`).getTime() >= minStart);
        if (free.length) {
          courts[courtId] = free;
          classSlots[courtId] = cSlots;
        }
      });
      propose.slots[date] = data && data.ok ? { courts, classSlots } : 'error';
    } catch (e) {
      propose.slots[date] = 'error';
    }
    if (propose.ctx) renderPropose();
  }

  function renderPropose() {
    const ctx = propose.ctx;
    if (!ctx) return;
    const dlg = dialog();
    const dates = proposeDates(ctx);
    const first = ctx.rival.nombre.split(' ')[0];
    const dayData = propose.slots[propose.day];
    const slots = dayData && dayData.courts ? dayData.courts : dayData;
    const classSlots = (dayData && dayData.classSlots) || {};
    const isPicked = (courtId, slot) => propose.picked.some(o => o.date === propose.day && o.courtId === courtId && o.slot === slot);
    let grid;
    if (!dates.length) grid = '<p class="lg-empty">El plazo de esta fecha ya no deja días disponibles.</p>';
    else if (propose.elsewhere) {
      const minStart = Date.now();
      const free = ELSEWHERE_SLOTS.filter(slot => new Date(`${propose.day}T${slot}:00`).getTime() >= minStart);
      grid = free.length
        ? `<div class="lg-court-row"><span>Otro lugar</span>
            <div>${free.map(slot => `<button type="button" class="lg-slot ${isPicked('otro', slot) ? 'is-picked' : ''}" data-dlg="slot" data-court="otro" data-slot="${esc(slot)}">${esc(slot)}</button>`).join('')}</div>
          </div>`
        : '<p class="lg-muted">Ya pasaron los horarios de hoy. Elige otro día.</p>';
    } else if (slots === 'loading' || slots === undefined) grid = '<p class="lg-muted lg-loading">Buscando canchas libres…</p>';
    else if (slots === 'error') grid = '<p class="lg-warn">No se pudo consultar la disponibilidad. <button class="lg-link" type="button" data-dlg="retry">Reintentar</button></p>';
    else if (!Object.keys(slots).length) grid = '<p class="lg-muted">No quedan horarios libres este día en las canchas UCT. Prueba otro día o marca «Jugar en otro lugar».</p>';
    else grid = Object.entries(slots).map(([courtId, list]) => {
      const cSet = classSlots[courtId] || new Set();
      return `
      <div class="lg-court-row"><span>${esc(courtName(courtId))}</span>
        <div>${list.map(slot => {
          const isClass = cSet.has && cSet.has(slot);
          return `<button type="button" class="lg-slot ${isPicked(courtId, slot) ? 'is-picked' : ''}" data-dlg="slot" data-court="${esc(courtId)}" data-slot="${esc(slot)}"${isClass ? ' title="Franja de Clases UCTenis (habilitada a criterio del admin)"' : ''}>${esc(slot)}${isClass ? ' <small>· Clase</small>' : ''}</button>`;
        }).join('')}</div>
      </div>`;
    }).join('');

    dlg.innerHTML = `
      <div class="lg-dialog-inner">
        <div class="lg-dialog-head">
          <div><span class="lg-eyebrow">Fecha ${ctx.round.numero} · plazo ${esc(fmtLong(ctx.deadline))}</span><h3>${ctx.admin ? `Agendar ${esc(ctx.a.nombre)} vs ${esc(ctx.b.nombre)}` : `Propón horarios a ${esc(first)}`}</h3></div>
          <button type="button" class="lg-dialog-x" data-dlg="close" aria-label="Cerrar">×</button>
        </div>
        <p class="lg-muted lg-dialog-intro">${ctx.admin
          ? (propose.elsewhere
            ? 'Elige día y hora para el partido fuera del club. No se reserva cancha UCT, el partido queda confirmado y ambos jugadores reciben un correo y la invitación de Google Calendar.'
            : 'Elige un horario con cancha libre. Se reserva la cancha, el partido queda confirmado y ambos jugadores reciben un correo y la invitación de Google Calendar.')
          : (propose.elsewhere
            ? `Elige hasta 3 horarios para jugar fuera del club (no reserva cancha UCT). ${esc(first)} recibe un correo y elige uno con un clic.`
            : `Elige hasta 3 horarios con cancha libre. ${esc(first)} recibe un correo y elige uno con un clic: la cancha se reserva sola.`)}</p>
        <label class="lg-result-unfinished">
          <input type="checkbox" id="lgProposeElsewhere" ${propose.elsewhere ? 'checked' : ''}>
          <span><strong>Se juega en otro lugar (fuera del club)</strong> — no depende de las canchas UCT ni reserva cancha en el sistema.</span>
        </label>
        <div class="lg-days" role="tablist" aria-label="Días">${dates.map(d => {
          const count = propose.picked.filter(o => o.date === d).length;
          const parts = optionParts({ date: d, slot: '', courtId: '' });
          const [weekday, num] = parts.day.split(' ');
          return `<button type="button" role="tab" class="lg-day ${d === propose.day ? 'active' : ''}" data-dlg="day" data-date="${d}" aria-selected="${d === propose.day}"><small>${esc(weekday)}</small><b>${esc(num)}</b>${count ? `<i>${count}</i>` : ''}</button>`;
        }).join('')}</div>
        <div class="lg-slots">${grid}</div>
        <div class="lg-tray">
          <span class="lg-eyebrow">${ctx.admin ? 'Horario elegido' : `Tu propuesta (${propose.picked.length}/3)`}</span>
          ${propose.picked.length ? `<div class="lg-options">${propose.picked.map((o, i) => {
            const parts = optionParts(o);
            return `<div class="lg-option is-static"><span>${esc(parts.day)}</span><b>${esc(parts.slot)}</b><small>${esc(parts.court)}</small><button type="button" class="lg-option-x" data-dlg="unpick" data-i="${i}" aria-label="Quitar">×</button></div>`;
          }).join('')}</div>` : `<p class="lg-muted">${ctx.admin ? 'Toca un horario para elegirlo.' : 'Toca un horario para agregarlo. Mientras más opciones, más fácil que le acomode.'}</p>`}
          ${ctx.admin ? '' : `<label class="lg-note-field">Mensaje para ${esc(first)} (opcional)
            <input id="lgProposeNote" maxlength="200" value="${esc(propose.note)}" placeholder="${propose.elsewhere ? 'Ej: indicación de dónde juegan' : 'Ej: prefiero en la tarde'}">
          </label>`}
        </div>
        <div class="lg-dialog-foot">
          <button type="button" class="lg-btn ghost" data-dlg="close">Cancelar</button>
          <button type="button" class="lg-btn" data-dlg="send" ${propose.picked.length && !state.busy ? '' : 'disabled'}>${ctx.admin
            ? (state.busy ? (propose.elsewhere ? 'Agendando…' : 'Reservando cancha…') : 'Agendar partido')
            : (state.busy ? 'Enviando…' : `Enviar propuesta${propose.picked.length ? ` (${propose.picked.length})` : ''}`)}</button>
        </div>
      </div>`;
  }

  async function onDialogClick(event) {
    const dlg = dialog();
    if (event.target === dlg) { if (!state.busy) dlg.close(); return; } // clic fuera del cuadro
    if (dlg.onconfirm) { dlg.onconfirm(event); return; }
    const btn = event.target.closest('[data-dlg]');
    if (!btn) return;
    const kind = btn.dataset.dlg;
    if (kind === 'close') { dlg.close(); return; }
    if (kind === 'day') { propose.day = btn.dataset.date; if (propose.elsewhere) renderPropose(); else loadDay(propose.day); return; }
    if (kind === 'retry') { delete propose.slots[propose.day]; loadDay(propose.day); return; }
    if (kind === 'unpick') { propose.picked.splice(Number(btn.dataset.i), 1); renderPropose(); return; }
    if (kind === 'slot') {
      const option = { date: propose.day, courtId: btn.dataset.court, slot: btn.dataset.slot };
      const at = propose.picked.findIndex(o => o.date === option.date && o.slot === option.slot && o.courtId === option.courtId);
      if (at >= 0) propose.picked.splice(at, 1);
      else if (propose.ctx && propose.ctx.admin) propose.picked = [option];
      else if (propose.picked.some(o => o.date === option.date && o.slot === option.slot)) toast('Ya elegiste ese mismo horario en otra cancha.', 'bad');
      else if (propose.picked.length >= 3) toast('Máximo 3 horarios. Quita uno para cambiarlo.', 'bad');
      else propose.picked.push(option);
      renderPropose();
      return;
    }
    if (kind === 'send') await (propose.ctx && propose.ctx.admin ? sendAdminSchedule() : sendProposal());
  }

  async function sendProposal() {
    const ctx = propose.ctx;
    if (!ctx || !propose.picked.length || state.busy) return;
    state.busy = true;
    renderPropose();
    try {
      await api('league_propose_slots', {
        temporada: season.id, fecha: ctx.round.numero, plazo: ctx.deadline, genero: ctx.gender,
        fromId: state.me.id, fromNombre: state.me.nombre,
        toId: ctx.rival.id, toEmail: ctx.rival.email, toNombre: ctx.rival.nombre,
        options: propose.picked.slice().sort((a, b) => (a.date + a.slot).localeCompare(b.date + b.slot)),
        nota: propose.note.trim()
      });
      state.busy = false;
      dialog().close();
      toast(`¡Listo! ${ctx.rival.nombre.split(' ')[0]} recibió tus horarios por correo.`);
      await loadProposals();
    } catch (err) {
      state.busy = false;
      toast(err.message, 'bad');
      // Si un horario se ocupó, se vuelve a consultar ese día.
      propose.slots = {};
      if (propose.day) loadDay(propose.day);
    }
  }

  // ── Anotar un resultado sin haber agendado en línea ───────────────────
  // Hay socios a los que la tecnología les cuesta: coordinan por teléfono,
  // juegan y después uno de los dos (o la comisión) anota el marcador.
  function canRecordResult(p) {
    if (!p || p.match && ['completado', 'wo_retador', 'wo_retado', 'resultado_pendiente'].includes(p.match.status)) return false;
    if (p.retiro) return false;
    // Incluye las fechas que aún no abren (se puede adelantar) y las vencidas
    // (se puede recuperar y anotar fuera de plazo por condiciones climáticas).
    return ['proximo', 'por_agendar', 'invitado', 'agendado', 'wo_doble'].includes(p.state);
  }

  // ── La comisión agenda un partido directamente ───────────────────────
  // Sin esperar a que los jugadores se pongan de acuerdo: cualquier partido
  // sin resultado (también fechas vencidas o para reagendarlo).
  function canAdminSchedule(p) {
    if (!p || p.retiro || p.a.retirado || p.b.retirado) return false;
    return ['proximo', 'por_agendar', 'invitado', 'agendado', 'wo_doble'].includes(p.state);
  }

  function adminScheduleContext(button) {
    const gender = button.dataset.gender || state.gender;
    const v = view(gender);
    const round = v.rounds[Number(button.dataset.round) - 1];
    const p = round && round.partidos.find(item => item.a.key === button.dataset.a && item.b.key === button.dataset.b);
    if (!p || !canAdminSchedule(p)) return null;
    return { a: p.a, b: p.b, rival: p.b, round, deadline: p.deadline, gender, admin: true };
  }

  async function sendAdminSchedule() {
    const ctx = propose.ctx;
    const option = propose.picked[0];
    if (!ctx || !option || state.busy) return;
    state.busy = true;
    renderPropose();
    const ref = entrant => ({ id: entrant.id, nombre: entrant.nombre, email: entrant.email });
    try {
      const data = await api('league_admin_schedule', {
        playerA: ref(ctx.a), playerB: ref(ctx.b), date: option.date, slot: option.slot, courtId: option.courtId,
        genero: ctx.gender, temporada: season.id, ligaFecha: ctx.round.numero
      });
      const challenge = data.challenge;
      if (challenge) {
        state.matches = [...state.matches.filter(m => m.id !== challenge.id), challenge];
        if (DB.isCloudConfigured() && DB.saveChallengeCloud) DB.saveChallengeCloud(challenge).catch(() => {});
      }
      state.busy = false;
      dialog().close();
      const failed = (data.emails && data.emails.failed) || [];
      toast(failed.length
        ? `Partido agendado: ${optionLabel(option)}, pero no se pudo enviar el correo a ${failed.join(', ')}. Avísales por otra vía.`
        : `Partido ${data.rescheduled ? 'reagendado' : 'agendado'}: ${optionLabel(option)}. Ambos jugadores recibieron el correo con la hora.`, failed.length ? 'bad' : undefined);
      render();
    } catch (err) {
      state.busy = false;
      toast(err.message, 'bad');
      // Si el horario se ocupó, se vuelve a consultar ese día.
      propose.slots = {};
      propose.picked = [];
      if (propose.day) loadDay(propose.day);
    }
  }

  const result = { ctx: null };

  function openResult(ctx) {
    result.ctx = ctx;
    const { a, b, round } = ctx;
    const today = L.todayIso();
    const dlg = dialog();
    const row = (entrant, side) => `
      <tr><th scope="row">${avatar(entrant, 'sm')}<span>${esc(entrant.nombre)}</span></th>
        ${[0, 1, 2].map(i => `<td><input type="number" inputmode="numeric" min="0" max="20" data-set="${i}" data-side="${side}" aria-label="${esc(entrant.nombre)} · set ${i + 1}"></td>`).join('')}</tr>`;
    dlg.innerHTML = `
      <div class="lg-dialog-inner lg-result">
        <div class="lg-dialog-head">
          <div><span class="lg-eyebrow">Fecha ${round.numero} · Campeonato de Liga</span><h3>Anotar resultado</h3></div>
          <button class="lg-dialog-x" type="button" data-confirm="no" aria-label="Cerrar">×</button>
        </div>
        <p class="lg-dialog-intro">Escribe los games de cada set. Si hubo 3er set, se juega a súper tie-break (a 10): anota esos puntos, por ejemplo 10-7.</p>
        <label class="lg-result-unfinished">
          <input type="checkbox" id="lgResultUnfinished">
          <span><strong>El partido quedó inconcluso</strong> (por ejemplo, se acabó la hora de la cancha). Anota hasta donde llegaron: gana quien llevaba más sets y, si iban igualados, quien llevaba más games.</span>
        </label>
        <table class="lg-score-table">
          <thead><tr><th></th><th>Set 1</th><th>Set 2</th><th>Set 3</th></tr></thead>
          <tbody>${row(a, 'a')}${row(b, 'b')}</tbody>
        </table>
        <label class="lg-result-date">Día en que jugaron
          <input type="date" id="lgResultDate" value="${esc(today)}" min="${esc(season.inicio)}" max="${esc(today)}" required>
        </label>
        ${ctx.expired ? `<p class="lg-muted">El plazo de este cruce era el ${esc(fmtLong(ctx.deadline))}. Por condiciones climáticas los partidos se pueden jugar y anotar fuera de plazo: el resultado suma normalmente en la tabla.</p>` : ''}
        <p class="lg-result-summary" id="lgResultSummary" aria-live="polite">Anota el marcador para ver el ganador.</p>
        <p class="lg-muted">${ctx.byCommission
          ? 'Lo anotas como comisión: queda confirmado de inmediato y ambos jugadores reciben un correo.'
          : `${esc(ctx.rival.nombre.split(' ')[0])} recibe un correo y tiene 48 horas para confirmarlo o reclamarlo; si no responde, se confirma solo.`}</p>
        <div class="lg-dialog-foot">
          <button type="button" class="lg-btn ghost" data-confirm="no">Cancelar</button>
          <button type="button" class="lg-btn" data-confirm="yes" id="lgResultSave" disabled>Guardar resultado</button>
        </div>
      </div>`;
    dlg.oninput = updateResultSummary;
    dlg.onconfirm = async event => {
      const btn = event.target.closest('[data-confirm]');
      if (!btn || state.busy) return;
      if (btn.dataset.confirm === 'no') { dlg.close(); return; }
      await saveResult(btn);
    };
    if (!dlg.open) dlg.showModal();
    const first = dlg.querySelector('input[data-set="0"][data-side="a"]');
    if (first) first.focus();
  }

  // Sets con algún número escrito, como [{a, b}] (vacío = incompleto).
  function readResultSets() {
    const dlg = dialog();
    const sets = [];
    for (let i = 0; i < 3; i++) {
      const a = dlg.querySelector(`input[data-set="${i}"][data-side="a"]`).value;
      const b = dlg.querySelector(`input[data-set="${i}"][data-side="b"]`).value;
      if (a === '' && b === '') continue;
      sets.push({ a: a === '' ? NaN : Number(a), b: b === '' ? NaN : Number(b) });
    }
    return sets;
  }

  // Misma regla que validateLeagueSets() del backend.
  function checkResultSets(sets, inconcluso) {
    if (sets.length < (inconcluso ? 1 : 2)) return { ok: false, msg: inconcluso ? 'Anota al menos el primer set.' : 'Anota al menos 2 sets.' };
    let winsA = 0, winsB = 0, gamesA = 0, gamesB = 0;
    for (let i = 0; i < sets.length; i++) {
      const { a, b } = sets[i];
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return { ok: false, msg: `Completa el set ${i + 1}.` };
      const hi = Math.max(a, b), lo = Math.min(a, b);
      const regular = (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6));
      const superTiebreak = i === 2 && hi >= 10 && hi - lo >= 2 && (hi === 10 || hi - lo === 2);
      const complete = regular || superTiebreak;
      const partial = inconcluso && i === sets.length - 1 && !complete;
      if (winsA === 2 || winsB === 2) return { ok: false, msg: 'El partido ya estaba definido en 2 sets: borra el 3er set.' };
      if (partial) {
        if (a + b === 0) return { ok: false, msg: `Borra el set ${i + 1}: no alcanzaron a jugar games.` };
        if (hi > (i === 2 ? 20 : 6)) return { ok: false, msg: `El set ${i + 1} (${a}-${b}) no es un marcador válido.` };
      } else if (!complete) {
        return { ok: false, msg: inconcluso && i < sets.length - 1
          ? `El set ${i + 1} (${a}-${b}) no está terminado: solo el último puede quedar a medias.`
          : `El set ${i + 1} (${a}-${b}) no es un marcador válido.${inconcluso ? '' : ' Si se acabó la hora, marca «inconcluso».'}` };
      }
      if (complete) { if (a > b) winsA++; else winsB++; }
      const tiebreak = superTiebreak && !regular;
      gamesA += tiebreak ? (a > b ? 1 : 0) : a;
      gamesB += tiebreak ? (b > a ? 1 : 0) : b;
    }
    if (winsA === 2 || winsB === 2) return { ok: true, winner: winsA > winsB ? 'a' : 'b', inconcluso: false };
    if (!inconcluso) return { ok: false, msg: 'Están 1 set a 1: falta el 3er set. Si se acabó la hora, marca «inconcluso».' };
    if (winsA !== winsB) return { ok: true, winner: winsA > winsB ? 'a' : 'b', inconcluso: true };
    if (gamesA !== gamesB) return { ok: true, winner: gamesA > gamesB ? 'a' : 'b', inconcluso: true, byGames: true };
    return { ok: false, msg: 'Van empatados en sets y en games: terminen el partido o pidan a la comisión que lo resuelva.' };
  }

  function resultUnfinished() {
    const box = document.getElementById('lgResultUnfinished');
    return Boolean(box && box.checked);
  }

  function updateResultSummary() {
    const ctx = result.ctx;
    if (!ctx) return;
    const sets = readResultSets();
    const check = sets.length ? checkResultSets(sets, resultUnfinished()) : { ok: false, msg: 'Anota el marcador para ver el ganador.' };
    const summary = document.getElementById('lgResultSummary');
    const save = document.getElementById('lgResultSave');
    if (check.ok) {
      const winner = check.winner === 'a' ? ctx.a : ctx.b;
      const score = sets.map(set => check.winner === 'a' ? `${set.a}-${set.b}` : `${set.b}-${set.a}`).join(', ');
      summary.innerHTML = `🏆 Gana <strong>${esc(winner.nombre)}</strong> · ${esc(score)}${check.inconcluso
        ? `<br><small>Inconcluso: iba adelante en ${check.byGames ? 'games (igualados en sets)' : 'sets'}.</small>` : ''}`;
      summary.className = 'lg-result-summary ok';
    } else {
      summary.textContent = check.msg;
      summary.className = 'lg-result-summary';
    }
    save.disabled = !check.ok || !document.getElementById('lgResultDate').value;
  }

  async function saveResult(btn) {
    const ctx = result.ctx;
    const sets = readResultSets();
    const inconcluso = resultUnfinished();
    const check = checkResultSets(sets, inconcluso);
    if (!ctx || !check.ok) return toast(check.msg || 'Revisa el marcador.', 'bad');
    const fecha = document.getElementById('lgResultDate').value;
    if (!fecha || fecha < season.inicio || fecha > L.todayIso()) return toast('Indica el día en que jugaron.', 'bad');
    const ref = entrant => ({ id: entrant.id, nombre: entrant.nombre, email: entrant.email });
    state.busy = true;
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
      const data = await api('league_record_result', {
        playerA: ref(ctx.a), playerB: ref(ctx.b), sets, fecha, inconcluso,
        genero: ctx.gender, temporada: season.id, temporadaInicio: season.inicio, ligaFecha: ctx.round.numero
      });
      const challenge = data.challenge;
      if (challenge) {
        state.matches = [...state.matches.filter(m => m.id !== challenge.id), challenge];
        if (DB.isCloudConfigured() && DB.saveChallengeCloud) DB.saveChallengeCloud(challenge).catch(() => {});
      }
      const dlg = dialog();
      if (dlg.open) dlg.close();
      toast(data.pending
        ? `¡Resultado anotado! ${ctx.rival.nombre.split(' ')[0]} tiene 48 horas para confirmarlo.`
        : 'Resultado registrado y confirmado. Ya suma en la tabla.');
    } catch (err) {
      toast(err.message, 'bad');
      btn.disabled = false;
      btn.textContent = 'Guardar resultado';
    } finally {
      state.busy = false;
      render();
    }
  }

  function resultContext(button) {
    const gender = button.dataset.gender || state.gender;
    const v = view(gender);
    const round = v.rounds[Number(button.dataset.round) - 1];
    const p = round && round.partidos.find(item =>
      (item.a.key === button.dataset.a && item.b.key === button.dataset.b) ||
      (item.a.key === button.dataset.b && item.b.key === button.dataset.a));
    if (!p) return null;
    const meEntrant = state.me ? L.findEntrant(v, state.me) : null;
    const mine = Boolean(meEntrant && (meEntrant.key === p.a.key || meEntrant.key === p.b.key));
    const byCommission = state.isAdmin && !mine;
    if ((!mine && !byCommission) || !canRecordResult(p)) return null;
    // El jugador que anota va primero; la comisión respeta el orden del fixture.
    const a = mine && meEntrant.key === p.b.key ? p.b : p.a;
    const b = a === p.a ? p.b : p.a;
    return { a, b, rival: mine ? b : a, round, deadline: p.deadline, gender, byCommission, expired: p.state === 'wo_doble' };
  }

  // Mi partido sin resultado contra el rival de ese correo.
  function resultContextWith(rivalEmail) {
    if (!state.me) return null;
    const gender = L.entrantGender(state.me, L.getEnrollment(state.me, season));
    const v = view(gender);
    const me = L.findEntrant(v, state.me);
    if (!me) return null;
    const item = L.getPlayerFixture(v, me).find(it => it.partido && it.rival && it.rival.email === rivalEmail &&
      canRecordResult(it.partido));
    return item ? resultContext({ dataset: { gender, round: String(item.round.numero), a: me.key, b: item.rival.key } }) : null;
  }

  // ── Elegir una opción (aceptar) ───────────────────────────────────────
  function confirmAccept(proposal, opcion) {
    const option = (proposal.options || [])[opcion - 1];
    if (!option) return toast('Esa opción ya no está disponible.', 'bad');
    const parts = optionParts(option);
    const isElsewhere = option.courtId === 'otro';
    const dlg = dialog();
    propose.ctx = null;
    dlg.innerHTML = `
      <div class="lg-dialog-inner lg-confirm">
        <span class="lg-eyebrow">${proposal.fecha ? `Fecha ${proposal.fecha} · ` : ''}Campeonato de Liga</span>
        <h3>¿Confirmas este partido?</h3>
        <div class="lg-confirm-card">
          <strong>${esc(proposal.fromNombre)} <i>vs</i> ${esc(proposal.toNombre)}</strong>
          <span class="lg-confirm-when">${esc(parts.day)} · ${esc(parts.slot)}</span>
          <span>${esc(parts.court)}</span>
        </div>
        <p class="lg-muted">${isElsewhere
          ? 'El partido queda confirmado fuera del club (no reserva cancha UCT) y ambos reciben la confirmación y la invitación de Google Calendar.'
          : 'Se reserva la cancha a tu nombre y ambos reciben la confirmación y la invitación de Google Calendar.'}</p>
        <div class="lg-dialog-foot">
          <button type="button" class="lg-btn ghost" data-confirm="no">Ver otras opciones</button>
          <button type="button" class="lg-btn" data-confirm="yes">Confirmar partido</button>
        </div>
      </div>`;
    dlg.onconfirm = async event => {
      const btn = event.target.closest('[data-confirm]');
      if (!btn || state.busy) return;
      if (btn.dataset.confirm === 'no') { dlg.close(); return; }
      btn.disabled = true;
      btn.textContent = isElsewhere ? 'Confirmando…' : 'Reservando cancha…';
      await acceptProposal(proposal, opcion);
      if (dlg.open) dlg.close();
    };
    if (!dlg.open) dlg.showModal();
  }

  async function acceptProposal(proposal, opcion) {
    state.busy = true;
    try {
      const data = await api('league_accept_proposal', { id: proposal.id, opcion });
      const challenge = data.challenge;
      if (challenge) {
        state.matches = [...state.matches.filter(m => m.id !== challenge.id), challenge];
        if (DB.isCloudConfigured() && DB.saveChallengeCloud) DB.saveChallengeCloud(challenge).catch(() => {});
      }
      state.proposals = state.proposals.filter(p => p.id !== proposal.id);
      toast(`¡Partido confirmado! ${optionLabel(proposal.options[opcion - 1])}. Revisa tu correo.`);
    } catch (err) {
      toast(err.data && err.data.slotTaken ? `${err.message} Elige otra opción o propón otros horarios.` : err.message, 'bad');
      loadProposals();
    } finally {
      state.busy = false;
      render();
    }
  }

  async function findProposal(id) {
    const local = state.proposals.find(p => p.id === id);
    if (local) return local;
    const data = await api('league_get_proposal', { id });
    return data.proposal;
  }

  function openCounter(proposal) {
    const ctx = pairingWith({ email: proposal.fromEmail });
    if (!ctx) return toast('Ya no tienes un partido pendiente con ese jugador.', 'bad');
    openPropose(ctx);
  }

  // Enlaces de los correos: ?propuesta=ID&opcion=N y ?proponer=rival. Sin
  // sesión, la intención se guarda y se retoma al volver de ingresar.
  async function handleIntent() {
    const params = new URLSearchParams(location.search);
    let intent = null;
    if (params.get('propuesta') || params.get('proponer') || params.get('anotar')) {
      intent = { propuesta: params.get('propuesta'), opcion: params.get('opcion'), proponer: params.get('proponer'), anotar: params.get('anotar') };
      history.replaceState(null, '', location.pathname + location.hash);
    } else {
      try { intent = JSON.parse(sessionStorage.getItem('uctenis_liga_intent') || 'null'); } catch (e) {}
    }
    if (!intent) return;
    if (!state.session) {
      try { sessionStorage.setItem('uctenis_liga_intent', JSON.stringify(intent)); } catch (e) {}
      toast('Ingresa con tu cuenta del club para responder.');
      return;
    }
    try { sessionStorage.removeItem('uctenis_liga_intent'); } catch (e) {}
    try {
      if (intent.anotar) {
        // Enlace del correo "¿Cómo les fue?": abre directo el marcador.
        const ctx = resultContextWith(String(intent.anotar).toLowerCase());
        if (ctx) openResult(ctx);
        else toast('Ese partido ya tiene resultado anotado.', 'ok');
        return;
      }
      if (intent.proponer) {
        const ctx = pairingWith({ key: intent.proponer, email: String(intent.proponer).toLowerCase() });
        if (ctx) openPropose(ctx);
        else toast('Ya no tienes un partido pendiente con ese rival.', 'bad');
        return;
      }
      const proposal = await findProposal(intent.propuesta);
      if (!proposal) return;
      if (proposal.status !== 'pendiente') {
        toast(proposal.status === 'aceptada' ? 'Esa propuesta ya fue aceptada: el partido está agendado.' : 'Esa propuesta fue reemplazada por una más nueva.', 'bad');
        return;
      }
      if (proposal.toEmail !== myEmail()) {
        toast(`Esta propuesta es para ${proposal.toNombre}. Entraste como ${myEmail()}.`, 'bad');
        return;
      }
      const opcion = Number(intent.opcion);
      if (opcion > 0) confirmAccept(proposal, opcion);
      else openCounter(proposal);
    } catch (err) {
      toast(err.message, 'bad');
    }
  }

  function reverseScore(score) {
    return String(score || '').split(',').map(set => set.trim().split('-').reverse().join('-')).join(', ');
  }

  // ── Posiciones ────────────────────────────────────────────────────────
  function formChips(forma) {
    const labels = { G: ['G', 'win', 'Ganó'], P: ['P', 'loss', 'Perdió'], WG: ['W', 'win', 'Ganó por W.O.'], WP: ['W', 'loss', 'Perdió por W.O.'], WD: ['–', 'void', 'W.O. doble'] };
    return `<span class="lg-form">${forma.map(item => {
      const [text, tone, title] = labels[item.r] || ['?', 'void', ''];
      return `<i class="${tone}" title="Fecha ${item.fecha}: ${title}">${text}</i>`;
    }).join('') || '<em>—</em>'}</span>`;
  }

  function groupName(numero) { return `Grupo ${numero}`; }

  // Cada grupo tiene su color para reconocerlo en tablas, fixture y fichas.
  const GROUP_COLORS = ['#f59e0b', '#7dd3fc', '#4ade80', '#f472b6'];
  function groupColor(numero) { return GROUP_COLORS[(Math.max(1, numero) - 1) % GROUP_COLORS.length]; }

  function groupTitle(numero, detail = '', tag = 'h3') {
    return `<${tag} class="lg-group-title" style="--gc:${groupColor(numero)}"><span class="lg-group-dot">${numero}</span>${groupName(numero)}${detail ? ` <small>${detail}</small>` : ''}</${tag}>`;
  }

  function fechasFor(size) { return size < 2 ? 0 : size % 2 ? size : size - 1; }

  function averageRanking(entrants) {
    const ranks = entrants.map(e => e.ranking).filter(Boolean);
    return ranks.length ? ranks.reduce((sum, rank) => sum + rank, 0) / ranks.length : 0;
  }

  /**
   * Tarjetas de los grupos: jugadores ordenados por su lugar en el ranking
   * (el primero es el cabeza de serie), con fechas, cupos al Maestros y
   * ranking promedio para ver de un vistazo que los grupos quedaron parejos.
   * `groups`: [{ numero, entrants, fechas, maestros }].
   */
  function groupCards(groups, { compact = false, reveal = false, showNumbers = false } = {}) {
    const meKey = state.me ? L.playerKey(state.me) : '';
    const averages = groups.map(g => averageRanking(g.entrants)).filter(Boolean);
    const spread = averages.length > 1 ? Math.max(...averages) - Math.min(...averages) : null;
    const cards = groups.map((g, i) => {
      const seeds = g.entrants.slice().sort((a, b) => (a.ranking || Infinity) - (b.ranking || Infinity) || a.numero - b.numero);
      const last = g.fechas ? L.getRoundWindow(season, g.fechas, L.getPostponements(state.players, season)) : null;
      const avg = averageRanking(g.entrants);
      return `
        <section class="lg-group" style="--gc:${groupColor(g.numero)};--i:${i}">
          <div class="lg-group-head">
            <span class="lg-group-badge" aria-hidden="true">${g.numero}</span>
            <div class="lg-group-name"><span>${GENDER_LABEL[state.gender]} · ${season.id}</span><h3>${groupName(g.numero)}</h3></div>
            <span class="lg-group-count"><b>${g.entrants.length}</b> jugadores</span>
          </div>
          <dl class="lg-group-stats">
            <div><dt>Fechas</dt><dd>${g.fechas}</dd></div>
            <div><dt>Al Maestros</dt><dd>${g.maestros}</dd></div>
            <div><dt>Ranking prom.</dt><dd>${avg ? avg.toLocaleString('es-CL', { maximumFractionDigits: 1 }) : '–'}</dd></div>
          </dl>
          <ol class="lg-seeds">
            ${seeds.map((e, j) => `
              <li class="${j === 0 ? 'is-head' : ''} ${e.key === meKey ? 'is-me' : ''} ${e.retirado ? 'is-out' : ''}" style="--j:${j}">
                <span class="lg-seed-rank" title="${e.ranking ? `${e.ranking}° del ranking` : 'Sin lugar en la escalerilla'}">${e.ranking ? `${e.ranking}°` : '–'}</span>
                ${avatar(e, 'sm')}
                <span class="lg-seed-name"><strong>${esc(e.nombre)}</strong><small>${j === 0 ? '<i>★ Cabeza de serie</i>' : esc(category(e.categoria) || 'Jugador')}${e.key === meKey ? ' · Tú' : ''}${e.retirado ? ' · Retirado' : ''}</small></span>
                ${showNumbers ? `<span class="lg-seed-num" title="Número sorteado en el fixture">N° ${e.numero}</span>` : ''}
              </li>`).join('')}
          </ol>
          ${!compact && last ? `<div class="lg-group-foot">Todos contra todos · del ${esc(fmtLong(season.inicio))} al ${esc(fmtLong(last.end))}</div>` : ''}
        </section>`;
    }).join('');
    const balance = spread === null ? '' : `<p class="lg-balance ${spread <= 1 ? 'ok' : ''}">⚖️ ${spread <= 1 ? 'Grupos parejos' : 'Ojo con el equilibrio'}: el ranking promedio varía ${spread.toLocaleString('es-CL', { maximumFractionDigits: 1 })} ${spread === 1 ? 'puesto' : 'puestos'} entre grupos.</p>`;
    return `<div class="lg-groups ${compact ? 'compact' : ''} ${reveal ? 'is-reveal' : ''}">${cards}</div>${balance}`;
  }

  function viewGroups(v) {
    return v.groups.map(g => ({ numero: g.numero, entrants: g.entrants, fechas: g.rounds.length, maestros: g.maestros }));
  }

  // Lo elegido en el panel (cantidad y reparto) mientras no se guarde.
  function groupDraft(v) {
    const draft = state.groupDraft[v.gender] || {};
    return { count: draft.count || (v.grouped ? v.groups.length : 1), mode: draft.mode || 'alternado' };
  }

  // Grupos que resultarían con lo elegido en el panel.
  function draftGroups(v) {
    const { count, mode } = groupDraft(v);
    if (count < 2) return [];
    const assignment = L.assignGroups(v.entrants, count, mode);
    const groups = Array.from({ length: count }, (_, i) => ({ numero: i + 1, entrants: v.entrants.filter(e => assignment.get(e.key) === i + 1) }));
    const quotas = L.mastersByGroup(v.entrants.length, groups.map(g => g.entrants.length));
    return groups.map((g, i) => ({ ...g, fechas: fechasFor(g.entrants.length), maestros: quotas[i] }));
  }

  function renderStandings(v) {
    if (!v.entrants.length) return emptyCategory(v);
    const pre = v.phase === 'inscripcion'
      ? `<div class="lg-note">La tabla empieza a moverse el ${fmtLong(season.inicio)}. Por ahora todos parten en cero.</div>` : '';
    const tables = v.groups.map(group => `
      ${v.grouped ? groupTitle(group.numero, `${group.entrants.length} jugadores · clasifican ${group.maestros}`) : ''}
      ${standingsTable(v, group.standings, group.maestros)}`).join('');
    const quota = v.grouped
      ? `Clasifican ${v.maestros} al Torneo de Maestros: ${v.groups.map(g => `${g.maestros} del ${groupName(g.numero)}`).join(' y ')}.`
      : `Clasifican ${v.maestros} al Torneo de Maestros.`;
    return `
      ${pre}
      ${tables}
      <p class="lg-legend">Desempate: puntos → enfrentamiento directo (si empatan dos) → partidos ganados → diferencia de sets → diferencia de games. ${quota}</p>`;
  }

  function standingsTable(v, standings, maestros) {
    const meKey = state.me ? (L.findEntrant(v, state.me) || {}).key : '';
    const rows = standings.map((row, index) => {
      const cut = index === maestros - 1 && standings.length > maestros
        ? `<tr class="lg-cut"><td colspan="10"><span>Clasifican al Torneo de Maestros ↑</span></td></tr>` : '';
      return `
        <tr class="${row.maestros ? 'is-masters' : ''} ${row.key === meKey ? 'is-me' : ''} ${row.retirado ? 'is-out' : ''}">
          <td class="lg-pos">${row.pos}</td>
          <td><span class="lg-player">${avatar(row, 'sm')}<span><strong>${esc(row.nombre)}</strong><small>${esc(category(row.categoria) || 'Jugador')}${row.retirado ? ' · Retirado' : ''}${row.desempate ? ` · ${esc(row.desempate)}` : ''}</small></span></span></td>
          <td class="lg-pts">${row.pts}</td>
          <td>${row.pj}</td>
          <td>${row.pg}</td>
          <td>${row.pp}</td>
          <td class="lg-hide-sm">${row.setsFor}-${row.setsAgainst}</td>
          <td class="lg-hide-sm">${row.diffGames > 0 ? '+' : ''}${row.diffGames}</td>
          <td class="lg-hide-sm">${row.woPerdidos + row.woDobles || ''}</td>
          <td class="lg-hide-xs">${formChips(row.forma)}</td>
        </tr>${cut}`;
    }).join('');
    return `
      <div class="lg-table-wrap">
        <table class="lg-table">
          <thead><tr>
            <th>#</th><th>Jugador</th><th title="Puntos">Pts</th><th title="Partidos jugados">PJ</th><th title="Ganados">PG</th><th title="Perdidos">PP</th>
            <th class="lg-hide-sm" title="Sets a favor y en contra">Sets</th><th class="lg-hide-sm" title="Diferencia de games">±G</th><th class="lg-hide-sm" title="W.O. en contra (simples y dobles)">WO</th><th class="lg-hide-xs">Últimos</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  // ── Fixture ───────────────────────────────────────────────────────────
  // Botón de acción compacto (tarjetas del fixture y panel de la comisión).
  function actBtn(action, icon, label, data = {}, tone = '') {
    const attrs = Object.entries(data).map(([k, val]) => ` data-${k}="${esc(val)}"`).join('');
    return `<button class="lg-act ${tone}" type="button" data-action="${action}"${attrs}><span aria-hidden="true">${icon}</span>${esc(label)}</button>`;
  }

  // Resultado por confirmar: quién lo anotó, hace cuánto y a quién le falta.
  function hoursSince(iso) {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 3600000)) : null;
  }
  function agoLabel(hours) {
    if (hours === null) return '';
    if (hours < 1) return 'hace un rato';
    if (hours < 24) return `hace ${hours} h`;
    const d = Math.floor(hours / 24);
    return `hace ${d === 1 ? '1 día' : `${d} días`}`;
  }
  function pendingRival(p) {
    if (!p.reportedBy) return null;
    return p.reportedBy.key === p.a.key ? p.b : p.a;
  }
  function pendingLine(p) {
    if (p.disputed) return 'Resultado reclamado: resuélvelo desde el panel del Ranking';
    const who = p.reportedBy ? `Anotó ${esc(p.reportedBy.nombre.split(' ')[0])}` : 'Resultado anotado';
    const ago = agoLabel(hoursSince(p.reportedAt));
    const rival = pendingRival(p);
    return `${who}${ago ? ` ${ago}` : ''}${rival ? ` · falta que confirme ${esc(rival.nombre.split(' ')[0])}` : ' · falta confirmar'}`;
  }
  function pendingLabel(p) {
    return `${p.a.nombre} vs ${p.b.nombre}`;
  }

  function renderFixture(v) {
    if (v.entrants.length < 2) return emptyCategory(v);
    if (!state.round || state.round > v.rounds.length) state.round = v.currentRound ? v.currentRound.numero : 1;
    const strip = v.rounds.map(r => {
      const status = r.done ? 'done' : r.open ? 'open' : r.closed ? 'closed' : 'next';
      return `<button type="button" class="lg-round ${status} ${r.numero === state.round ? 'active' : ''}" data-round="${r.numero}">
        <strong>Fecha ${r.numero}</strong><small>${esc(fmtRange(r.window))}</small></button>`;
    }).join('');
    const round = v.rounds[state.round - 1];
    const days = L.daysBetween(v.today, round.window.end);
    const statusLine = round.open ? `En curso · ${days === 0 ? 'último día' : `quedan ${daysLabel(days)}`}`
      : round.closed ? 'Fecha cerrada' : `Abre el ${fmtLong(round.window.start)}`;
    const played = round.partidos.filter(p => FINAL_STATES.includes(p.state)).length;
    const meKey = state.me ? (L.findEntrant(v, state.me) || {}).key : '';

    const card = p => {
      const final = p.state === 'jugado' || p.state === 'wo';
      const pending = p.state === 'por_confirmar' && p.setsBy;
      const sideHtml = (entrant, isWinner) => {
        const sets = p.state === 'jugado' || pending ? (p.setsBy[entrant.key] || []) : [];
        const rival = entrant.key === p.a.key ? p.b : p.a;
        const rivalSets = sets.length ? (p.setsBy[rival.key] || []) : [];
        const won = final ? isWinner : pending && p.winner && p.winner.key === entrant.key;
        return `<div class="lg-side ${final ? (isWinner ? 'won' : 'lost') : ''} ${pending ? 'pending' : ''} ${entrant.key === meKey ? 'is-me' : ''}">
          ${avatar(entrant, 'sm')}<span class="lg-side-name">${esc(entrant.nombre)}${won ? ' <i aria-label="ganador">✓</i>' : ''}</span>
          <span class="lg-sets">${p.state === 'wo' ? (isWinner ? '<b>W.O.</b>' : '') : sets.map((n, i) => `<b${Number(n) > Number(rivalSets[i]) ? ' class="w"' : ''}>${n}</b>`).join('')}</span>
        </div>`;
      };
      const info = [];
      if (p.state === 'agendado' || p.state === 'invitado') info.push(`📅 ${fmt(p.date)}${p.slot ? ` · ${esc(p.slot)}` : ''}${p.cancha ? ` · ${esc(p.cancha)}` : ''}`);
      if (p.state === 'wo_doble') info.push(p.retiro ? 'Ambos retirados' : 'Plazo vencido sin resultado: aún pueden jugarlo y anotar el marcador');
      if (p.state === 'wo' && p.retiro) info.push('Rival retirado de la liga');
      if (p.state === 'jugado' && p.inconcluso) info.push('Inconcluso: se tomó hasta donde llegó');
      if (p.state === 'jugado' && p.fueraDePlazo) info.push('Jugado fuera de plazo');
      if (p.state === 'por_confirmar') info.push(pendingLine(p));
      if (p.exception) info.push(`Plazo extendido al ${fmt(p.deadline)}`);

      const actions = [];
      const mine = Boolean(meKey && (p.a.key === meKey || p.b.key === meKey));
      if (mine && !state.isAdmin && !p.retiro && ['proximo', 'por_agendar', 'wo_doble'].includes(p.state)) {
        const rival = p.a.key === meKey ? p.b : p.a;
        actions.push(actBtn('propose', '📅', p.state === 'proximo' ? 'Adelantar' : 'Proponer horarios', { rival: rival.key }));
      }
      if ((mine || state.isAdmin) && canRecordResult(p)) {
        actions.push(actBtn('record-result', '🎾', 'Anotar resultado', { gender: v.gender, round: round.numero, a: p.a.key, b: p.b.key }));
      }
      if (state.isAdmin && p.state === 'por_confirmar' && p.match && p.match.id && !p.disputed) {
        actions.push(actBtn('admin-remind-result', '✉️', 'Pedir confirmación', { match: p.match.id, label: pendingLabel(p) }));
        actions.push(actBtn('admin-confirm-result', '✓', 'Confirmar', { match: p.match.id, label: pendingLabel(p) }, 'ok'));
      }
      if (state.isAdmin && canAdminSchedule(p)) {
        actions.push(actBtn('admin-schedule', '📅', p.state === 'agendado' || p.state === 'invitado' ? 'Reagendar' : 'Agendar', { gender: v.gender, round: round.numero, a: p.a.key, b: p.b.key }));
      }
      if (state.isAdmin && (p.state === 'agendado' || p.state === 'invitado') && p.match && p.match.bookingId && p.date >= v.today) {
        actions.push(actBtn('admin-cancel-booking', '✕', 'Cancelar hora', { booking: p.match.bookingId, match: p.match.id, label: `${p.a.nombre} vs ${p.b.nombre} · ${fmt(p.date)}${p.slot ? ` ${p.slot}` : ''}` }, 'danger'));
      }
      return `
        <article class="lg-match ${p.state}">
          <header>${chip(p.state, p.disputed ? 'Reclamado' : '')}${p.date && (final || pending) ? `<small>${fmt(p.date)}</small>` : ''}</header>
          ${sideHtml(p.a, final && p.winner.key === p.a.key)}
          ${sideHtml(p.b, final && p.winner.key === p.b.key)}
          ${info.length ? `<footer>${info.join(' · ')}</footer>` : ''}
          ${actions.length ? `<div class="lg-match-actions">${actions.join('')}</div>` : ''}
        </article>`;
    };
    const byes = list => list.length ? `<p class="lg-bye">Libre esta fecha: <strong>${list.map(e => esc(e.nombre)).join(', ')}</strong></p>` : '';
    const body = v.grouped
      ? v.groups.map(group => {
        const partidos = round.partidos.filter(p => p.grupo === group.numero);
        const libres = round.libres.filter(e => e.grupo === group.numero);
        return `${groupTitle(group.numero, '', 'h4')}
          ${partidos.length ? `<div class="lg-matches">${partidos.map(card).join('')}</div>` : `<p class="lg-muted">Este grupo ya completó sus cruces.</p>`}
          ${byes(libres)}`;
      }).join('')
      : `<div class="lg-matches">${round.partidos.map(card).join('')}</div>${byes(round.libres)}`;

    return `
      <div class="lg-rounds" role="tablist" aria-label="Fechas">${strip}</div>
      <div class="lg-round-head">
        <div><h3>Fecha ${round.numero}</h3><span>${esc(fmtLong(round.window.start))} al ${esc(fmtLong(round.window.end))} · ${statusLine}</span></div>
        <span class="lg-round-count">${played}/${round.partidos.length} resueltos</span>
      </div>
      ${body}`;
  }

  // ── Inscritos ─────────────────────────────────────────────────────────
  function renderEntrants(v) {
    if (!v.entrants.length) return emptyCategory(v);
    const note = v.drawDone
      ? 'Los números del fixture fueron sorteados por la comisión organizadora.'
      : v.phase === 'inscripcion'
        ? 'El número de cada jugador sigue el orden de inscripción; la comisión puede sortearlos al cerrar la inscripción.'
        : 'Números según el orden de inscripción.';
    const list = entrants => `
      <ul class="lg-entrants">
        ${entrants.map(e => `<li class="${e.retirado ? 'is-out' : ''}"><span class="lg-num">${e.numero}</span>${avatar(e)}<span><strong>${esc(e.nombre)}</strong><small>${esc(category(e.categoria) || 'Jugador')}${e.ranking ? ` · Ranking ${e.ranking}°` : ''}${e.retirado ? ' · Retirado' : ''}</small></span></li>`).join('')}
      </ul>`;
    const sections = v.grouped
      ? groupCards(viewGroups(v), { reveal: state.revealGroups, showNumbers: v.drawDone }) +
        (v.sinGrupo.length ? `<h3 class="lg-sub">Sin grupo asignado</h3>${list(v.sinGrupo)}` : '')
      : list(v.entrants);
    return `
      <div class="lg-summary">
        <div><strong>${v.entrants.filter(e => !e.retirado).length}</strong><span>Inscritos</span></div>
        ${v.grouped ? `<div><strong>${v.groups.length}</strong><span>Grupos</span></div>` : ''}
        <div><strong>${v.rounds.length}</strong><span>Fechas</span></div>
        <div><strong>${v.maestros}</strong><span>Al Maestros</span></div>
        <div><strong>${v.rounds.length ? esc(fmt(v.rounds[v.rounds.length - 1].window.end, { day: 'numeric', month: 'short', year: 'numeric' })) : '–'}</strong><span>Última fecha</span></div>
      </div>
      ${sections}
      <p class="lg-legend">${note}${v.grouped ? ' Los grupos los armó la comisión repartiendo a los inscritos según su lugar en el ranking.' : ''}${v.rounds.length > season.ventanas.length ? ` Con ${v.entrants.length} inscritos hacen falta ${v.rounds.length} fechas: las que exceden el calendario oficial siguen el mismo patrón de 10 días.` : ''}</p>`;
  }

  function emptyCategory(v) {
    const open = L.todayIso() <= season.cierreInscripcion;
    return `<p class="lg-empty">${v.entrants.length === 1 ? 'Hay un solo inscrito' : 'Aún no hay inscritos'} en ${GENDER_LABEL[v.gender]}.${open ? ' ¡La inscripción está abierta!' : ''}</p>`;
  }

  // ── Bases ─────────────────────────────────────────────────────────────
  function renderRules(v) {
    const p = season.puntos;
    const windows = Array.from({ length: Math.max(season.ventanas.length, v.rounds.length) }, (_, i) => L.getRoundWindow(season, i + 1, v.postergaciones));
    return `
      <div class="lg-flow" aria-label="Cómo se juega una fecha">
        ${['Revisa tu rival de la fecha', 'Agenda día, hora y cancha', 'Tu rival acepta', 'Jueguen dentro de los 10 días', 'Registra el resultado', 'Tu rival lo confirma y suman los puntos']
          .map((step, i) => `<div><b>${i + 1}</b><span>${step}</span></div>`).join('')}
      </div>
      <div class="lg-rules">
        <article><h4>Puntaje</h4>
          <div class="lg-points"><div><strong>${p.victoria}</strong><span>Ganador</span></div><div><strong>${p.derrota}</strong><span>Perdedor</span></div><div><strong>${p.noPresentacion}</strong><span>No presentación</span></div></div>
          <p>Fecha a fecha los puntos se acumulan y definen el ranking de la liga.</p></article>
        <article><h4>Quién juega</h4><p>Todos los integrantes de UCTenis con sus cuotas al día. Participación voluntaria y gratuita, en categoría damas y varones.</p></article>
        <article><h4>Sistema</h4><p>Todos contra todos por fechas: en cada fecha juegas con un rival distinto hasta completar todos los cruces. Si los inscritos son impares, en cada fecha alguien queda libre.${v.grouped ? ` En ${GENDER_LABEL[v.gender]} se juega en ${v.groups.length} grupos armados según el ranking: juegas contra todos los de tu grupo y de cada uno clasifican los mejores al Maestros.` : ''}</p></article>
        <article><h4>Plazos</h4><p>Cada fecha dura unos 10 días. Por condiciones climáticas u otros imprevistos, los partidos también se pueden jugar y anotar fuera de plazo.</p></article>
        <article><h4>W.O.</h4><p>Si un partido queda sin jugar al vencer la fecha, figura como W.O. doble hasta que se juegue y se anote el resultado. Si uno no se presenta al partido acordado, gana el jugador presente.</p></article>
        <article><h4>Casos especiales</h4><p>Licencias médicas justificadas o fuerza mayor se presentan a la comisión organizadora, que puede extender el plazo de ese partido.</p></article>
        <article><h4>Formato</h4><p>${esc(season.formato)}. Cada jugador lleva pelotas en buen estado y se juega con las mejores, de común acuerdo.</p></article>
        <article><h4>Torneo de Maestros</h4><p>Al cerrar la liga clasifican los 4, 6 u 8 mejores según inscritos (menos de 8 → 4; 8 a 11 → 6; 12 o más → 8) y se premian los puestos finales.</p></article>
      </div>
      <h4 class="lg-sub">Calendario de fechas</h4>
      <ol class="lg-calendar">${windows.map((w, i) => `<li class="${v.today >= w.start && v.today <= w.end ? 'is-open' : v.today > w.end ? 'is-past' : ''}"><b>${i + 1}ª</b><span>${esc(fmtLong(w.start))} al ${esc(fmt(w.end, { day: 'numeric', month: 'long', year: 'numeric' }))}</span>${i >= season.ventanas.length ? '<em>adicional</em>' : ''}</li>`).join('')}</ol>`;
  }

  // ── Comisión organizadora (admin) ─────────────────────────────────────
  // Fechas que toma la rueda con `groups` grupos: las del grupo más grande.
  function roundsFor(count, groups) {
    const size = Math.ceil(count / groups);
    return size % 2 ? size : size - 1;
  }

  function renderAdmin(v) {
    const el = document.getElementById('lgAdmin');
    el.hidden = !state.isAdmin;
    if (!state.isAdmin) return;
    const phase = v.phase;
    const enrolledKeys = new Set(v.entrants.map(e => e.key));
    const candidates = state.players
      .filter(isLeagueEligible)
      .filter(p => [v.gender, ''].includes(L.normalizeGender(p.genero || p.gender)) && !L.getEnrollment(p, season) && !enrolledKeys.has(L.playerKey(p)))
      .map(p => ({ value: p.id, nombre: p.nombre, detail: category(p.categoria) }))
      .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    const draft = groupDraft(v);
    const preview = draftGroups(v);
    // Sin cambios respecto de lo guardado: no hace falta la vista previa.
    const sameAsCurrent = v.grouped && preview.length === v.groups.length &&
      preview.every(g => g.entrants.every(e => e.grupo === g.numero));
    const pendingResults = v.rounds.flatMap(r => r.partidos.map(p => ({ r, p })))
      .filter(({ p }) => p.state === 'por_confirmar')
      .sort((x, y) => String(x.p.reportedAt).localeCompare(String(y.p.reportedAt)));
    const expired = v.rounds.flatMap(r => r.partidos.map(p => ({ r, p })))
      .filter(({ p }) => (p.state === 'wo_doble' && !p.retiro) || p.exception);
    const schedulable = v.rounds.flatMap(r => r.partidos.map(p => ({ r, p })))
      .filter(({ p }) => canAdminSchedule(p));

    el.innerHTML = `
      <div class="lg-admin-head"><h2>Comisión organizadora · ${GENDER_LABEL[v.gender]}</h2><span class="lg-chip muted">Solo administradores</span></div>
      <div class="lg-admin-grid">
        <article>
          <h4>Inscribir jugador</h4>
          <div class="lg-inline">
            <select id="lgAdminCandidate"><option value="">${candidates.length ? 'Elige un jugador…' : 'Todos los activos ya están inscritos'}</option>${candidates.map(c => `<option value="${esc(c.value)}">${esc(c.nombre)}${c.detail ? ` · ${esc(c.detail)}` : ''}</option>`).join('')}</select>
            <button class="lg-btn sm" type="button" data-action="admin-enroll">Inscribir</button>
          </div>
          ${phase !== 'inscripcion' ? '<p class="lg-warn">La liga ya partió: inscribir a alguien ahora cambia todos los cruces del fixture.</p>' : ''}
        </article>
        <article>
          <h4>Agendar partido entre jugadores</h4>
          <p class="lg-muted">Elige cualquier partido pendiente de ${GENDER_LABEL[v.gender]} para fijarle día, hora y cancha (incluidos horarios de Clases UCTenis o fuera del club).</p>
          <div class="lg-inline">
            <select id="lgAdminSchedulePair" aria-label="Partido a agendar">
              <option value="">${schedulable.length ? 'Elige un cruce…' : 'No hay partidos por agendar'}</option>
              ${schedulable.map(({ r, p }) => `<option value="${r.numero}|${esc(p.a.key)}|${esc(p.b.key)}">F${r.numero} · ${esc(p.a.nombre)} vs ${esc(p.b.nombre)}${p.state === 'agendado' && p.date ? ` (agendado ${esc(fmt(p.date))}${p.slot ? ` ${esc(p.slot)}` : ''})` : ''}</option>`).join('')}
            </select>
            <button class="lg-btn sm" type="button" data-action="admin-schedule-pick" ${schedulable.length ? '' : 'disabled'}>📅 Elegir horario</button>
          </div>
        </article>
        <article>
          <h4>Grupos según ranking</h4>
          <p class="lg-muted">${v.grouped ? `Hoy hay ${v.groups.length} grupos (${v.groups.map(g => `${groupName(g.numero)}: ${g.entrants.length}`).join(' · ')}).` : 'Hoy juegan todos contra todos en un solo grupo.'} Fechas necesarias con ${v.entrants.length} inscritos: ${[1, 2, 3, 4].filter(k => k === 1 || v.entrants.length >= k * 3).map(k => `${k === 1 ? 'sin grupos' : `${k} grupos`} → ${roundsFor(v.entrants.length, k)}`).join(' · ')}.</p>
          <div class="lg-inline">
            <select id="lgGroupCount" data-draft="count" aria-label="Cantidad de grupos">${[1, 2, 3, 4].filter(k => k === 1 || v.entrants.length >= k * 3).map(k => `<option value="${k}" ${k === draft.count ? 'selected' : ''}>${k === 1 ? 'Sin grupos' : `${k} grupos`}</option>`).join('')}</select>
            <select id="lgGroupMode" data-draft="mode" aria-label="Forma de repartir">
              <option value="alternado" ${draft.mode === 'alternado' ? 'selected' : ''}>Alternado (1°→G1, 2°→G2, 3°→G1…)</option>
              <option value="serpentina" ${draft.mode === 'serpentina' ? 'selected' : ''}>Serpentina (1°→G1, 2°→G2, 3°→G2, 4°→G1…)</option>
            </select>
            <button class="lg-btn sm" type="button" data-action="admin-groups" ${v.entrants.length < 2 ? 'disabled' : ''}>Armar grupos</button>
          </div>
          <p class="lg-muted">Se ordena por el lugar de cada uno en el ranking; quienes no están en la escalerilla van al final. Abajo ves cómo quedarían antes de guardar; después puedes mover a cualquiera de grupo en la lista de inscritos.</p>
          ${phase !== 'inscripcion' ? '<p class="lg-warn">La liga ya partió: rearmar los grupos cambia todos los cruces del fixture.</p>' : ''}
          ${v.sinGrupo.length ? `<p class="lg-warn">${v.sinGrupo.length === 1 ? 'Hay 1 inscrito' : `Hay ${v.sinGrupo.length} inscritos`} sin grupo (${v.sinGrupo.map(e => esc(e.nombre)).join(', ')}): no juegan hasta que les asignes uno.</p>` : ''}
        </article>
        <article>
          <h4>Sorteo de partidos</h4>
          <p class="lg-muted">${v.drawDone ? 'Números ya sorteados.' : 'Hoy los números siguen el orden de inscripción.'} El sorteo asigna un número a cada inscrito${v.grouped ? ' dentro de su grupo' : ''}, y ese número fija quién juega con quién en cada fecha.</p>
          <button class="lg-btn sm ghost" type="button" data-action="admin-draw" ${v.entrants.length < 2 ? 'disabled' : ''}>${v.drawDone ? 'Volver a sortear' : 'Sortear partidos'}</button>
          ${phase !== 'inscripcion' ? '<p class="lg-warn">Sortear con la liga en curso reordena los cruces de fechas ya jugadas.</p>' : ''}
        </article>
      </div>
      ${preview.length && !sameAsCurrent ? `
        <div class="lg-group-preview">
          <div class="lg-group-preview-head"><span class="lg-eyebrow">Vista previa · aún no se guarda</span><span class="lg-muted">Aprieta «Armar grupos» para confirmarlos.</span></div>
          ${groupCards(preview, { compact: true })}
        </div>` : ''}
      <h4 class="lg-sub">Inscritos (${v.entrants.length})</h4>
      <ul class="lg-admin-list">${v.entrants.map(e => `
        <li><span class="lg-num">${v.grouped ? (e.grupo ? `G${e.grupo}·${e.numero}` : '–') : e.numero}</span><span>${esc(e.nombre)}${e.ranking ? ` <em>· ranking ${e.ranking}°</em>` : ''}${e.retirado ? ` <em>· retirado ${e.retiradoEn ? esc(fmt(e.retiradoEn)) : ''}</em>` : ''}</span>
          ${v.grouped ? `<select data-group-for="${esc(e.id)}" aria-label="Grupo de ${esc(e.nombre)}">${e.grupo ? '' : '<option value="" selected>Sin grupo</option>'}${v.groups.map(g => `<option value="${g.numero}" ${g.numero === e.grupo ? 'selected' : ''}>${groupName(g.numero)}</option>`).join('')}</select>` : ''}
          ${phase === 'inscripcion'
            ? `<button class="lg-link" type="button" data-action="admin-unenroll" data-id="${esc(e.id)}">Quitar</button>`
            : e.retirado
              ? `<button class="lg-link" type="button" data-action="admin-rejoin" data-id="${esc(e.id)}">Reincorporar</button>`
              : `<button class="lg-link danger" type="button" data-action="admin-withdraw" data-id="${esc(e.id)}">Retirar</button>`}
        </li>`).join('') || '<li class="lg-muted">Sin inscritos.</li>'}</ul>
      <h4 class="lg-sub">Resultados por confirmar (${pendingResults.length})</h4>
      ${pendingResults.length ? `<ul class="lg-pending">${pendingResults.map(({ r, p }) => {
        const h = hoursSince(p.reportedAt);
        const late = h !== null && h >= 24;
        const score = p.winner && p.setsBy ? `${esc(p.winner.nombre.split(' ')[0])} ${esc((p.setsBy[p.winner.key] || []).map((n, i) => `${n}-${(p.setsBy[(p.winner.key === p.a.key ? p.b : p.a).key] || [])[i] ?? ''}`).join(', '))}` : esc((p.match && p.match.marcador) || '');
        return `<li class="${p.disputed ? 'is-disputed' : late ? 'is-late' : ''}">
          <span class="lg-num">F${r.numero}</span>
          <div class="lg-pending-body">
            <strong>${esc(p.a.nombre)} vs ${esc(p.b.nombre)}</strong>
            <span class="lg-pending-score">🏆 ${score}</span>
            <small>${pendingLine(p)}${late && !p.disputed ? ' · <b>demorado</b>' : ''}</small>
          </div>
          ${p.disputed || !p.match ? '' : `<div class="lg-pending-actions">
            ${actBtn('admin-remind-result', '✉️', 'Pedir confirmación', { match: p.match.id, label: pendingLabel(p) })}
            ${actBtn('admin-confirm-result', '✓', 'Confirmar', { match: p.match.id, label: pendingLabel(p) }, 'ok')}
          </div>`}
        </li>`;
      }).join('')}</ul>
      <p class="lg-legend">Se confirman solos a las 48 h. A las 24 h sin respuesta el rival recibe un recordatorio automático; «Pedir confirmación» le manda otro correo al tiro.</p>` : '<p class="lg-muted">No hay resultados esperando confirmación.</p>'}
      <h4 class="lg-sub">Postergar fechas (lluvia u otra causa)</h4>
      ${postponeForm(v)}
      <h4 class="lg-sub">Plazos vencidos y excepciones (bases §9)</h4>
      ${expired.length ? `<ul class="lg-admin-list">${expired.map(({ r, p }) => `
        <li><span class="lg-num">F${r.numero}</span><span>${esc(p.a.nombre)} vs ${esc(p.b.nombre)} ${p.exception ? `<em>· plazo hasta ${esc(fmt(p.deadline))}</em>` : p.fueraDePlazo ? '<em>· resultado fuera de plazo</em>' : ''}</span>
          <span class="lg-inline"><input type="date" value="${esc(p.exception || L.addDays(L.todayIso(), 7))}" data-exception-date="${esc(p.a.id)}|${esc(p.b.id)}" aria-label="Nuevo plazo">
          <button class="lg-link" type="button" data-action="admin-exception" data-a="${esc(p.a.id)}" data-b="${esc(p.b.id)}">${p.exception ? 'Cambiar plazo' : 'Extender plazo'}</button></span>
        </li>`).join('')}</ul>` : '<p class="lg-muted">No hay partidos vencidos sin jugar.</p>'}
      <p class="lg-legend">Para agendar un partido sin esperar a que los jugadores se pongan de acuerdo, usa «Agendar» en la pestaña Fixture: se reserva la cancha, el partido queda confirmado y ambos reciben un correo. Para anotar el resultado de un partido que no se agendó en línea, usa «Anotar resultado» en la pestaña Fixture: queda confirmado de inmediato. Los W.O. y las correcciones de marcador se hacen desde el panel del Ranking.</p>`;
  }

  // ── Postergar el calendario ───────────────────────────────────────────
  // Corre la fecha elegida y todas las siguientes, en ambas categorías.
  function postponeForm(v) {
    const rounds = v.rounds.filter(r => v.today <= r.window.end);
    const list = v.postergaciones || [];
    return `
      <p class="lg-muted">La fecha elegida y todas las que vienen se corren los mismos días, en Damas y Varones. Si la fecha ya empezó, conserva su inicio y solo se alarga su plazo. Los partidos ya jugados o agendados no cambian. Todos los inscritos reciben un correo con el nuevo calendario.</p>
      ${rounds.length ? `<div class="lg-inline lg-postpone">
        <select id="lgPostponeRound" aria-label="Fecha a postergar">${rounds.map(r => `<option value="${r.numero}">Fecha ${r.numero} · ${esc(fmtRange(r.window))}</option>`).join('')}</select>
        <select id="lgPostponeDays" aria-label="Días">${[3, 7, 10, 14].map(d => `<option value="${d}" ${d === 7 ? 'selected' : ''}>${d} días</option>`).join('')}</select>
        <input type="text" id="lgPostponeReason" maxlength="60" placeholder="Motivo (ej. lluvia)" aria-label="Motivo">
        <button class="lg-btn sm" type="button" data-action="admin-postpone">Postergar</button>
      </div>` : '<p class="lg-muted">No quedan fechas por jugar.</p>'}
      ${list.length ? `<ul class="lg-admin-list">${list.map(item => `
        <li><span class="lg-num">F${item.desde}</span><span>${esc(postponementLabel(item))}${item.en ? ` <em>· decidido el ${esc(fmt(item.en))}</em>` : ''}</span>
          <button class="lg-link danger" type="button" data-action="admin-postpone-undo" data-id="${esc(item.id)}">Deshacer</button></li>`).join('')}</ul>` : ''}`;
  }

  async function savePostponements(list, okMessage, notice) {
    const entrants = L.getEntrants(state.players, season);
    if (!entrants.length) return toast('No hay inscritos en la liga.', 'bad');
    const at = new Date().toISOString();
    const patches = entrants.map(e => [e.id, { postergaciones: list, postergacionesAt: at }]);
    await saveMany(patches, okMessage, 'La postergación quedó a medias; vuelve a intentarlo.', () => {
      if (!notice) return;
      api('league_notify_postponement', notice)
        .then(data => toast(`${okMessage} Se avisó por correo a ${data.sent} jugador${data.sent === 1 ? '' : 'es'}.`))
        .catch(err => toast(`${okMessage} No se pudo mandar el correo: ${err.message}`, 'bad'));
    });
  }

  // ── Pintado general ───────────────────────────────────────────────────
  function render() {
    if (!state.loaded) return;
    const v = view();
    if (!state.tab) state.tab = v.phase === 'inscripcion' ? 'inscritos' : 'posiciones';
    document.querySelectorAll('.lg-tabs button').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === state.tab);
      b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
    });
    document.querySelectorAll('.lg-segment button').forEach(b => {
      b.classList.toggle('active', b.dataset.gender === state.gender);
      b.setAttribute('aria-selected', String(b.dataset.gender === state.gender));
    });
    renderStatus(v);
    renderMine();
    const panel = document.getElementById('lgView');
    panel.innerHTML = state.tab === 'fixture' ? renderFixture(v)
      : state.tab === 'inscritos' ? renderEntrants(v)
        : state.tab === 'bases' ? renderRules(v)
          : renderStandings(v);
    renderAdmin(v);
    renderLegacy();
    renderFigure();
  }

  // Figura "¿Cómo funciona la liga?": solo en Bases; el iframe se carga la
  // primera vez que se muestra y después se conserva.
  function renderFigure() {
    const box = document.getElementById('lgFigure');
    const frame = document.getElementById('lgFigureFrame');
    if (!box || !frame) return;
    const hide = state.tab !== 'bases';
    // Al salir de Bases, la explicación guiada deja de hablar.
    if (hide && !box.hidden && frame.contentWindow) frame.contentWindow.postMessage({ type: 'uct-figura-stop' }, '*');
    box.hidden = hide;
    if (!box.hidden && !frame.src) frame.src = frame.dataset.src;
  }
  window.addEventListener('message', event => {
    const frame = document.getElementById('lgFigureFrame');
    if (!frame || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data && data.type === 'uct-figura' && Number(data.height) > 0) frame.style.height = `${Math.min(Number(data.height), 2000)}px`;
  });

  function renderLegacy() {
    const box = document.getElementById('lgLegacy');
    const cycle = L.getCycle('2026-09-21');
    if (L.todayIso() > L.addDays(cycle.end, 21)) { box.hidden = true; return; }
    const rows = L.calculateStandings(state.players.filter(isLeagueEligible), state.matches.filter(m => !m.ligaTemporada), cycle)
      .filter(row => L.normalizeGender(row.genero) === state.gender && row.pj > 0);
    box.hidden = !rows.length;
    document.getElementById('lgLegacyTable').innerHTML = `<table class="lg-table compact"><thead><tr><th>#</th><th>Jugador</th><th>Pts</th><th>PJ</th><th>PG</th></tr></thead><tbody>${rows.map((row, i) => `<tr><td class="lg-pos">${i + 1}</td><td>${esc(row.nombre)}</td><td class="lg-pts">${row.pts}</td><td>${row.pj}</td><td>${row.pg}</td></tr>`).join('')}</tbody></table>`;
  }

  // ── Acciones ──────────────────────────────────────────────────────────
  function actor() { return { email: state.session ? state.session.email : '', leagueAdmin: state.isAdmin }; }

  async function saveEnrollment(playerId, patch, okMessage) {
    if (state.busy) return;
    state.busy = true;
    try {
      await DB.saveLeagueEnrollmentCloud(playerId, season.field, patch, actor());
      const player = state.players.find(p => p.id === playerId);
      if (player) player[season.field] = { ...(player[season.field] || {}), ...patch };
      toast(okMessage);
    } catch (err) {
      console.error('No se pudo guardar la inscripción de liga:', err);
      // Los mensajes en español vienen del backend o de la validación de la
      // cuenta y dicen qué hacer; los del SDK de Firebase no.
      const message = String(err && err.message || '');
      toast(/[áéíóúñ]|sesión|correo|cuenta/i.test(message) && !/insufficient permissions/i.test(message) ? message
        : /permission|permiso/i.test(message) ? 'No tienes permiso para hacer este cambio.' : 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.', 'bad');
    } finally {
      state.busy = false;
      render();
    }
  }

  function playerById(id) { return state.players.find(p => p.id === id); }

  async function onAction(button) {
    const action = button.dataset.action;
    const now = new Date().toISOString();
    if (action === 'switch-account') {
      DB.logout();
      location.href = 'ranking.html?volver=liga';
      return;
    }
    if (action === 'propose') {
      const ctx = pairingWith({ key: button.dataset.rival, email: button.dataset.rivalEmail });
      if (ctx) openPropose(ctx);
      else toast('Ya no tienes un partido pendiente con ese rival.', 'bad');
      return;
    }
    if (action === 'record-result') {
      const ctx = resultContext(button);
      if (ctx) openResult(ctx);
      else toast('Ese partido ya tiene un resultado o todavía no se puede anotar.', 'bad');
      return;
    }
    if (action === 'admin-schedule' && state.isAdmin) {
      const ctx = adminScheduleContext(button);
      if (ctx) openPropose(ctx);
      else toast('Ese partido ya tiene resultado.', 'bad');
      return;
    }
    if (action === 'admin-schedule-pick' && state.isAdmin) {
      const sel = document.getElementById('lgAdminSchedulePair');
      const val = sel && sel.value;
      if (!val) return toast('Elige un partido de la lista.', 'bad');
      const [round, a, b] = val.split('|');
      const ctx = adminScheduleContext({ dataset: { gender: state.gender, round, a, b } });
      if (ctx) openPropose(ctx);
      else toast('Ese partido ya tiene resultado.', 'bad');
      return;
    }
    if (action === 'admin-cancel-booking' && state.isAdmin) {
      const motivo = prompt(`¿Cancelar la hora de ${button.dataset.label}?\n\nSe libera la cancha, el partido vuelve a quedar por agendar y ambos jugadores reciben un correo. Motivo (opcional):`, '');
      if (motivo === null || state.busy) return;
      state.busy = true;
      button.disabled = true;
      try {
        const data = await api('admin_cancel_booking', { bookingId: button.dataset.booking, motivo: motivo.trim() });
        const id = (data.challenge && data.challenge.id) || button.dataset.match;
        state.matches = state.matches.map(m => m.id === id ? { ...m, status: 'eliminado' } : m);
        if (DB.invalidateSlotsCache) DB.invalidateSlotsCache();
        toast('Hora cancelada. El partido quedó por agendar y los jugadores fueron avisados.');
      } catch (err) {
        toast(err.message, 'bad');
      } finally {
        state.busy = false;
        render();
      }
      return;
    }
    if ((action === 'admin-remind-result' || action === 'admin-confirm-result') && state.isAdmin) {
      const remind = action === 'admin-remind-result';
      if (!remind && !confirm(`¿Confirmar el resultado de ${button.dataset.label} como comisión?

Queda firme y suma en la tabla, sin esperar al rival.`)) return;
      if (state.busy) return;
      state.busy = true;
      button.disabled = true;
      try {
        if (remind) {
          const data = await api('league_remind_result', { id: button.dataset.match });
          toast(`Listo: le pedimos a ${data.to ? data.to.split(' ')[0] : 'su rival'} que confirme el resultado.`);
        } else {
          const data = await api('confirm_challenge_result', { id: button.dataset.match, confirmadoPor: myEmail() });
          const saved = data.challenge || {};
          const patch = {
            status: 'completado',
            fechaConfirmacion: saved.fechaConfirmacion || new Date().toISOString(),
            confirmadoPor: saved.confirmadoPor || myEmail()
          };
          if (saved.rankingAplicado) patch.rankingAplicado = saved.rankingAplicado;
          // La página lee de Firestore: se guarda ahí también para que el
          // listener en vivo no lo devuelva a «por confirmar» (igual que el
          // ranking al confirmar un desafío).
          if (DB.isCloudConfigured()) {
            try { await DB.updateChallengeCloud(button.dataset.match, patch); }
            catch (e) { console.warn('No se pudo guardar la confirmación en Firestore:', e); }
          }
          state.matches = state.matches.map(m => m.id === button.dataset.match ? { ...m, ...patch } : m);
          toast('Resultado confirmado. Ya suma en la tabla.');
        }
      } catch (err) {
        toast(err.message, 'bad');
      } finally {
        state.busy = false;
        render();
      }
      return;
    }
    if (action === 'accept-proposal' || action === 'counter-proposal') {
      const proposal = state.proposals.find(p => p.id === button.dataset.id);
      if (!proposal) return;
      if (action === 'accept-proposal') confirmAccept(proposal, Number(button.dataset.opcion));
      else openCounter(proposal);
      return;
    }
    if (action === 'enroll-self' && state.session) {
      if (!confirm(`¿Confirmas tu inscripción al ${season.nombre}? Te comprometes a jugar cada fecha dentro de su plazo.`)) return;
      const rama = button.dataset.rama;
      if (rama) state.gender = rama;
      if (!state.me || !isLeagueEligible(state.me)) return;
      return saveEnrollment(state.me.id, { inscrito: true, retirado: false, inscritoEn: now, rama }, `¡Listo! Quedaste inscrito en ${GENDER_LABEL[rama] || 'la liga'}.`);
    }
    if (action === 'unenroll-self' && state.me) {
      if (!confirm('¿Darte de baja de la liga? Puedes volver a inscribirte mientras la inscripción siga abierta.')) return;
      return saveEnrollment(state.me.id, { inscrito: false, numero: null }, 'Te diste de baja de la liga.');
    }
    if (!state.isAdmin) return;
    if (action === 'admin-enroll') {
      const player = playerById(document.getElementById('lgAdminCandidate').value);
      if (!player) return toast('Elige un jugador.', 'bad');
      return saveEnrollment(player.id, { inscrito: true, retirado: false, inscritoEn: now, inscritoPor: actor().email, rama: state.gender }, `${player.nombre} quedó inscrito en ${GENDER_LABEL[state.gender]}.`);
    }
    if (action === 'admin-unenroll') {
      const player = playerById(button.dataset.id);
      if (!player || !confirm(`¿Quitar a ${player.nombre} de la liga?`)) return;
      return saveEnrollment(player.id, { inscrito: false, numero: null }, `${player.nombre} salió de la liga.`);
    }
    if (action === 'admin-withdraw') {
      const player = playerById(button.dataset.id);
      if (!player || !confirm(`¿Retirar a ${player.nombre}? Conserva su número; sus partidos pendientes pasan a W.O. a favor del rival.`)) return;
      return saveEnrollment(player.id, { retirado: true, retiradoEn: L.todayIso() }, `${player.nombre} fue retirado de la liga.`);
    }
    if (action === 'admin-rejoin') {
      const player = playerById(button.dataset.id);
      if (!player) return;
      return saveEnrollment(player.id, { inscrito: true, retirado: false, retiradoEn: '' }, `${player.nombre} vuelve a la liga.`);
    }
    if (action === 'admin-postpone') {
      const v = view();
      const desde = Number(document.getElementById('lgPostponeRound').value);
      const dias = Number(document.getElementById('lgPostponeDays').value);
      const motivo = document.getElementById('lgPostponeReason').value.trim().slice(0, 60);
      if (!desde || !dias) return toast('Elige la fecha y los días.', 'bad');
      const item = { id: `post_${Date.now().toString(36)}`, desde, dias, en: L.todayIso(), motivo };
      const list = [...(v.postergaciones || []), item];
      const before = L.getRoundWindow(season, desde, v.postergaciones);
      const after = L.getRoundWindow(season, desde, list);
      if (!confirm(`¿Postergar ${dias} días desde la Fecha ${desde}${motivo ? ` (${motivo})` : ''}?\n\nFecha ${desde}: del ${fmtLong(after.start)} al ${fmtLong(after.end)} (antes hasta el ${fmtLong(before.end)}). Todas las fechas siguientes se corren ${dias} días, en Damas y Varones, y se avisa por correo a todos los inscritos.`)) return;
      return savePostponements(list, `Listo: desde la Fecha ${desde} el calendario se corrió ${dias} días.`,
        { desde, dias, motivo, temporada: season.id });
    }
    if (action === 'admin-postpone-undo') {
      const v = view();
      const item = (v.postergaciones || []).find(p => p.id === button.dataset.id);
      if (!item || !confirm(`¿Deshacer «${postponementLabel(item)}»? El calendario vuelve a como estaba. No se manda correo: avisa tú a los jugadores si ya lo sabían.`)) return;
      return savePostponements(v.postergaciones.filter(p => p.id !== item.id), 'Postergación deshecha.');
    }
    if (action === 'admin-exception') {
      const a = playerById(button.dataset.a);
      const b = playerById(button.dataset.b);
      const input = document.querySelector(`[data-exception-date="${CSS.escape(`${button.dataset.a}|${button.dataset.b}`)}"]`);
      const date = input && input.value;
      if (!a || !b || !date) return toast('Indica la nueva fecha límite.', 'bad');
      if (!confirm(`¿Extender el plazo de ${a.nombre} vs ${b.nombre} hasta el ${fmtLong(date)}?`)) return;
      const enrollment = L.getEnrollment(a, season) || {};
      const excepciones = { ...(enrollment.excepciones || {}), [L.pairKey(a, b)]: date };
      return saveEnrollment(a.id, { excepciones }, 'Plazo extendido.');
    }
    if (action === 'admin-groups') {
      const v = view();
      const count = Number(document.getElementById('lgGroupCount').value) || 1;
      const mode = document.getElementById('lgGroupMode').value;
      const msg = count === 1
        ? `¿Quitar los grupos de ${GENDER_LABEL[v.gender]}? Volverán a jugar todos contra todos.`
        : `¿Repartir a los ${v.entrants.length} inscritos de ${GENDER_LABEL[v.gender]} en ${count} grupos según el ranking (${mode})? Después hay que sortear los partidos.`;
      if (!confirm(v.phase === 'inscripcion' ? msg : `La liga ya partió y esto cambia todos los cruces. ${msg}`)) return;
      const groups = count > 1 ? L.assignGroups(v.entrants, count, mode) : null;
      const patches = v.entrants.map(e => [e.id, { grupo: groups ? groups.get(e.key) || null : null, numero: null }]);
      delete state.groupDraft[v.gender];
      return saveMany(patches, count === 1 ? 'Grupos eliminados.' : `Listo: ${count} grupos armados según el ranking. Ahora sortea los partidos.`, 'Los grupos quedaron a medias; vuelve a armarlos.', () => {
        if (count === 1) return;
        state.tab = 'inscritos';
        state.revealGroups = true;
        setTimeout(() => {
          state.revealGroups = false;
          const panel = document.getElementById('lgView');
          if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 0);
      });
    }
    if (action === 'admin-draw') {
      const v = view();
      const scope = v.grouped ? ` dentro de cada uno de los ${v.groups.length} grupos` : '';
      const msg = v.phase === 'inscripcion'
        ? `¿Sortear los partidos de ${GENDER_LABEL[v.gender]} (${v.entrants.length} inscritos)${scope}?`
        : 'La liga ya partió. Sortear de nuevo cambia los cruces, incluidas fechas ya jugadas. ¿Continuar igual?';
      if (!confirm(msg)) return;
      const patches = v.groups.flatMap(group => {
        const order = group.entrants.map(e => e.id);
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        return order.map((id, index) => [id, { numero: index + 1 }]);
      });
      return saveMany(patches, 'Partidos sorteados. El fixture ya está actualizado.', 'El sorteo quedó incompleto; vuelve a intentarlo.');
    }
  }

  // Guarda varias inscripciones a la vez (grupos, sorteo).
  async function saveMany(patches, okMessage, failMessage, onSaved) {
    if (state.busy) return;
    state.busy = true;
    try {
      await Promise.all(patches.map(([id, patch]) => DB.saveLeagueEnrollmentCloud(id, season.field, patch, actor())
        .then(() => { const p = playerById(id); if (p) p[season.field] = { ...(p[season.field] || {}), ...patch }; })));
      toast(okMessage);
      if (onSaved) onSaved();
    } catch (err) {
      console.error(failMessage, err);
      toast(failMessage, 'bad');
    } finally {
      state.busy = false;
      render();
    }
  }

  async function onGroupChange(select) {
    if (!state.isAdmin) return;
    const player = playerById(select.dataset.groupFor);
    const grupo = Number(select.value) || null;
    if (!player || !grupo) return;
    if (!confirm(`¿Mover a ${player.nombre} al ${groupName(grupo)}?${view().phase !== 'inscripcion' ? ' La liga ya partió: cambian los cruces de ambos grupos.' : ''}`)) { render(); return; }
    return saveEnrollment(player.id, { grupo, numero: null }, `${player.nombre} pasó al ${groupName(grupo)}.`);
  }

  // ── Arranque ──────────────────────────────────────────────────────────
  function bindUi() {
    document.querySelector('.lg-segment').addEventListener('click', event => {
      const button = event.target.closest('button[data-gender]');
      if (!button) return;
      state.gender = button.dataset.gender;
      state.round = null;
      render();
    });
    document.querySelector('.lg-tabs').addEventListener('click', event => {
      const button = event.target.closest('button[data-tab]');
      if (!button) return;
      state.tab = button.dataset.tab;
      try { localStorage.setItem('uctenis_liga_tab', state.tab); } catch (e) {}
      render();
    });
    document.addEventListener('click', event => {
      const round = event.target.closest('.lg-round');
      if (round) { state.round = Number(round.dataset.round); render(); return; }
      const action = event.target.closest('[data-action]');
      if (action && action.closest('.lg-page')) onAction(action);
    });
    document.addEventListener('change', event => {
      const select = event.target.closest('select[data-group-for]');
      if (select) onGroupChange(select);
      const draft = event.target.closest('select[data-draft]');
      if (draft) {
        const current = state.groupDraft[state.gender] || {};
        state.groupDraft[state.gender] = { ...current, [draft.dataset.draft]: draft.dataset.draft === 'count' ? Number(draft.value) : draft.value };
        render();
      }
    });
  }

  async function load() {
    DB.seed();
    state.session = DB.getSession();
    const email = String(state.session?.email || '').toLowerCase();
    state.isAdmin = Boolean(state.session && (state.session.isAdmin === true || ADMIN_EMAILS.includes(email)));
    const [players, matches] = await Promise.allSettled([
      DB.isCloudConfigured() ? DB.getPlayersCloud() : Promise.resolve(DB.getUsers()),
      DB.isCloudConfigured() ? DB.getChallengesCloud() : Promise.resolve(DB.getChallenges())
    ]);
    state.players = players.status === 'fulfilled' ? players.value : DB.getUsers();
    state.matches = matches.status === 'fulfilled' ? matches.value : DB.getChallenges();
    state.me = findMe();
    const myGender = state.me ? L.entrantGender(state.me, L.getEnrollment(state.me, season)) : '';
    if (myGender) state.gender = myGender;
    state.loaded = true;
    render();
    loadProposals().then(handleIntent);

    // Tabla y fixture en vivo: cualquier resultado o inscripción se refleja
    // sin recargar.
    if (DB.isCloudConfigured()) {
      DB.addEventListener('players-updated', () => {
        state.players = DB.getCachedPlayersSnapshot() || state.players;
        state.me = findMe();
        if (!state.busy) render();
      });
      DB.addEventListener('challenges-updated', () => {
        state.matches = DB.getChallenges();
        if (!state.busy) render();
      });
      DB.initPlayersListener();
      DB.initChallengesListener();
    }
  }

  // liga.html#fixture abre directo esa sección; si no, la última visitada.
  const TABS = ['posiciones', 'fixture', 'inscritos', 'bases'];
  const hashTab = location.hash.slice(1);
  if (TABS.includes(hashTab)) state.tab = hashTab;
  else {
    try {
      const saved = localStorage.getItem('uctenis_liga_tab');
      if (TABS.includes(saved)) state.tab = saved;
    } catch (e) {}
  }
  bindUi();
  load().catch(err => {
    console.error('No se pudo cargar la liga:', err);
    document.getElementById('lgView').innerHTML = '<p class="lg-empty">No se pudo cargar la liga. Revisa tu conexión y recarga la página.</p>';
  });
})();
