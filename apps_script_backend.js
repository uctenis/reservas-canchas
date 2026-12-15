/**
 * UCTenis - Sistema de Reservas y Sincronización
 *
 * INSTRUCCIONES DE INSTALACIÓN:
 * 1. Ve a script.google.com y crea un nuevo proyecto.
 * 2. Pega todo este código en el archivo "Código.gs".
 * 3. Configura los IDs de los 4 calendarios de las canchas y el ID de tu Google Sheet con los miembros.
 * 4. Haz clic en "Implementar" -> "Nueva implementación".
 * 5. Selecciona tipo "Aplicación web".
 * 6. Ejecutar como: "Tú" y Quién tiene acceso: "Cualquier persona".
 * 7. Copia la "URL de la aplicación web" y ponla en tu archivo script.js como API_URL.
 *
 * FUNCIONES: las que terminan en "_" son internas y Apps Script las oculta
 * del menú "Ejecutar". En el menú quedan solo las de los activadores y las
 * que se corren a mano: doGet/doPost (la web), runDailyTrigger,
 * runBookingSyncTrigger, sendLeagueResultReminders, syncChallengesToFirestore,
 * installLeagueResultReminderTrigger y los avisos por correo (send*).
 * No les quites el "_": si una función interna aparece en el menú, cualquiera
 * con acceso al editor puede ejecutarla por error.
 */

// =======================================================
// ⚙️ CONFIGURACIÓN DEL SISTEMA
// =======================================================
const CONFIG = {
  SHEET_MIEMBROS_ID: "1daJNs_3BA8Enagm61KwBDZee3SFUer-zirRFW2ID_nE",

  FIREBASE_PROJECT_ID: "uctenis-club",
  FIREBASE_API_KEY: "AIzaSyDxNdwD8hHQmN2efhRwflL7RkpC-RFs3ow",

  ADMINS: {
    emails: ["uctenisclub@gmail.com", "dsilva@uct.cl"],
    names: ["UCTenis Club", "David Silva"]
  },
  ADMIN_PIN: "",
  // Comisión organizadora de la liga: administran solo las inscripciones,
  // grupos y sorteo del Campeonato de Liga (no el resto del sitio).
  LEAGUE_ADMIN_EMAILS: ["profesorbermudez@gmail.com"],

  MAIN_CALENDAR_ID: "e500541f01f115243cc82fdd8cb8af53885461cb6d91e8f6e2c22ed07557c23c@group.calendar.google.com",

  CALENDARS: {
    "cec1": "e500541f01f115243cc82fdd8cb8af53885461cb6d91e8f6e2c22ed07557c23c@group.calendar.google.com",
    "cec2": "e500541f01f115243cc82fdd8cb8af53885461cb6d91e8f6e2c22ed07557c23c@group.calendar.google.com",
    "cjp1": "e500541f01f115243cc82fdd8cb8af53885461cb6d91e8f6e2c22ed07557c23c@group.calendar.google.com",
    "cjp2": "e500541f01f115243cc82fdd8cb8af53885461cb6d91e8f6e2c22ed07557c23c@group.calendar.google.com"
  },

  COURT_NAMES: {
    "cec1": "CEC Cancha 1",
    "cec2": "CEC Cancha 2",
    "cjp1": "CJP Cancha 1",
    "cjp2": "CJP Cancha 2"
  },

  SLOTS: ['09:00','10:30','12:00','13:30','15:00','16:30','18:00','19:30','21:00'],

  COURT_SLOTS: {
    // 🚫 CEC 1 BLOQUEADA — mal estado de cancha (reactivar manualmente cuando esté lista)
    cec1: {
      1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 0: []
    },
    // 🚫 CEC 2 BLOQUEADA — mal estado de cancha (reactivar manualmente cuando esté lista)
    cec2: {
      1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 0: []
    },
    cjp1: {
      1: ['20:00'],
      2: ['18:00', '19:30', '21:00'],
      3: ['18:00', '19:30', '21:00'],
      4: ['18:00', '19:30', '21:00'],
      5: ['20:00'],
      6: ['09:00','10:30','12:00','13:30','15:00','16:30','18:00','19:30','21:00'],
      0: []
    },
    cjp2: {
      1: ['20:00'],
      2: ['18:00', '19:30', '21:00'],
      3: ['18:00', '19:30', '21:00'],
      4: ['18:00', '19:30', '21:00'],
      5: ['20:00'],
      6: ['09:00','10:30','12:00','13:30','15:00','16:30','18:00','19:30','21:00'],
      0: []
    }
  }
};

/**
 * Retorna el nombre legible de la cancha a partir de su ID.
 */
function getCourtName_(courtId) {
  if (text_(courtId).toLowerCase() === 'otro') return 'Otro lugar (fuera del club)';
  const map = (CONFIG && CONFIG.COURT_NAMES) || {
    cec1: 'CEC Cancha 1',
    cec2: 'CEC Cancha 2',
    cjp1: 'CJP Cancha 1',
    cjp2: 'CJP Cancha 2'
  };
  return map[text_(courtId).toLowerCase()] || text_(courtId).toUpperCase();
}

/**
 * Detecta a qué cancha pertenece un evento del calendario unificado
 * analizando el título, descripción o ubicación.
 *
 * En modo `strict` (usado donde una mala detección podría dejar una cancha
 * doblemente reservada) devuelve null cuando no hay coincidencia, en vez de
 * asumir 'cec1' — así el llamador puede fallar cerrado (tratar el evento
 * como ocupado en las 4 canchas) en lugar de liberar 3 canchas por error.
 */
function detectCourtFromEvent_(event, strict) {
  // Fallback: si no se detecta la cancha, asumimos cjp1 (las CEC están cerradas).
  const fallback = strict ? null : 'cjp1';
  if (!event) return fallback;
  const title = (event.getTitle() || '').toLowerCase();
  const desc = (event.getDescription() || '').toLowerCase();
  const loc = (event.getLocation() || '').toLowerCase();

  // 1. Tags directos entre corchetes o IDs exactos
  if (title.includes('[cec cancha 1]') || title.includes('[cec 1]') || title.includes('[cec1]') || loc.includes('cec cancha 1') || desc.includes('(cec1)') || desc.includes('cancha: cec cancha 1') || desc.includes('cancha: cec 1')) return 'cec1';
  if (title.includes('[cec cancha 2]') || title.includes('[cec 2]') || title.includes('[cec2]') || loc.includes('cec cancha 2') || desc.includes('(cec2)') || desc.includes('cancha: cec cancha 2') || desc.includes('cancha: cec 2')) return 'cec2';
  if (title.includes('[cjp cancha 1]') || title.includes('[cjp 1]') || title.includes('[cjp1]') || loc.includes('cjp cancha 1') || desc.includes('(cjp1)') || desc.includes('cancha: cjp cancha 1') || desc.includes('cancha: cjp 1')) return 'cjp1';
  if (title.includes('[cjp cancha 2]') || title.includes('[cjp 2]') || title.includes('[cjp2]') || loc.includes('cjp cancha 2') || desc.includes('(cjp2)') || desc.includes('cancha: cjp cancha 2') || desc.includes('cancha: cjp 2')) return 'cjp2';

  // 2. Coincidencias generales
  if (title.includes('cec 1') || title.includes('cec-1') || loc.includes('cec 1')) return 'cec1';
  if (title.includes('cec 2') || title.includes('cec-2') || loc.includes('cec 2')) return 'cec2';
  if (title.includes('cjp 1') || title.includes('cjp-1') || loc.includes('cjp 1')) return 'cjp1';
  if (title.includes('cjp 2') || title.includes('cjp-2') || loc.includes('cjp 2')) return 'cjp2';

  return fallback;
}

// =======================================================
// 🌐 PUNTO DE ENTRADA WEB (API)
// =======================================================

function doGet(e) {
  if (!e || !e.parameter) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      msg: "Ejecutado desde el editor de Apps Script o sin parámetros."
    })).setMimeType(ContentService.MimeType.JSON);
  }
  return handleRequest_(e.parameter);
}

function doPost(e) {
  if (!e) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      msg: "Petición POST vacía o ejecutada desde el editor de Apps Script."
    })).setMimeType(ContentService.MimeType.JSON);
  }
  let data = {};
  try {
    if (e.postData && e.postData.contents) {
      data = JSON.parse(e.postData.contents);
    } else {
      data = e.parameter || {};
    }
  } catch(err) {
    data = e.parameter || {};
  }
  return handleRequest_(data);
}

function handleRequest_(data) {
  try {
    let response = { ok: false, msg: "Acción no reconocida." };

    switch (data.action) {
      case "validate_member":        response = validateMember_(data.email); break;
      case "get_ranking":            response = getRanking_(); break;
      case "get_available_slots":    response = getAvailableSlotsCached_(data.date, data.idToken); break;
      case "create_booking":         response = createBooking_(data); break;
      case "cancel_booking":         response = cancelBooking_(data); break;
      case "get_user_bookings":      response = getUserBookings_(data); break;
      case "notify_challenge":       response = notifyChallengeRequest_(data); break;
      case "get_challenges":         response = getChallenges_(); break;
      case "create_challenge":       response = createChallenge_(data); break;
      case "respond_challenge":      response = respondChallenge_(data); break;
      case "submit_challenge_result":  response = submitChallengeResult_(data); break;
      case "confirm_challenge_result": response = confirmChallengeResult_(data); break;
      case "dispute_challenge_result": response = disputeChallengeResult_(data); break;
      case "admin_resolve_challenge_dispute": response = adminResolveChallengeDispute_(data); break;
      case "set_challenge_walkover":   response = setChallengeWalkover_(data); break;
      case "admin_free_special_slots": response = adminFreeSpecialSlots_(data); break;
      case "admin_remove_special_slots": response = adminRemoveSpecialSlots_(data); break;
      case "get_special_dates":      response = getSpecialDatesList_(); break;
      case "get_player_rut":         response = getPlayerRut_(data); break;
      case "save_player_rut":        response = savePlayerRut_(data); break;
      case "save_league_enrollment": response = saveLeagueEnrollment_(data); break;
      case "league_propose_slots":   response = leagueProposeSlots_(data); break;
      case "league_my_proposals":    response = leagueMyProposals_(data); break;
      case "league_get_proposal":    response = leagueGetProposal_(data); break;
      case "league_accept_proposal": response = leagueAcceptProposal_(data); break;
      case "league_admin_schedule":  response = leagueAdminSchedule_(data); break;
      case "admin_cancel_booking":   response = adminCancelBooking_(data); break;
      case "league_record_result":   response = leagueRecordResult_(data); break;
      case "league_notify_postponement": response = leagueNotifyPostponement_(data); break;
      case "league_remind_result":   response = leagueRemindResult_(data); break;
      case "save_schedule_config":   response = saveScheduleConfig_(data); break;
      case "get_schedule_config":    response = getScheduleConfigPublic_(data.idToken); break;
      case "get_tournaments":        response = getTournaments_(data); break;
      case "get_tournament":         response = getTournament_(data); break;
      case "admin_save_tournament":  response = adminSaveTournament_(data); break;
      case "admin_generate_bracket": response = adminGenerateTournamentBracket_(data); break;
      case "admin_schedule_match":   response = adminScheduleTournamentMatch_(data); break;
      case "admin_record_match":     response = adminRecordTournamentMatch_(data); break;
      case "admin_delete_tournament": response = adminDeleteTournament_(data); break;
      case "admin_permanently_delete_tournament": response = adminPermanentlyDeleteTournament_(data); break;
      // ── Funcionarios UCT ──
      case "admin_create_staff":     response = adminCreateStaff_(data); break;
      case "admin_migrate_user":     response = adminMigrateUser_(data); break;
      case "admin_get_court_bookings_week": response = adminGetCourtBookingsForWeek_(data); break;
    }

    return ContentService.createTextOutput(JSON.stringify(response))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, msg: "Error en el servidor: " + error.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

// =======================================================
// 📧 NOTIFICACIONES — DESAFÍOS
// =======================================================

function notifyChallengeRequest_(data) {
  const verifiedEmail = verifyGoogleIdToken_(data && data.idToken);
  if (!verifiedEmail || verifiedEmail !== text_(data.retadorEmail).toLowerCase()) {
    return { ok: false, msg: 'No tienes permiso para enviar esta invitación.' };
  }
  return notifyChallenge_(data);
}

function notifyChallenge_(data) {
  const retadoEmail = text_(data.retadoEmail);
  const retadorEmail = text_(data.retadorEmail);
  const retadoNombre = text_(data.retadoNombre) || 'jugador/a';
  const retadorNombre = text_(data.retadorNombre) || 'Un jugador';
  const fecha = text_(data.fecha) || 'fecha por coordinar';
  const fechaLabel = text_(data.fechaLabel) || fecha;
  const cancha = text_(data.cancha) || 'cancha por definir';
  const slot = text_(data.slot) || '';
  const retadoTelefono = text_(data.retadoTelefono);
  const isFriendly = text_(data.tipo) === 'amistoso';
  const isLeague = text_(data.tipo) === 'liga';

  if (!retadoEmail) return { ok: false, msg: 'Correo del jugador retado no proporcionado.' };

  const calendarResult = createChallengeCalendarInvite_({
    challengeId: text_(data.id || data.challengeId),
    retadorNombre: retadorNombre,
    retadorEmail: retadorEmail,
    retadoNombre: retadoNombre,
    retadoEmail: retadoEmail,
    fecha: fecha,
    fechaLabel: fechaLabel,
    slot: slot,
    cancha: cancha,
    courtId: text_(data.courtId),
    bookingId: text_(data.bookingId),
    tipo: text_(data.tipo)
  });

  const rankingUrl = 'https://uctenis.github.io/reservas-canchas/ranking.html';
  const headline = isLeague ? '¡Agendaron tu partido del Campeonato de Liga!'
    : (isFriendly ? '¡Tienes una invitación a un amistoso!' : '¡Tienes un nuevo desafío!');
  const introLine = isLeague
    ? '<strong>' + retadorNombre + '</strong> propuso día, hora y cancha para su partido de la fecha del Campeonato de Liga.'
    : (isFriendly
      ? '<strong>' + retadorNombre + '</strong> reservó un partido amistoso contigo en UCTenis.'
      : '<strong>' + retadorNombre + '</strong> te ha retado en el ranking UCTenis.');
  const ctaLabel = isLeague ? 'Aceptar o Rechazar partido de liga'
    : (isFriendly ? 'Aceptar o Rechazar amistoso' : 'Aceptar o Rechazar desafío');
  const subjectLabel = isLeague
    ? '🎾 Liga UCTenis: ' + retadorNombre + ' vs ' + retadoNombre + ' — confirma el partido'
    : (isFriendly
      ? '🎾 Invitación amistoso UCTenis: ' + retadorNombre + ' vs ' + retadoNombre
      : '🎾 ¡Te desafían en UCTenis! ' + retadorNombre + ' te reta');
  const slotLine = slot ? '<tr><td style="padding:6px 12px;color:#555;">Hora</td><td style="padding:6px 12px;font-weight:600;">' + slot + '</td></tr>' : '';
  const calendarLine = calendarResult.ok
    ? (calendarResult.pending
      ? '<p style="color:#e67e22;margin:0 0 8px;">⏳ La invitación de Google Calendar está en proceso de sincronización.</p>'
      : '<p style="color:#27ae60;margin:0 0 8px;">✅ También se envió una invitación de Google Calendar.</p>')
    : '<p style="color:#e74c3c;margin:0 0 8px;">⚠️ No se pudo crear la invitación Calendar: ' + calendarResult.msg + '</p>';

  const htmlBody = [
    '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
    '  <div style="background:#1a6b3a;padding:24px;text-align:center;">',
    '    <h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
    '    <p style="color:#c8e6c9;margin:6px 0 0;">' + headline + '</p>',
    '  </div>',
    '  <div style="padding:24px;">',
    '    <p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + retadoNombre + '</strong>,</p>',
    '    <p style="margin:0 0 16px;">' + introLine + '</p>',
    '    <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
    '      <tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Fecha</td><td style="padding:6px 12px;font-weight:600;">' + fechaLabel + '</td></tr>',
    '      <tr><td style="padding:6px 12px;color:#555;">Cancha</td><td style="padding:6px 12px;font-weight:600;">' + cancha + '</td></tr>',
    slotLine,
    '    </table>',
    calendarLine,
    '    <div style="text-align:center;margin:20px 0;">',
    '      <a href="' + rankingUrl + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">' + ctaLabel + '</a>',
    '    </div>',
    '    <p style="color:#888;font-size:12px;margin:16px 0 0;">UCTenis — Plataforma de ranking universitario</p>',
    '  </div>',
    '</div>'
  ].join('\n');

  let retadoMail = { ok: false, msg: 'Sin correo del invitado.' };
  let retadorMail = { ok: true, skipped: true };
  try {
    MailApp.sendEmail({
      to: retadoEmail,
      subject: subjectLabel,
      htmlBody: htmlBody,
      name: 'UCTenis Club',
      replyTo: (CONFIG.ADMINS.emails || [])[0] || ''
    });
    retadoMail = { ok: true };
  } catch (mailError) {
    retadoMail = { ok: false, msg: mailError.message };
  }

  if (retadorEmail && retadorEmail.toLowerCase() !== retadoEmail.toLowerCase()) {
    const confirmationTitle = isLeague ? 'Partido de liga enviado' : (isFriendly ? 'Amistoso enviado' : 'Desafío enviado');
    const confirmationBody = [
      '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
      '<div style="background:#1a6b3a;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
      '<p style="color:#c8e6c9;margin:6px 0 0;">✅ ' + confirmationTitle + '</p></div>',
      '<div style="padding:24px;"><p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + retadorNombre + '</strong>,</p>',
      '<p style="margin:0 0 16px;">Tu invitación a <strong>' + retadoNombre + '</strong> fue registrada correctamente.</p>',
      '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
      '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Fecha</td><td style="padding:6px 12px;font-weight:600;">' + fechaLabel + '</td></tr>',
      '<tr><td style="padding:6px 12px;color:#555;">Cancha</td><td style="padding:6px 12px;font-weight:600;">' + cancha + '</td></tr>',
      slot ? '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Hora</td><td style="padding:6px 12px;font-weight:600;">' + slot + '</td></tr>' : '',
      '</table><p style="color:#555;">Te avisaremos cuando ' + retadoNombre + ' acepte o rechace.</p>',
      '<div style="text-align:center;margin:20px 0;"><a href="' + rankingUrl + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;">Ver mis partidos</a></div>',
      '<p style="color:#888;font-size:12px;">UCTenis — Plataforma de ranking universitario</p></div></div>'
    ].join('');
    try {
      MailApp.sendEmail({
        to: retadorEmail,
        subject: '✅ UCTenis: ' + confirmationTitle + ' a ' + retadoNombre,
        htmlBody: confirmationBody,
        name: 'UCTenis Club',
        replyTo: (CONFIG.ADMINS.emails || [])[0] || ''
      });
      retadorMail = { ok: true };
    } catch (mailError) {
      retadorMail = { ok: false, msg: mailError.message };
    }
  }

  const waText = isLeague
    ? '🎾 ¡Hola ' + retadoNombre + '! ' + retadorNombre + ' agendó nuestro partido del Campeonato de Liga UCTenis: ' + fechaLabel + (slot ? ', ' + slot : '') + ' en ' + cancha + '. Acepta o rechaza en: ' + rankingUrl
    : isFriendly
    ? '🎾 ¡Hola ' + retadoNombre + '! ' + retadorNombre + ' reservó un amistoso contigo en UCTenis. Fecha: ' + fechaLabel + (slot ? ', ' + slot : '') + ' en ' + cancha + '. Acepta o rechaza en: ' + rankingUrl
    : '🎾 ¡Hola ' + retadoNombre + '! ' + retadorNombre + ' te ha retado en UCTenis. Fecha: ' + fechaLabel + (slot ? ', ' + slot : '') + ' en ' + cancha + '. Acepta o rechaza en: ' + rankingUrl;
  const cleanPhone = retadoTelefono.replace(/[^0-9]/g, '');
  const whatsappUrl = cleanPhone ? 'https://wa.me/' + cleanPhone + '?text=' + encodeURIComponent(waText) : '';

  const notificationOk = retadoMail.ok && retadorMail.ok && calendarResult.ok;
  return {
    ok: notificationOk,
    msg: notificationOk
      ? (calendarResult.pending ? 'Ambos jugadores fueron notificados; Calendar se sincronizará automáticamente.' : 'Ambos jugadores fueron notificados y agregados a Calendar.')
      : (!retadoMail.ok ? 'No se pudo enviar el correo al jugador invitado.'
        : (!retadorMail.ok ? 'No se pudo enviar la confirmación al jugador que invitó.' : 'No se pudo agregar a ambos jugadores a Calendar.')),
    calendar: calendarResult,
    emails: { retado: retadoMail, retador: retadorMail },
    whatsappUrl: whatsappUrl
  };
}

/**
 * Correo doble: uno personalizado al ganador (¡felicitaciones!) y otro al perdedor.
 */
function notifyResult_(data) {
  const ganadorNombre = text_(data.ganadorNombre) || 'El ganador';
  const ganadorEmail = text_(data.ganadorEmail);
  const perdedorNombre = text_(data.perdedorNombre) || 'El perdedor';
  const perdedorEmail = text_(data.perdedorEmail);
  const marcador = text_(data.marcador) || 'sin marcador';
  const fecha = text_(data.fecha) || '';
  const cancha = text_(data.cancha) || '';
  const isLeague = text_(data.tipo) === 'liga';
  const matchLabel = isLeague ? 'partido de liga' : 'desafío';

  if (!perdedorEmail && !ganadorEmail) return { ok: false, msg: 'Correos de los jugadores no proporcionados.' };

  const RANKING_URL = 'https://uctenis.github.io/reservas-canchas/ranking.html#desafios';
  const fechaRow = fecha ? '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Fecha</td><td style="padding:6px 12px;font-weight:600;">' + fecha + '</td></tr>' : '';
  const canchaRow = cancha ? '<tr><td style="padding:6px 12px;color:#555;">Cancha</td><td style="padding:6px 12px;font-weight:600;">' + cancha + '</td></tr>' : '';
  const deliveries = {
    perdedor: { ok: !perdedorEmail, skipped: !perdedorEmail },
    ganador: { ok: !ganadorEmail, skipped: !ganadorEmail }
  };

  // ── Correo al PERDEDOR ──────────────────────────────────────────────────────
  if (perdedorEmail) {
    const body = [
      '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
      '<div style="background:#1a6b3a;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
      '<p style="color:#c8e6c9;margin:6px 0 0;">Resultado de tu ' + matchLabel + '</p></div>',
      '<div style="padding:24px;">',
      '<p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + perdedorNombre + '</strong>,</p>',
      '<p style="margin:0 0 16px;">Se registró el resultado de tu ' + matchLabel + ' contra <strong>' + ganadorNombre + '</strong>.</p>',
      '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
      fechaRow, canchaRow,
      '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Marcador</td><td style="padding:6px 12px;font-weight:600;">' + marcador + '</td></tr>',
      '<tr><td style="padding:6px 12px;color:#555;">Ganador</td><td style="padding:6px 12px;font-weight:600;color:#1a6b3a;">' + ganadorNombre + '</td></tr>',
      '</table>',
      '<p style="margin:0 0 16px;color:#555;">Si el resultado no es correcto, puedes disputarlo en la página de ranking.</p>',
      '<div style="text-align:center;margin:20px 0;"><a href="' + RANKING_URL + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">Ver Ranking / Disputar</a></div>',
      '<p style="color:#888;font-size:12px;margin:16px 0 0;">UCTenis — Plataforma de ranking universitario</p>',
      '</div></div>'
    ].join('');
    try {
      MailApp.sendEmail({ to: perdedorEmail, subject: '🎾 Resultado UCTenis: ' + ganadorNombre + ' venció a ' + perdedorNombre, htmlBody: body, name: 'UCTenis Club' });
      deliveries.perdedor = { ok: true };
    } catch(e) {
      deliveries.perdedor = { ok: false, msg: e.message };
      console.warn('notifyResult perdedor error:', e.message);
    }
  }

  // ── Correo al GANADOR ───────────────────────────────────────────────────────
  if (ganadorEmail) {
    const body = [
      '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
      '<div style="background:#1a6b3a;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
      '<p style="color:#c8e6c9;margin:6px 0 0;">🏆 ¡Victoria registrada!</p></div>',
      '<div style="padding:24px;">',
      '<p style="font-size:16px;margin:0 0 16px;">¡Felicitaciones <strong>' + ganadorNombre + '</strong>! 🎉</p>',
      '<p style="margin:0 0 16px;">Ganaste tu ' + matchLabel + ' contra <strong>' + perdedorNombre + '</strong>. Pendiente de confirmación por tu rival (24 horas).</p>',
      '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
      fechaRow, canchaRow,
      '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Marcador</td><td style="padding:6px 12px;font-weight:600;">' + marcador + '</td></tr>',
      '<tr><td style="padding:6px 12px;color:#555;">Resultado</td><td style="padding:6px 12px;font-weight:600;color:#1a6b3a;">✅ Victoria</td></tr>',
      '</table>',
      '<p style="margin:0 0 16px;color:#555;">Si tu rival no confirma en 24 horas, el resultado se acepta automáticamente.</p>',
      '<div style="text-align:center;margin:20px 0;"><a href="' + RANKING_URL + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">Ver Ranking</a></div>',
      '<p style="color:#888;font-size:12px;margin:16px 0 0;">UCTenis — Plataforma de ranking universitario</p>',
      '</div></div>'
    ].join('');
    try {
      MailApp.sendEmail({ to: ganadorEmail, subject: '🏆 ¡Ganaste tu ' + matchLabel + ' UCTenis! vs ' + perdedorNombre, htmlBody: body, name: 'UCTenis Club' });
      deliveries.ganador = { ok: true };
    } catch(e) {
      deliveries.ganador = { ok: false, msg: e.message };
      console.warn('notifyResult ganador error:', e.message);
    }
  }

  const ok = deliveries.perdedor.ok && deliveries.ganador.ok;
  return { ok: ok, emails: deliveries, msg: ok ? 'Resultado notificado a ambos jugadores.' : 'El resultado se guardó, pero falló uno de los correos.' };
}

/**
 * Notifica a los admins cuando se disputa un resultado.
 * También notifica al jugador que ingresó el marcador (el contrario del disputante).
 */
function notifyDispute_(data) {
  const challengeId = text_(data.challengeId);
  const disputanteNombre = text_(data.disputanteNombre) || 'Un jugador';
  const disputanteEmail = text_(data.disputanteEmail);
  const contrarioNombre = text_(data.contrarioNombre) || 'su oponente';
  const contrarioEmail = text_(data.contrarioEmail);
  const marcador = text_(data.marcador) || 'sin marcador';
  const fecha = text_(data.fecha) || '';

  const adminEmails = (CONFIG.ADMINS.emails || []).filter(Boolean).join(',');
  if (!adminEmails) return { ok: false, msg: 'No hay correos de administrador configurados.' };

  const rankingUrl = 'https://uctenis.github.io/reservas-canchas/ranking.html#desafios';

  // Correo a admins
  const htmlBodyAdmin = [
    '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
    '  <div style="background:#c0392b;padding:24px;text-align:center;">',
    '    <h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis — Disputa de Resultado</h1>',
    '  </div>',
    '  <div style="padding:24px;">',
    '    <p style="font-size:16px;margin:0 0 16px;">Un jugador ha disputado un resultado registrado.</p>',
    '    <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
    '      <tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Disputante</td><td style="padding:6px 12px;font-weight:600;">' + disputanteNombre + (disputanteEmail ? ' &lt;' + disputanteEmail + '&gt;' : '') + '</td></tr>',
    '      <tr><td style="padding:6px 12px;color:#555;">Contrario</td><td style="padding:6px 12px;font-weight:600;">' + contrarioNombre + '</td></tr>',
    '      <tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Marcador disputado</td><td style="padding:6px 12px;font-weight:600;">' + marcador + '</td></tr>',
    fecha ? '      <tr><td style="padding:6px 12px;color:#555;">Fecha del desafío</td><td style="padding:6px 12px;font-weight:600;">' + fecha + '</td></tr>' : '',
    challengeId ? '      <tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">ID Desafío</td><td style="padding:6px 12px;font-family:monospace;">' + challengeId + '</td></tr>' : '',
    '    </table>',
    '    <div style="text-align:center;margin:20px 0;">',
    '      <a href="' + rankingUrl + '" style="background:#c0392b;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">Revisar en Ranking</a>',
    '    </div>',
    '    <p style="color:#888;font-size:12px;margin:16px 0 0;">UCTenis — Notificación automática del sistema</p>',
    '  </div>',
    '</div>'
  ].join('\n');

  MailApp.sendEmail({
    to: adminEmails,
    subject: '⚠️ Disputa de resultado UCTenis: ' + disputanteNombre + ' vs ' + contrarioNombre,
    htmlBody: htmlBodyAdmin,
    name: 'UCTenis'
  });

  // Correo al contrario (quien registró el marcador), si tiene email
  if (contrarioEmail && contrarioEmail !== disputanteEmail) {
    try {
      const htmlBodyContrario = [
        '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
        '<div style="background:#c0392b;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
        '<p style="color:#fad7d7;margin:6px 0 0;">⚠️ Tu resultado fue disputado</p></div>',
        '<div style="padding:24px;">',
        '<p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + contrarioNombre + '</strong>,</p>',
        '<p style="margin:0 0 16px;"><strong>' + disputanteNombre + '</strong> ha disputado el resultado que registraste. Los administradores lo revisarán pronto.</p>',
        '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
        '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Marcador disputado</td><td style="padding:6px 12px;font-weight:600;">' + marcador + '</td></tr>',
        fecha ? '<tr><td style="padding:6px 12px;color:#555;">Fecha del desafío</td><td style="padding:6px 12px;font-weight:600;">' + fecha + '</td></tr>' : '',
        '</table>',
        '<div style="text-align:center;margin:20px 0;"><a href="' + rankingUrl + '" style="background:#c0392b;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">Ver Ranking</a></div>',
        '<p style="color:#888;font-size:12px;">UCTenis — Notificación automática del sistema</p>',
        '</div></div>'
      ].join('');
      MailApp.sendEmail({ to: contrarioEmail, subject: '⚠️ UCTenis: ' + disputanteNombre + ' disputó tu resultado', htmlBody: htmlBodyContrario, name: 'UCTenis Club' });
    } catch(e) { console.warn('notifyDispute contrario email error:', e.message); }
  }

  return { ok: true };
}

/**
 * Notifica al retador cuando el retado acepta o rechaza su desafío.
 */
function notifyChallengeResponse_(challenge, nuevoStatus) {
  const retadorEmail = text_(challenge.retadorEmail);
  if (!retadorEmail) return;
  const retadorNombre = text_(challenge.retadorNombre) || 'jugador';
  const retadoNombre = text_(challenge.retadoNombre) || 'tu rival';
  const fecha = text_(challenge.fecha) || '';
  const cancha = text_(challenge.cancha) || '';
  const slot = text_(challenge.slot) || '';
  const isFriendly = text_(challenge.tipo) === 'amistoso';
  const isLeague = text_(challenge.tipo) === 'liga';
  const tipoLabel = isLeague ? 'partido de liga' : (isFriendly ? 'amistoso' : 'desafío');
  const aceptado = nuevoStatus === 'aceptado';
  const RANKING_URL = 'https://uctenis.github.io/reservas-canchas/ranking.html#desafios';

  const headline = aceptado ? '✅ ¡Tu ' + tipoLabel + ' fue aceptado!' : '❌ Tu ' + tipoLabel + ' fue rechazado';
  const subject = aceptado
    ? '🎾 UCTenis: ' + retadoNombre + ' aceptó tu ' + tipoLabel
    : '🎾 UCTenis: ' + retadoNombre + ' rechazó tu ' + tipoLabel;
  const intro = aceptado
    ? '<strong>' + retadoNombre + '</strong> aceptó tu ' + tipoLabel + '. ¡Prepárate para jugar!'
    : '<strong>' + retadoNombre + '</strong> rechazó tu ' + tipoLabel + '. La reserva de cancha fue liberada.';
  const extra = aceptado
    ? '<p style="margin:0 0 16px;color:#555;">La cancha ya está reservada. Recuerda presentarte 5 minutos antes.</p>'
    : (isLeague
      ? '<p style="margin:0 0 16px;color:#555;">Coordinen otro día dentro del plazo de la fecha: si no se juega a tiempo es W.O. para ambos.</p>'
      : '<p style="margin:0 0 16px;color:#555;">Puedes desafiar a otro jugador desde la página de ranking.</p>');

  try {
    const htmlBody = [
      '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
      '<div style="background:#1a6b3a;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
      '<p style="color:#c8e6c9;margin:6px 0 0;">' + headline + '</p></div>',
      '<div style="padding:24px;">',
      '<p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + retadorNombre + '</strong>,</p>',
      '<p style="margin:0 0 16px;">' + intro + '</p>',
      '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
      '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Rival</td><td style="padding:6px 12px;font-weight:600;">' + retadoNombre + '</td></tr>',
      fecha ? '<tr><td style="padding:6px 12px;color:#555;">Fecha</td><td style="padding:6px 12px;font-weight:600;">' + fecha + '</td></tr>' : '',
      cancha ? '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Cancha</td><td style="padding:6px 12px;font-weight:600;">' + cancha + '</td></tr>' : '',
      slot ? '<tr><td style="padding:6px 12px;color:#555;">Hora</td><td style="padding:6px 12px;font-weight:600;">' + slot + '</td></tr>' : '',
      '</table>',
      extra,
      '<div style="text-align:center;margin:20px 0;"><a href="' + RANKING_URL + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">Ver mis desafíos</a></div>',
      '<p style="color:#888;font-size:12px;margin:16px 0 0;">UCTenis — Plataforma de ranking universitario</p>',
      '</div></div>'
    ].join('');
    MailApp.sendEmail({ to: retadorEmail, subject: subject, htmlBody: htmlBody, name: 'UCTenis Club' });
  } catch (err) {
    console.warn('notifyChallengeResponse error:', err.message);
  }
}

// =======================================================
// 🏗️ SLOTS ESPECIALES (ADMIN)
// =======================================================

/**
 * Crea/actualiza una fecha especial: una sola fecha (fecha) o un rango
 * (fechaInicio/fechaFin, inclusive, máximo 60 días). Cada llamada genera un
 * groupId compartido por todas las filas (fecha × cancha) que crea, para
 * poder mostrarlas como un solo período y borrarlas de una vez.
 */
function adminFreeSpecialSlots_(data) {
  if (!isAdminRequest_(data)) {
    return { ok: false, msg: 'Acceso reservado al administrador.' };
  }

  const courts = data.courts;
  if (!Array.isArray(courts) || courts.length === 0) {
    return { ok: false, msg: 'Debes proporcionar al menos una cancha.' };
  }

  const fechaInicio = normalizeAdminDateInput_(data.fechaInicio || data.fecha);
  const fechaFin = normalizeAdminDateInput_(data.fechaFin || data.fecha);
  if (!fechaInicio || !/^\d{4}-\d{2}-\d{2}$/.test(fechaInicio) || !fechaFin || !/^\d{4}-\d{2}-\d{2}$/.test(fechaFin)) {
    return { ok: false, msg: 'Fecha inválida. Usa formato YYYY-MM-DD.' };
  }

  const startDate = new Date(fechaInicio + 'T00:00:00Z');
  const endDate = new Date(fechaFin + 'T00:00:00Z');
  if (endDate < startDate) {
    return { ok: false, msg: 'La fecha de término no puede ser anterior a la de inicio.' };
  }
  const dayMs = 24 * 60 * 60 * 1000;
  const totalDays = Math.round((endDate - startDate) / dayMs) + 1;
  if (totalDays > 60) {
    return { ok: false, msg: 'El rango no puede superar los 60 días.' };
  }

  const tipo = text_(data.type) === 'closed' ? 'closed' : 'all_day';
  const desc = text_(data.desc);
  const groupId = 'sp_' + new Date().getTime().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const calendarEvents = createSpecialPeriodCalendarEvents_({ groupId, courts, tipo, desc, fechaInicio, fechaFin });

  const ss = SpreadsheetApp.openById(CONFIG.SHEET_MIEMBROS_ID);
  let sheet = ss.getSheetByName('horarios_especiales');
  if (!sheet) {
    sheet = ss.insertSheet('horarios_especiales');
    sheet.getRange(1, 1, 1, 6).setValues([['fecha', 'courtId', 'tipo', 'descripcion', 'groupId', 'calendarEventIds']]);
    // Forzar la columna de fecha a texto plano: si no, Sheets auto-convierte
    // el ISO string ('2026-08-20') a un valor Date y las comparaciones por
    // string (en getAvailableSlots, etc.) dejan de coincidir silenciosamente.
    // Solo hace falta al crear la hoja; reaplicarlo a toda la columna en cada
    // guardado (hasta 1000 filas) era el motivo de que esto fuera lento.
    sheet.getRange(2, 1, sheet.getMaxRows() - 1, 1).setNumberFormat('@');
  } else if (sheet.getLastColumn() < 6) {
    sheet.getRange(1, 5).setValue('groupId');
    sheet.getRange(1, 6).setValue('calendarEventIds');
  }

  if (sheet.getLastColumn() >= 5 && sheet.getRange(1, 6).getValue() === '') {
    sheet.getRange(1, 6).setValue('calendarEventIds');
  }

  const existing = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues() : [];
  const existingIndex = {};
  existing.forEach(function(row, i) {
    existingIndex[dateCellToStr_(row[0], ss) + '|' + text_(row[1])] = i + 2; // número real de fila en la hoja
  });

  const validCourts = courts.map(text_).filter(Boolean);
  const rowsToAppend = [];
  let updated = 0;

  for (let i = 0; i < totalDays; i++) {
    const d = new Date(startDate.getTime() + i * dayMs);
    const fecha = Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
    validCourts.forEach(function(courtId) {
      const rowNumber = existingIndex[fecha + '|' + courtId];
      if (rowNumber) {
        // Reafirma el formato de texto solo en esta celda puntual (por si la
        // hoja es anterior a este fix y la fecha original quedó como Date).
        sheet.getRange(rowNumber, 1).setNumberFormat('@');
        sheet.getRange(rowNumber, 1, 1, 6).setValues([[fecha, courtId, tipo, desc, groupId, calendarEvents[courtId] || '']]);
        updated++;
      } else {
        rowsToAppend.push([fecha, courtId, tipo, desc, groupId, calendarEvents[courtId] || '']);
      }
    });
  }

  if (rowsToAppend.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rowsToAppend.length, 1).setNumberFormat('@');
    sheet.getRange(startRow, 1, rowsToAppend.length, 6).setValues(rowsToAppend);
  }
  forgetSpecialDates_();

  return { ok: true, saved: updated + rowsToAppend.length, groupId: groupId, dias: totalDays, calendar: calendarEvents };
}

function normalizeAdminDateInput_(value) {
  const raw = text_(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const match = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  return match ? match[3] + '-' + match[2] + '-' + match[1] : raw;
}

function createSpecialPeriodCalendarEvents_(period) {
  const result = {};
  let calendar;
  try { calendar = CalendarApp.getCalendarById(CONFIG.MAIN_CALENDAR_ID); } catch (error) {
    console.warn('No se pudo abrir el calendario maestro para fechas especiales:', error.message);
    return result;
  }
  if (!calendar) return result;
  const start = new Date(period.fechaInicio + 'T00:00:00Z');
  const endExclusive = new Date(period.fechaFin + 'T00:00:00Z');
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  const typeLabel = period.tipo === 'closed' ? 'CERRADO' : 'DISPONIBILIDAD ESPECIAL';
  const courtList = Array.isArray(period.courts) ? period.courts.map(text_).filter(Boolean) : [];
  courtList.forEach(function(courtId) {
    const courtName = getCourtName_(courtId);
    const title = '[' + courtName + '] ' + typeLabel + ' - UCTenis';
    const description = [
      'Bloqueo administrativo de disponibilidad UCTenis.',
      'Estado: ' + typeLabel,
      'Cancha: ' + courtName + ' (' + courtId + ')',
      'Período: ' + period.fechaInicio + ' al ' + period.fechaFin,
      period.desc ? 'Motivo: ' + period.desc : '',
      'Grupo: ' + period.groupId
    ].filter(Boolean).join('\n');
    try {
      const event = calendar.createAllDayEvent(title, start, endExclusive, { description, location: courtName });
      result[courtId] = event.getId();
    } catch (error) {
      console.warn('No se pudo crear evento para ' + courtId + ':', error.message);
    }
  });
  return result;
}

// Evento creado por createSpecialPeriodCalendarEvents (ver su descripción)
function isSpecialPeriodMirrorEvent_(event) {
  try {
    return (event.getDescription() || '').toLowerCase().indexOf('bloqueo administrativo de disponibilidad uctenis') >= 0;
  } catch (e) {
    return false;
  }
}

// Borra del calendario todos los eventos de un período especial buscándolos
// por su "Grupo:" en la descripción; cubre los que no quedaron registrados
// en la planilla (columna calendarEventIds vacía).
function deleteSpecialPeriodEventsByGroup_(groupId, fechaInicio, fechaFin) {
  if (!groupId || !fechaInicio || !fechaFin) return 0;
  let removed = 0;
  try {
    const calendar = CalendarApp.getCalendarById(CONFIG.MAIN_CALENDAR_ID);
    if (!calendar) return 0;
    const start = new Date(fechaInicio + 'T00:00:00Z');
    start.setUTCDate(start.getUTCDate() - 1);
    const end = new Date(fechaFin + 'T00:00:00Z');
    end.setUTCDate(end.getUTCDate() + 2);
    const marker = 'grupo: ' + text_(groupId).toLowerCase();
    calendar.getEvents(start, end).forEach(function(event) {
      if ((event.getDescription() || '').toLowerCase().indexOf(marker) < 0) return;
      try { event.deleteEvent(); removed++; } catch (e) { console.warn('No se pudo borrar evento de período:', e.message); }
    });
  } catch (error) {
    console.warn('No se pudieron buscar los eventos del período ' + groupId + ':', error.message);
  }
  return removed;
}

function deleteSpecialPeriodCalendarEvents_(eventIds) {
  String(eventIds || '').split(',').map(text_).filter(Boolean).forEach(function(eventId) {
    try {
      const calendar = CalendarApp.getCalendarById(CONFIG.MAIN_CALENDAR_ID);
      const event = calendar && calendar.getEventById(eventId);
      if (event) event.deleteEvent();
    } catch (error) {
      console.warn('No se pudo eliminar el evento de fecha especial:', error.message);
    }
  });
}

/** Elimina un período completo (por groupId) o, para entradas antiguas sin
 * groupId, una sola fila puntual (fecha + cancha). */
function adminRemoveSpecialSlots_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };

  const ss = SpreadsheetApp.openById(CONFIG.SHEET_MIEMBROS_ID);
  const sheet = ss.getSheetByName('horarios_especiales');
  if (!sheet) return { ok: true, removed: 0 };

  const groupId = text_(data.groupId);
  const fecha = text_(data.fecha);
  const courtId = text_(data.courtId);
  if (!groupId && (!fecha || !courtId)) {
    return { ok: false, msg: 'Se requiere groupId, o fecha y cancha.' };
  }

  const values = sheet.getDataRange().getValues();
  let removed = 0;
  const eventIds = [];
  let firstDate = '', lastDate = '';
  for (let i = values.length - 1; i >= 1; i--) {
    const matches = groupId
      ? text_(values[i][4]) === groupId
      : (dateCellToStr_(values[i][0], ss) === fecha && text_(values[i][1]) === courtId);
    if (matches) {
      const rowDate = dateCellToStr_(values[i][0], ss);
      if (rowDate && (!firstDate || rowDate < firstDate)) firstDate = rowDate;
      if (rowDate && (!lastDate || rowDate > lastDate)) lastDate = rowDate;
      if (values[i][5]) eventIds.push(values[i][5]);
      sheet.deleteRow(i + 1);
      removed++;
    }
  }
  eventIds.forEach(function(ids) { deleteSpecialPeriodCalendarEvents_(ids); });
  if (groupId) deleteSpecialPeriodEventsByGroup_(groupId, firstDate, lastDate);
  if (removed) forgetSpecialDates_();
  return { ok: true, removed: removed };
}

/**
 * Lee las fechas especiales guardadas y las agrupa por groupId (cada grupo
 * es un período de uno o más días creado en una sola acción). Las filas
 * antiguas sin groupId (de antes de este cambio) se muestran cada una como
 * su propio período de 1 día.
 */
function getSpecialDatesList_() {
  const ss = SpreadsheetApp.openById(CONFIG.SHEET_MIEMBROS_ID);
  const sheet = ss.getSheetByName('horarios_especiales');
  if (!sheet || sheet.getLastRow() < 2) return { ok: true, periods: [] };

  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
  const groups = {};
  let ungroupedCounter = 0;

  values.forEach(function(row) {
    const fecha = dateCellToStr_(row[0], ss);
    const courtId = text_(row[1]);
    if (!fecha || !courtId) return;
    const tipo = text_(row[2]);
    const desc = text_(row[3]);
    const groupId = text_(row[4]) || ('_ug_' + (ungroupedCounter++) + '_' + fecha + '_' + courtId);

    if (!groups[groupId]) {
      groups[groupId] = { groupId: groupId, fechaInicio: fecha, fechaFin: fecha, tipo: tipo, desc: desc, courts: [] };
    }
    const g = groups[groupId];
    if (fecha < g.fechaInicio) g.fechaInicio = fecha;
    if (fecha > g.fechaFin) g.fechaFin = fecha;
    if (g.courts.indexOf(courtId) < 0) g.courts.push(courtId);
  });

  const periods = Object.keys(groups)
    .map(function(k) { return groups[k]; })
    .sort(function(a, b) { return a.fechaInicio < b.fechaInicio ? -1 : (a.fechaInicio > b.fechaInicio ? 1 : 0); });

  return { ok: true, periods: periods };
}

// =======================================================
// 📅 INVITACIÓN CALENDAR PARA DESAFÍOS
// =======================================================

function createChallengeCalendarInvite_(data) {
  const fecha = text_(data.fecha);
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return { ok: false, msg: 'Fecha no valida.' };
  }

  try {
    const slot = text_(data.slot);
    const guestList = [text_(data.retadorEmail), text_(data.retadoEmail)].filter(Boolean);
    const guests = guestList.join(',');
    const isFriendly = text_(data.tipo) === 'amistoso';
    const isLeague = text_(data.tipo) === 'liga';
    // Igual que en detectCourtFromEvent: si no llega courtId, jamás asumir
    // una cancha CEC (bloqueadas por mal estado) — el fallback es cjp1.
    const isElsewhere = text_(data.courtId).toLowerCase() === 'otro' || (!text_(data.courtId) && text_(data.cancha) && !/cjp|cec/i.test(text_(data.cancha)));
    const courtKey = isElsewhere ? 'otro' : text_(data.courtId || (data.cancha && data.cancha.toLowerCase().includes('cec') ? 'cec1' : 'cjp1'));
    const courtName = isElsewhere ? (text_(data.cancha) || getCourtName_('otro')) : getCourtName_(courtKey);
    const title = '[' + courtName + '] ' + (isLeague ? 'Partido de liga UCTenis: ' : (isFriendly ? 'Partido amistoso UCTenis: ' : 'Desafio ranking UCTenis: ')) + text_(data.retadorNombre) + ' vs ' + text_(data.retadoNombre);
    const description = [
      isLeague ? 'Partido del Campeonato de Liga UCTenis.' : (isFriendly ? 'Partido amistoso UCTenis.' : 'Desafio de ranking UCTenis.'),
      'Cancha: ' + courtName + ' (' + courtKey + ')',
      'Organizador: ' + text_(data.retadorNombre) + ' <' + text_(data.retadorEmail) + '>',
      'Invitado: ' + text_(data.retadoNombre) + ' <' + text_(data.retadoEmail) + '>',
      'Fecha: ' + (text_(data.fechaLabel) || fecha),
      slot ? 'Hora: ' + slot : '',
      '',
      isFriendly
        ? 'Acepten o rechacen el partido amistoso en la pagina de UCTenis.'
        : (isLeague
          ? 'La cancha ya queda reservada por el sistema. El invitado acepta o rechaza el partido de liga en la pagina de UCTenis; debe jugarse dentro del plazo de la fecha.'
          : 'La cancha ya queda reservada por el sistema. Acepten o rechacen el desafio en la pagina de ranking.')
    ].filter(Boolean).join('\n');

    // La reserva de cancha es la cita principal. Se reutiliza y se agregan
    // ambos jugadores como invitados, evitando dos eventos para el retador.
    const bookingId = text_(data.bookingId);
    const courtId = text_(data.courtId);
    if (bookingId) {
      const stored = getBookingDocument_(bookingId);
      if (!stored.ok) throw new Error(stored.msg || 'No se pudo comprobar la reserva asociada.');
      if (stored.ok && stored.booking) {
        const booking = stored.booking;
        booking.guestEmails = guestList;
        booking.challengeId = text_(data.challengeId);
        booking.matchType = isLeague ? 'liga' : (isFriendly ? 'amistoso' : 'ranking');
        booking.matchTitle = title;
        booking.updatedAt = new Date().toISOString();
        const bookingSaved = saveBookingDocument_(booking);
        if (!bookingSaved.ok) throw new Error(bookingSaved.msg || 'No se pudieron asociar los invitados a la reserva.');

        const calId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS[booking.courtId] || CONFIG.CALENDARS['cec1'];
        if (booking.calendarEventId && calId) {
          const courtCalendar = CalendarApp.getCalendarById(calId);
          const bookingEvent = courtCalendar && courtCalendar.getEventById(booking.calendarEventId);
          if (bookingEvent) {
            guestList.forEach(function(email) { bookingEvent.addGuest(email); });
            bookingEvent.setTitle(title);
            if (bookingEvent.setLocation) bookingEvent.setLocation(courtName);
            bookingEvent.setDescription(description + '\n\nReserva-ID: ' + booking.id);
            return { ok: true, eventId: bookingEvent.getId(), calendarId: booking.courtId, reusedBooking: true };
          }
        }

        // Si Calendar estaba pendiente, el trigger creará la misma cita con
        // ambos invitados usando guestEmails.
        if (['pending_calendar', 'calendar_retry'].indexOf(booking.status) >= 0) {
          return { ok: true, pending: true, eventId: '', calendarId: booking.courtId, reusedBooking: true };
        }

        // Si el documento decía confirmado pero el evento fue eliminado o no
        // pudo encontrarse, el mismo registro vuelve a la cola de reintentos.
        if (booking.status === 'confirmed') {
          booking.status = 'calendar_retry';
          booking.calendarEventId = '';
          booking.syncError = 'La cita Calendar asociada no fue encontrada; se recreará automáticamente.';
          booking.updatedAt = new Date().toISOString();
          const retrySaved = saveBookingDocument_(booking);
          if (!retrySaved.ok) throw new Error(retrySaved.msg || booking.syncError);
          return { ok: true, pending: true, eventId: '', calendarId: booking.courtId, reusedBooking: true };
        }
      }

      // Compatibilidad con reservas antiguas cuyo bookingId era eventId.
      if (courtId) {
        const legacyCalId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS[courtId] || CONFIG.CALENDARS['cec1'];
        const legacyCalendar = CalendarApp.getCalendarById(legacyCalId);
        const legacyEvent = legacyCalendar && legacyCalendar.getEventById(bookingId);
        if (legacyEvent) {
          guestList.forEach(function(email) { legacyEvent.addGuest(email); });
          legacyEvent.setTitle(title);
          if (legacyEvent.setLocation) legacyEvent.setLocation(courtName);
          return { ok: true, eventId: legacyEvent.getId(), calendarId: courtId, reusedBooking: true, legacy: true };
        }
      }

      return { ok: false, msg: 'No se encontró la reserva de cancha asociada; no se creó una cita duplicada.' };
    }

    const calendar = CalendarApp.getDefaultCalendar();
    if (!calendar) return { ok: false, msg: 'Calendario no encontrado.' };
    let event;
    if (/^\d{1,2}:\d{2}$/.test(slot)) {
      const dateParts = fecha.split('-').map(Number);
      const timeParts = slot.split(':').map(Number);
      const start = new Date(dateParts[0], dateParts[1] - 1, dateParts[2], timeParts[0], timeParts[1], 0);
      const end = new Date(start.getTime() + 90 * 60 * 1000);
      event = calendar.createEvent(title, start, end, {
        description: description,
        location: text_(data.cancha),
        guests: guests,
        sendInvites: true
      });
    } else {
      const dateParts = fecha.split('-').map(Number);
      const date = new Date(dateParts[0], dateParts[1] - 1, dateParts[2]);
      event = calendar.createAllDayEvent(title, date, {
        description: description,
        location: text_(data.cancha),
        guests: guests,
        sendInvites: true
      });
    }

    if (CalendarApp.EventTransparency && CalendarApp.EventTransparency.TRANSPARENT) {
      event.setTransparency(CalendarApp.EventTransparency.TRANSPARENT);
    }
    return { ok: true, eventId: event.getId(), calendarId: 'default' };
  } catch (error) {
    return { ok: false, msg: error.message };
  }
}

// =======================================================
// 🏆 DESAFÍOS — CONSTANTES Y UTILIDADES
// =======================================================

const CHALLENGE_RESPONSE_MS = 48 * 60 * 60 * 1000;
// Plazo para que el rival confirme o reclame un resultado; después se
// confirma solo (quien lo anotó queda registrado en resultadoIngresadoPor*).
const CHALLENGE_RESULT_CONFIRM_MS = 24 * 60 * 60 * 1000;
const CHALLENGE_ACTIVE_STATUSES = ['pendiente', 'aceptado', 'resultado_pendiente'];
const CHALLENGE_HISTORY_STATUSES = ['completado', 'wo_retador', 'wo_retado', 'vencido', 'rechazado'];
const CHALLENGE_OFFICIAL_STATUSES = CHALLENGE_ACTIVE_STATUSES.concat(CHALLENGE_HISTORY_STATUSES);

function challengeTime_(value) {
  const raw = text_(value);
  if (!raw) return 0;
  const time = new Date(raw).getTime();
  return isNaN(time) ? 0 : time;
}

/**
 * Indica si ya llegó (o pasó) la fecha/hora agendada del partido. Sin fecha
 * registrada se considera "pasada" para no bloquear registros legados que
 * no la tengan — el resguardo es sólo para evitar reportar/confirmar un
 * resultado o W.O. antes de que el partido pueda haber ocurrido.
 */
function challengeMatchTimeHasPassed_(challenge) {
  const fecha = text_(challenge && challenge.fecha);
  if (!fecha) return true;
  try {
    const slot = text_(challenge.slot) || '23:59';
    return Date.now() >= makeLocalDate_(fecha, slot).getTime();
  } catch (e) {
    return true;
  }
}

function isChallengeResultDisputed_(challenge) {
  return Boolean(
    challenge &&
    (challenge.resultadoReclamado === true ||
     challenge.resultadoReclamado === 'true' ||
     text_(challenge.reclamoResultado))
  );
}

function isActiveChallengeStatus_(status) {
  return CHALLENGE_ACTIVE_STATUSES.indexOf(text_(status)) >= 0;
}

function authorizeChallengeParticipant_(data, challenge) {
  const verifiedEmail = verifyGoogleIdToken_(data && data.idToken);
  if (!verifiedEmail) return { ok: false, msg: 'Tu sesión de Google venció.' };
  if (verifiedEmail === text_(challenge.retadorEmail).toLowerCase() ||
      verifiedEmail === text_(challenge.retadoEmail).toLowerCase() ||
      isAdminRequest_(data) ||
      // La comisión de la liga puede confirmar resultados de partidos de liga.
      (text_(challenge.tipo) === 'liga' && isLeagueAdminRequest_(data && data.idToken))) {
    return { ok: true, email: verifiedEmail };
  }
  return { ok: false, msg: 'No perteneces a este partido.' };
}

// =======================================================
// 🏆 DESAFÍOS — CRUD
// =======================================================

function getChallenges_() {
  const challenges = [];
  const seenIds = {};
  let sheet = null;
  let sheetValues = [];
  try {
    sheet = getChallengesSheet_({ readOnly: true });
    if (sheet) sheetValues = sheet.getDataRange().getValues();
  } catch (e) {
    console.warn('getChallenges_ sheet read skipped:', e.message);
  }

  for (let i = 1; i < sheetValues.length; i++) {
    const row = sheetValues[i];
    if (!text_(row[0])) continue;
    let challenge = challengeFromRow_(row);
    const rowStatus = text_(row[10]);

    if (challenge.status !== rowStatus) {
      const updatedAt = challenge.actualizado || new Date().toISOString();
      challenge.actualizado = updatedAt;
      try {
        sheet.getRange(i + 1, 11).setValue(challenge.status);
        sheet.getRange(i + 1, 15).setValue(updatedAt);
        if (challenge.fechaConfirmacion) sheet.getRange(i + 1, 24).setValue(challenge.fechaConfirmacion);
        if (challenge.confirmadoPor) sheet.getRange(i + 1, 25).setValue(challenge.confirmadoPor);
      } catch (e) {
        console.warn('getChallenges_ sheet status write skipped:', e.message);
      }
      updateChallengeInFirebase_(challenge.id, challengeResultFields_(challenge));

      if (challenge.status === 'completado' && rowStatus === 'resultado_pendiente' && !challenge.rankingAplicado) {
        const rankingLock = LockService.getScriptLock();
        rankingLock.waitLock(15000);
        try {
          const rankingAplicadoNow = text_(sheet.getRange(i + 1, 30).getValue());
          if (!rankingAplicadoNow) {
            const rankingUpdate = applyChallengeResultToRanking_(challenge);
            if (rankingUpdate.ok) {
              const appliedAt = new Date().toISOString();
              try { sheet.getRange(i + 1, 30).setValue(appliedAt); } catch (e) { console.warn('getChallenges_ rankingAplicado write skipped:', e.message); }
              challenge.rankingAplicado = appliedAt;
            }
          } else {
            challenge.rankingAplicado = rankingAplicadoNow;
          }
        } catch (e) {
          console.warn('getChallenges_ ranking apply skipped:', e.message);
        } finally {
          rankingLock.releaseLock();
        }
      }

      if (challenge.status === 'vencido' && rowStatus === 'pendiente') {
        try {
          if (challenge.bookingId && challenge.courtId) {
            releaseChallengeBooking_(challenge.bookingId, challenge.courtId);
          }
        } catch (e) {
          console.warn('Error liberando cancha de desafío vencido: ' + e.message);
        }
      }
    }

    if (challenge.status === 'pendiente' && challenge.eventId) {
      try {
        const calendar = CalendarApp.getDefaultCalendar();
        const event = calendar.getEventById(challenge.eventId);
        if (event) {
          const guests = event.getGuestList();
          const retadoEmailNorm = challenge.retadoEmail.toLowerCase().trim();
          let retadoGuest = guests.find(g => g.getEmail().toLowerCase().trim() === retadoEmailNorm);

          if (retadoGuest) {
            const status = retadoGuest.getGuestStatus();
            if (status === CalendarApp.GuestStatus.YES) {
              challenge.status = 'aceptado';
              challenge.actualizado = new Date().toISOString();
              try {
                sheet.getRange(i + 1, 11).setValue('aceptado');
                sheet.getRange(i + 1, 15).setValue(challenge.actualizado);
              } catch (e) { console.warn('getChallenges_ calendar accept write skipped:', e.message); }
              updateChallengeInFirebase_(challenge.id, { status: 'aceptado', actualizado: challenge.actualizado });
            } else if (status === CalendarApp.GuestStatus.NO) {
              challenge.status = 'rechazado';
              challenge.actualizado = new Date().toISOString();
              try {
                sheet.getRange(i + 1, 11).setValue('rechazado');
                sheet.getRange(i + 1, 15).setValue(challenge.actualizado);
              } catch (e) { console.warn('getChallenges_ calendar reject write skipped:', e.message); }
              updateChallengeInFirebase_(challenge.id, { status: 'rechazado', actualizado: challenge.actualizado });
              try {
                if (challenge.bookingId && challenge.courtId) {
                  releaseChallengeBooking_(challenge.bookingId, challenge.courtId);
                }
              } catch (e) {
                console.warn('Error deleting booking event on calendar reject: ' + e.message);
              }
            }
          }
        }
      } catch (calErr) {
        console.warn('Error checking calendar event status: ' + calErr.message);
      }
    }

    seenIds[challenge.id] = challenges.length;
    challenges.push(challenge);
  }

  // Incluye desafíos guardados en Firestore (p.ej. si la planilla estuvo sin permisos)
  // y aplica auto-confirmación de 24h si corresponde.
  try {
    listChallengesFromFirestore_().forEach(function(fsChallenge) {
      if (!fsChallenge.id) return;
      if (Object.prototype.hasOwnProperty.call(seenIds, fsChallenge.id)) {
        const idx = seenIds[fsChallenge.id];
        const existing = challenges[idx];
        const fsStage = CHALLENGE_STATUS_STAGE[fsChallenge.status];
        const shStage = CHALLENGE_STATUS_STAGE[existing.status];
        if (fsStage !== undefined && shStage !== undefined && fsStage > shStage) {
          challenges[idx] = Object.assign({}, existing, fsChallenge);
        }
        return;
      }
      if (fsChallenge.status === 'completado' && fsChallenge.confirmadoPor === 'automatico_24h') {
        updateChallengeInFirebase_(fsChallenge.id, challengeResultFields_(fsChallenge));
      }
      seenIds[fsChallenge.id] = challenges.length;
      challenges.push(fsChallenge);
    });
  } catch (e) {
    if (!sheet) throw e;
    console.warn('getChallenges_ firestore merge skipped:', e.message);
  }

  return { ok: true, challenges: challenges };
}

function createChallenge_(data) {
  const verifiedEmail = verifyGoogleIdToken_(data && data.idToken);
  const actorMatchesChallenger = verifiedEmail === text_(data.retadorEmail).toLowerCase();
  const isVerifiedAdmin = verifiedEmail && !actorMatchesChallenger && isAdminRequest_(data);
  if (!verifiedEmail || (!actorMatchesChallenger && !isVerifiedAdmin)) {
    return { ok: false, msg: 'Tu sesión no coincide con el jugador que crea el partido.' };
  }
  const id = text_(data.id) || Utilities.getUuid();
  const now = new Date().toISOString();
  const challenge = {
    id: id,
    retadorId: text_(data.retadorId),
    retadorNombre: text_(data.retadorNombre),
    retadorEmail: text_(data.retadorEmail),
    retadoId: text_(data.retadoId),
    retadoNombre: text_(data.retadoNombre),
    retadoEmail: text_(data.retadoEmail),
    genero: text_(data.genero),
    fecha: text_(data.fecha),
    cancha: text_(data.cancha),
    status: text_(data.status) || 'pendiente',
    marcador: text_(data.marcador) || '',
    ganadorId: text_(data.ganadorId) || '',
    creado: now,
    actualizado: now,
    slot: text_(data.slot),
    courtId: text_(data.courtId),
    eventId: '',
    bookingId: text_(data.bookingId),
    tipo: text_(data.tipo) || 'ranking',
    fechaResultado: text_(data.fechaResultado),
    resultadoIngresadoPor: text_(data.resultadoIngresadoPor),
    resultadoIngresadoPorEmail: text_(data.resultadoIngresadoPorEmail),
    fechaConfirmacion: text_(data.fechaConfirmacion),
    confirmadoPor: text_(data.confirmadoPor),
    resultadoReclamado: data.resultadoReclamado === true || data.resultadoReclamado === 'true',
    reclamoResultado: text_(data.reclamoResultado),
    fechaReclamo: text_(data.fechaReclamo),
    reclamadoPor: text_(data.reclamadoPor),
    rankingAplicado: text_(data.rankingAplicado)
  };
  normalizeChallengeCompletion_(challenge);

  const rulesCheck = validateChallengeCreation_(challenge);
  if (!rulesCheck.ok) return rulesCheck;

  let notificationResult = { ok: true, skipped: true };
  try {
    if (challenge.status !== 'completado' && challenge.retadoEmail) {
      notificationResult = notifyChallenge_(challenge);
      if (!notificationResult.ok) {
        return { ok: false, msg: notificationResult.msg || 'No se pudo notificar al jugador invitado.', notification: notificationResult };
      }
      if (notificationResult.calendar && notificationResult.calendar.ok) {
        challenge.eventId = notificationResult.calendar.eventId;
      }
    }
  } catch (mailError) {
    return { ok: false, msg: 'No se pudo enviar la invitación: ' + mailError.message };
  }

  let sheetSaved = false;
  try {
    getChallengesSheet_().appendRow(challengeToRow_(challenge));
    sheetSaved = true;
  } catch (sheetErr) {
    console.warn('createChallenge_ sheet write skipped:', sheetErr.message);
  }
  const fsSaved = saveChallengeToFirestore_(challenge);
  if (!sheetSaved && !fsSaved.ok) {
    return { ok: false, msg: 'No se pudo guardar el partido: ' + (fsSaved.msg || 'error de almacenamiento') };
  }

  if (challenge.status === 'completado') {
    const rankingLock = LockService.getScriptLock();
    rankingLock.waitLock(15000);
    try {
      const rankingUpdate = applyChallengeResultToRanking_(challenge);
      if (rankingUpdate.ok) {
        const appliedAt = new Date().toISOString();
        challenge.rankingAplicado = appliedAt;
        if (sheetSaved) {
          const appended = findChallengeRow_(challenge.id, { readOnly: true });
          if (appended) trySetChallengeRowPatch_(appended, { rankingAplicado: appliedAt });
        }
        updateChallengeInFirebase_(challenge.id, { rankingAplicado: appliedAt });
      }
    } catch (e) {
      console.warn('createChallenge_ ranking apply skipped:', e.message);
    } finally {
      rankingLock.releaseLock();
    }
  }

  return { ok: true, challenge: publicChallenge_(challenge), notification: notificationResult };
}

function respondChallenge_(data) {
  const found = findChallengeRecord_(text_(data.id));
  if (!found) return { ok: false, msg: 'Desafío no encontrado.' };

  let status = 'rechazado';
  if (data.status === 'eliminado' || data.accept === 'eliminado') {
    status = 'eliminado';
  } else if (data.accept === true || data.accept === 'true' || data.status === 'aceptado') {
    status = 'aceptado';
  }

  const challenge = found.challenge;
  const verifiedEmail = verifyGoogleIdToken_(data && data.idToken);
  const actorMatchesInvitedPlayer = verifiedEmail === text_(challenge.retadoEmail).toLowerCase();
  const isVerifiedAdmin = verifiedEmail && !actorMatchesInvitedPlayer && isAdminRequest_(data);
  if (!verifiedEmail || (!actorMatchesInvitedPlayer && !isVerifiedAdmin)) {
    return { ok: false, msg: 'Solo el jugador invitado puede responder este partido.' };
  }
  if (challenge.status === 'vencido') {
    trySetChallengeRowPatch_(found, {
      status: 'vencido',
      actualizado: challenge.actualizado || new Date().toISOString()
    });
    updateChallengeInFirebase_(challenge.id, { status: 'vencido', actualizado: challenge.actualizado || new Date().toISOString() });
    try {
      if (challenge.bookingId && challenge.courtId) {
        releaseChallengeBooking_(challenge.bookingId, challenge.courtId);
      }
    } catch (e) { console.warn('Error liberando cancha de desafío vencido: ' + e.message); }
    return { ok: false, msg: 'El plazo de 48 horas para responder este desafío ya venció.', challenge: publicChallenge_(challenge) };
  }
  if (challenge.status !== 'pendiente' && status !== 'eliminado') {
    return { ok: false, msg: 'Solo se puede responder un desafío pendiente.', challenge: publicChallenge_(challenge) };
  }

  if (status === 'rechazado' || status === 'eliminado') {
    try {
      if (challenge.bookingId && challenge.courtId) {
        releaseChallengeBooking_(challenge.bookingId, challenge.courtId);
      }
    } catch (e) { console.warn('Error deleting court reservation: ' + e.message); }

    try {
      if (challenge.eventId) {
        const defaultCal = CalendarApp.getDefaultCalendar();
        if (defaultCal) {
          const inviteEvent = defaultCal.getEventById(challenge.eventId);
          if (inviteEvent) inviteEvent.deleteEvent();
        }
      }
    } catch (e) { console.warn('Error deleting challenge invite: ' + e.message); }
  }

  const now = new Date().toISOString();
  let sheetSaved = false;
  if (status === 'eliminado') {
    if (found.sheet && found.rowNumber) {
      try { found.sheet.deleteRow(found.rowNumber); sheetSaved = true; }
      catch (e) { console.warn('respondChallenge_ deleteRow skipped:', e.message); }
    }
    challenge.status = 'eliminado';
    challenge.actualizado = now;
    const fsSaved = updateChallengeInFirebase_(challenge.id, { status: 'eliminado', actualizado: now });
    if (!sheetSaved && !fsSaved && !saveChallengeToFirestore_(challenge).ok) {
      return { ok: false, msg: 'No se pudo eliminar el partido en el servidor.' };
    }
  } else {
    if (found.sheet && found.rowNumber) {
      try {
        found.sheet.getRange(found.rowNumber, 11).setValue(status);
        found.sheet.getRange(found.rowNumber, 15).setValue(now);
        sheetSaved = true;
      } catch (e) { console.warn('respondChallenge_ sheet update skipped:', e.message); }
    }
    challenge.status = status;
    challenge.actualizado = now;
    const fsSaved = updateChallengeInFirebase_(challenge.id, { status: status, actualizado: now });
    if (!sheetSaved && !fsSaved && !saveChallengeToFirestore_(challenge).ok) {
      return { ok: false, msg: 'No se pudo guardar tu respuesta en el servidor.' };
    }
    if (status === 'aceptado' || status === 'rechazado') {
      try { notifyChallengeResponse_(challenge, status); } catch(e) { console.warn('notifyChallengeResponse error:', e.message); }
    }
  }

  return { ok: true, challenge: publicChallenge_(challenge) };
}

function submitChallengeResult_(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const found = findChallengeRecord_(text_(data.id));
    if (!found) return { ok: false, msg: 'Desafío no encontrado.' };

    const previous = found.challenge;
    const authorization = authorizeChallengeParticipant_(data, previous);
    if (!authorization.ok) return authorization;
    const requesterIsAdmin = isAdminRequest_(data);
    if (['completado', 'wo_retador', 'wo_retado'].indexOf(previous.status) >= 0 && previous.rankingAplicado) {
      return { ok: false, msg: 'El resultado ya fue confirmado.' };
    }
    if (isChallengeResultDisputed_(previous) && !requesterIsAdmin) {
      return { ok: false, msg: 'Este resultado está reclamado; un administrador debe resolverlo antes de reportar un nuevo marcador.' };
    }
    if (['aceptado', 'resultado_pendiente'].indexOf(previous.status) < 0 && !requesterIsAdmin) {
      return { ok: false, msg: 'Solo se puede reportar un resultado para un desafío aceptado.' };
    }
    if (!requesterIsAdmin && !challengeMatchTimeHasPassed_(previous)) {
      return { ok: false, msg: 'Aún no llega la fecha del partido; no se puede reportar un resultado por adelantado.' };
    }

    const now = new Date().toISOString();
    const resultPatch = {
      status: 'resultado_pendiente',
      marcador: text_(data.marcador),
      ganadorId: text_(data.ganadorId),
      actualizado: now,
      tipo: data.tipo ? text_(data.tipo) : previous.tipo,
      fechaResultado: text_(data.fechaResultado) || now,
      resultadoIngresadoPor: text_(data.resultadoIngresadoPor || data.actorId || data.actorEmail),
      resultadoIngresadoPorEmail: text_(data.resultadoIngresadoPorEmail || data.actorEmail),
      fechaConfirmacion: '',
      confirmadoPor: '',
      resultadoReclamado: false,
      reclamoResultado: '',
      fechaReclamo: '',
      reclamadoPor: '',
      rankingAplicado: ''
    };

    let sheetSaved = false;
    if (found.sheet && found.rowNumber) {
      try {
        found.sheet.getRange(found.rowNumber, 11).setValue(resultPatch.status);
        found.sheet.getRange(found.rowNumber, 12).setValue(resultPatch.marcador);
        found.sheet.getRange(found.rowNumber, 13).setValue(resultPatch.ganadorId);
        found.sheet.getRange(found.rowNumber, 15).setValue(now);
        if (data.tipo) {
          found.sheet.getRange(found.rowNumber, 20).setValue(text_(data.tipo));
        }
        found.sheet.getRange(found.rowNumber, 21, 1, 10).setValues([[
          resultPatch.fechaResultado,
          resultPatch.resultadoIngresadoPor,
          resultPatch.resultadoIngresadoPorEmail,
          '', '', false, '', '', '', ''
        ]]);
        sheetSaved = true;
      } catch (e) {
        console.warn('submitChallengeResult_ sheet write skipped:', e.message);
      }
    }

    const updated = sheetSaved
      ? challengeFromRow_(found.sheet.getRange(found.rowNumber, 1, 1, 30).getValues()[0])
      : normalizeChallengeCompletion_(Object.assign({}, previous, resultPatch));
    const mirrorFields = challengeResultFields_(updated);
    mirrorFields.resultadoIngresadoPorNombre = text_(data.resultadoIngresadoPorNombre);
    const fsSaved = updateChallengeInFirebase_(updated.id, mirrorFields);
    if (!sheetSaved && !fsSaved) {
      const upserted = saveChallengeToFirestore_(updated, { resultadoIngresadoPorNombre: mirrorFields.resultadoIngresadoPorNombre });
      if (!upserted.ok) return { ok: false, msg: 'No se pudo guardar el resultado en el servidor.' };
    }
    let resultNotification = { ok: false, skipped: true };
    try {
      const winnerIsChallenger = text_(updated.ganadorId) === text_(updated.retadorId);
      resultNotification = notifyResult_({
        ganadorNombre: winnerIsChallenger ? updated.retadorNombre : updated.retadoNombre,
        ganadorEmail: winnerIsChallenger ? updated.retadorEmail : updated.retadoEmail,
        perdedorNombre: winnerIsChallenger ? updated.retadoNombre : updated.retadorNombre,
        perdedorEmail: winnerIsChallenger ? updated.retadoEmail : updated.retadorEmail,
        marcador: updated.marcador,
        fecha: updated.fecha,
        cancha: updated.cancha,
        tipo: updated.tipo
      });
    } catch (notificationError) {
      resultNotification = { ok: false, msg: notificationError.message };
      console.warn('submitChallengeResult notification error:', notificationError.message);
    }
    return {
      ok: true,
      challenge: publicChallenge_(updated),
      notification: resultNotification,
      rankingUpdate: { ok: true, skipped: true, msg: 'Resultado pendiente de confirmación; la escalerilla aún no se mueve.' }
    };
  } finally {
    lock.releaseLock();
  }
}

function setChallengeRowPatch_(sheet, rowNumber, patch) {
  const columns = {
    status: 11, marcador: 12, ganadorId: 13, actualizado: 15, tipo: 20,
    fechaResultado: 21, resultadoIngresadoPor: 22, resultadoIngresadoPorEmail: 23,
    fechaConfirmacion: 24, confirmadoPor: 25, resultadoReclamado: 26,
    reclamoResultado: 27, fechaReclamo: 28, reclamadoPor: 29, rankingAplicado: 30
  };
  Object.keys(patch).forEach(function(key) {
    if (Object.prototype.hasOwnProperty.call(columns, key)) {
      sheet.getRange(rowNumber, columns[key]).setValue(patch[key]);
    }
  });
}

function confirmChallengeResult_(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const found = findChallengeRecord_(text_(data.id));
    if (!found) return { ok: false, msg: 'Desafío no encontrado.' };

    const challenge = found.challenge;
    const authorization = authorizeChallengeParticipant_(data, challenge);
    if (!authorization.ok) return authorization;
    if (isChallengeResultDisputed_(challenge)) {
      return { ok: false, msg: 'El resultado está reclamado y requiere revisión administrativa.' };
    }
    if (!hasRecordedChallengeResult_(challenge)) {
      return { ok: false, msg: 'No hay resultado para confirmar.' };
    }
    if (['resultado_pendiente', 'completado'].indexOf(challenge.status) < 0) {
      return { ok: false, msg: 'El desafío no está esperando confirmación.' };
    }
    const submitterEmail = text_(challenge.resultadoIngresadoPorEmail).toLowerCase();
    const isSelfConfirm = Boolean(submitterEmail) && authorization.email === submitterEmail;
    const resultAgeMs = Date.now() - challengeTime_(challenge.fechaResultado || challenge.actualizado);
    const autoConfirmEligible = resultAgeMs >= CHALLENGE_RESULT_CONFIRM_MS;
    if (isSelfConfirm && !isAdminRequest_(data) && !autoConfirmEligible) {
      return { ok: false, msg: 'El resultado debe confirmarlo el rival, no quien lo reportó.' };
    }

    const now = new Date().toISOString();
    const patch = {
      status: 'completado',
      fechaConfirmacion: text_(data.fechaConfirmacion) || now,
      confirmadoPor: text_(data.confirmadoPor || data.actorId || data.actorEmail) || (data.automatic ? 'automatico_24h' : ''),
      actualizado: now
    };

    const updated = normalizeChallengeCompletion_({ ...challenge, ...patch });
    let rankingUpdate = { ok: true, skipped: true, msg: 'Ranking ya aplicado previamente.' };
    if (!challenge.rankingAplicado) {
      try {
        rankingUpdate = applyChallengeResultToRanking_(updated);
        if (rankingUpdate.ok) {
          patch.rankingAplicado = now;
          updated.rankingAplicado = now;
        }
      } catch (rankErr) {
        console.warn('confirmChallengeResult_ ranking update skipped:', rankErr.message);
        rankingUpdate = { ok: false, msg: 'Resultado confirmado, pero no se pudo actualizar la planilla de ranking: ' + rankErr.message };
      }
    }

    const sheetSaved = trySetChallengeRowPatch_(found, patch);
    const fsSaved = updateChallengeInFirebase_(challenge.id, {
      status: 'completado',
      fechaConfirmacion: patch.fechaConfirmacion,
      confirmadoPor: patch.confirmadoPor,
      actualizado: now,
      rankingAplicado: patch.rankingAplicado || challenge.rankingAplicado || ''
    });
    if (!sheetSaved && !fsSaved) {
      const upserted = saveChallengeToFirestore_(updated);
      if (!upserted.ok) return { ok: false, msg: 'No se pudo guardar la confirmación en el servidor.' };
    }

    const saved = sheetSaved
      ? challengeFromRow_(found.sheet.getRange(found.rowNumber, 1, 1, 30).getValues()[0])
      : updated;
    return { ok: true, challenge: publicChallenge_(saved), rankingUpdate: rankingUpdate };
  } finally {
    lock.releaseLock();
  }
}

function disputeChallengeResult_(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const found = findChallengeRecord_(text_(data.id || data.challengeId));
    if (!found) return { ok: false, msg: 'Desafío no encontrado.' };

    const challenge = found.challenge;
    const authorization = authorizeChallengeParticipant_(data, challenge);
    if (!authorization.ok) return authorization;
    if (challenge.status !== 'resultado_pendiente') {
      return { ok: false, msg: 'Solo se puede reclamar un resultado pendiente.' };
    }

    const now = new Date().toISOString();
    const patch = {
      resultadoReclamado: true,
      reclamoResultado: text_(data.reclamoResultado) || 'Resultado reclamado por el rival.',
      fechaReclamo: now,
      reclamadoPor: text_(data.reclamadoPor || data.disputanteEmail || data.disputanteNombre),
      actualizado: now
    };
    const sheetSaved = trySetChallengeRowPatch_(found, patch);
    const updated = normalizeChallengeCompletion_(Object.assign({}, challenge, patch));

    const fsSaved = updateChallengeInFirebase_(challenge.id, {
      resultadoReclamado: 'true',
      reclamoResultado: patch.reclamoResultado,
      fechaReclamo: patch.fechaReclamo,
      reclamadoPor: patch.reclamadoPor,
      actualizado: now
    });
    if (!sheetSaved && !fsSaved) {
      const upserted = saveChallengeToFirestore_(updated);
      if (!upserted.ok) return { ok: false, msg: 'No se pudo registrar el reclamo en el servidor.' };
    }

    notifyDispute_({
      challengeId: challenge.id,
      disputanteNombre: text_(data.disputanteNombre || data.reclamadoPor) || 'Un jugador',
      disputanteEmail: text_(data.disputanteEmail),
      contrarioNombre: text_(data.contrarioNombre) || 'su oponente',
      contrarioEmail: text_(data.contrarioEmail),
      marcador: challenge.marcador,
      fecha: challenge.fecha
    });

    const saved = sheetSaved
      ? challengeFromRow_(found.sheet.getRange(found.rowNumber, 1, 1, 30).getValues()[0])
      : updated;
    return { ok: true, challenge: publicChallenge_(saved) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Admin: resuelve un resultado reclamado — hasta ahora un resultado
 * disputado no tenía ninguna vía de salida y dejaba a ambos jugadores
 * bloqueados indefinidamente (resultado_pendiente cuenta como desafío
 * activo). Requiere { id, ganadorId, marcador? } y admin verificado.
 */
function adminResolveChallengeDispute_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const found = findChallengeRecord_(text_(data.id));
    if (!found) return { ok: false, msg: 'Desafío no encontrado.' };

    const challenge = found.challenge;
    if (challenge.status !== 'resultado_pendiente') {
      return { ok: false, msg: 'Solo se puede resolver un resultado pendiente de confirmación.' };
    }
    const ganadorId = text_(data.ganadorId);
    if (ganadorId !== challenge.retadorId && ganadorId !== challenge.retadoId) {
      return { ok: false, msg: 'El ganador indicado no pertenece a este desafío.' };
    }

    const verifiedEmail = verifyGoogleIdToken_(data.idToken);
    const now = new Date().toISOString();
    const patch = {
      status: 'completado',
      marcador: text_(data.marcador) || challenge.marcador,
      ganadorId: ganadorId,
      fechaConfirmacion: now,
      confirmadoPor: verifiedEmail || 'admin',
      resultadoReclamado: false,
      reclamoResultado: '',
      fechaReclamo: '',
      reclamadoPor: '',
      actualizado: now
    };

    const updated = normalizeChallengeCompletion_({ ...challenge, ...patch });
    let rankingUpdate = { ok: true, skipped: true, msg: 'Ranking ya aplicado previamente.' };
    if (!challenge.rankingAplicado) {
      try {
        rankingUpdate = applyChallengeResultToRanking_(updated);
        if (rankingUpdate.ok) {
          patch.rankingAplicado = now;
          updated.rankingAplicado = now;
        }
      } catch (rankErr) {
        console.warn('adminResolveChallengeDispute_ ranking update skipped:', rankErr.message);
        rankingUpdate = { ok: false, msg: 'Disputa resuelta, pero no se pudo actualizar la planilla de ranking: ' + rankErr.message };
      }
    }

    const sheetSaved = trySetChallengeRowPatch_(found, patch);
    const fsSaved = updateChallengeInFirebase_(challenge.id, {
      status: 'completado',
      marcador: patch.marcador,
      ganadorId: patch.ganadorId,
      fechaConfirmacion: patch.fechaConfirmacion,
      confirmadoPor: patch.confirmadoPor,
      resultadoReclamado: 'false',
      reclamoResultado: '',
      fechaReclamo: '',
      reclamadoPor: '',
      actualizado: now,
      rankingAplicado: patch.rankingAplicado || challenge.rankingAplicado || ''
    });
    if (!sheetSaved && !fsSaved) {
      const upserted = saveChallengeToFirestore_(updated);
      if (!upserted.ok) return { ok: false, msg: 'No se pudo guardar la resolución en el servidor.' };
    }

    const saved = sheetSaved
      ? challengeFromRow_(found.sheet.getRange(found.rowNumber, 1, 1, 30).getValues()[0])
      : updated;
    return { ok: true, challenge: publicChallenge_(saved), rankingUpdate: rankingUpdate };
  } finally {
    lock.releaseLock();
  }
}

function setChallengeWalkover_(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const found = findChallengeRecord_(text_(data.id));
    if (!found) return { ok: false, msg: 'Desafío no encontrado.' };

    const status = text_(data.status);
    if (status !== 'wo_retador' && status !== 'wo_retado') {
      return { ok: false, msg: 'Tipo de W.O. inválido.' };
    }

    const challenge = found.challenge;
    const authorization = authorizeChallengeParticipant_(data, challenge);
    if (!authorization.ok) return authorization;
    if (challenge.status !== 'aceptado') {
      return { ok: false, msg: 'Solo se puede marcar W.O. en un desafío aceptado.' };
    }
    if (!isAdminRequest_(data) && !challengeMatchTimeHasPassed_(challenge)) {
      return { ok: false, msg: 'Aún no llega la hora agendada del partido; no se puede declarar W.O. por adelantado.' };
    }

    const now = new Date().toISOString();
    const ganadorId = status === 'wo_retador' ? challenge.retadoId : challenge.retadorId;
    const patch = {
      status: status,
      marcador: 'W.O.',
      ganadorId: ganadorId,
      fechaResultado: now,
      resultadoIngresadoPor: text_(data.actorId || data.actorEmail),
      resultadoIngresadoPorEmail: text_(data.actorEmail),
      fechaConfirmacion: now,
      confirmadoPor: text_(data.actorId || data.actorEmail || data.actorName),
      resultadoReclamado: false,
      reclamoResultado: '',
      fechaReclamo: '',
      reclamadoPor: '',
      actualizado: now
    };

    const updated = normalizeChallengeCompletion_({ ...challenge, ...patch });
    let rankingUpdate = { ok: true, skipped: true };
    try {
      rankingUpdate = applyChallengeResultToRanking_(updated);
      if (rankingUpdate.ok) {
        patch.rankingAplicado = now;
        updated.rankingAplicado = now;
      }
    } catch (rankErr) {
      console.warn('setChallengeWalkover_ ranking update skipped:', rankErr.message);
      rankingUpdate = { ok: false, msg: 'W.O. registrado, pero no se pudo actualizar la planilla de ranking: ' + rankErr.message };
    }

    const sheetSaved = trySetChallengeRowPatch_(found, patch);
    const fsSaved = updateChallengeInFirebase_(challenge.id, {
      status: status, marcador: 'W.O.', ganadorId: ganadorId,
      fechaResultado: now, fechaConfirmacion: now,
      confirmadoPor: patch.confirmadoPor, actualizado: now,
      rankingAplicado: patch.rankingAplicado || ''
    });
    if (!sheetSaved && !fsSaved) {
      const upserted = saveChallengeToFirestore_(updated);
      if (!upserted.ok) return { ok: false, msg: 'No se pudo registrar el W.O. en el servidor.' };
    }

    const saved = sheetSaved
      ? challengeFromRow_(found.sheet.getRange(found.rowNumber, 1, 1, 30).getValues()[0])
      : updated;
    return { ok: true, challenge: publicChallenge_(saved), rankingUpdate: rankingUpdate };
  } finally {
    lock.releaseLock();
  }
}

// =======================================================
// 🏆 DESAFÍOS — HOJA Y UTILIDADES
// =======================================================

function getChallengesSheet_(options) {
  const readOnly = Boolean(options && options.readOnly);
  const ss = SpreadsheetApp.openById(CONFIG.SHEET_MIEMBROS_ID);
  let sheet = ss.getSheetByName(' LIBRO DESAFIOS') || ss.getSheetByName('LIBRO DESAFIOS');
  if (!sheet) {
    if (readOnly) return null;
    sheet = ss.insertSheet(' LIBRO DESAFIOS');
  }

  if (readOnly) return sheet;

  const headers = ['id','retadorId','retadorNombre','retadorEmail','retadoId','retadoNombre','retadoEmail','genero','fecha','cancha','status','marcador','ganadorId','creado','actualizado','slot','courtId','eventId','bookingId','tipo','fechaResultado','resultadoIngresadoPor','resultadoIngresadoPorEmail','fechaConfirmacion','confirmadoPor','resultadoReclamado','reclamoResultado','fechaReclamo','reclamadoPor','rankingAplicado'];
  const first = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  if (!text_(first[0])) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    // En la planilla histórica A1:G1 es un título combinado ("LIBRO DE DESAFÍOS"),
    // por lo que B1:G1 leen vacío; evitar reescribir esas celdas en cada llamada.
    const hasMergedTitle = /libro\s+de\s+desaf/i.test(text_(first[0])) && Boolean(text_(first[7]));
    const startIndex = hasMergedTitle ? 7 : 0;
    for (let index = startIndex; index < headers.length; index++) {
      if (!text_(first[index])) sheet.getRange(1, index + 1).setValue(headers[index]);
    }
  }
  return sheet;
}

function findChallengeRow_(id, options) {
  if (!id) return null;
  const sheet = getChallengesSheet_(options);
  if (!sheet) return null;
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (text_(values[i][0]) === id) return { sheet: sheet, rowNumber: i + 1 };
  }
  return null;
}

function findChallengeRecord_(id) {
  const cleanId = text_(id);
  if (!cleanId) return null;
  let sheetMatch = null;
  try {
    const found = findChallengeRow_(cleanId, { readOnly: true });
    if (found && found.sheet) {
      const challenge = challengeFromRow_(found.sheet.getRange(found.rowNumber, 1, 1, 30).getValues()[0]);
      sheetMatch = { sheet: found.sheet, rowNumber: found.rowNumber, challenge: challenge };
    }
  } catch (e) {
    console.warn('findChallengeRecord_ sheet:', e.message);
  }
  try {
    const fsChallenge = getChallengeFromFirestore_(cleanId);
    if (fsChallenge) {
      if (!sheetMatch) return { sheet: null, rowNumber: 0, challenge: fsChallenge, fromFirestore: true };
      const sh = sheetMatch.challenge;
      const fsStage = CHALLENGE_STATUS_STAGE[fsChallenge.status];
      const shStage = CHALLENGE_STATUS_STAGE[sh.status];
      const fsTime = challengeTime_(fsChallenge.actualizado || fsChallenge.creado);
      const shTime = challengeTime_(sh.actualizado || sh.creado);
      if ((fsStage !== undefined && shStage !== undefined && fsStage > shStage) ||
          (fsStage === shStage && fsTime > shTime)) {
        sheetMatch.challenge = Object.assign({}, sh, fsChallenge);
      }
    }
  } catch (e) {
    if (!sheetMatch) console.warn('findChallengeRecord_ firestore:', e.message);
  }
  return sheetMatch;
}

function trySetChallengeRowPatch_(found, patch) {
  if (!found || !found.sheet || !found.rowNumber) return false;
  try {
    setChallengeRowPatch_(found.sheet, found.rowNumber, patch);
    return true;
  } catch (e) {
    console.warn('No se pudo actualizar la planilla de desafíos:', e.message);
    return false;
  }
}

function challengePlayerMatchesRole_(challenge, role, ref) {
  const prefix = role === 'retado' ? 'retado' : 'retador';
  const id = text_(ref.id);
  const email = text_(ref.email).toLowerCase();
  const nombre = norm_(ref.nombre);
  return Boolean(
    (id && text_(challenge[prefix + 'Id']) === id) ||
    (email && text_(challenge[prefix + 'Email']).toLowerCase() === email) ||
    (nombre && norm_(challenge[prefix + 'Nombre']) === nombre)
  );
}

// Lee y parsea la hoja de desafíos una sola vez; las funciones hasActive*/
// hasUnresolved* de abajo reciben ese arreglo ya en memoria en vez de volver
// a leer y volver a parsear toda la hoja por cada chequeo.
function loadAllChallenges_(sheet) {
  const values = sheet.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < values.length; i++) out.push(challengeFromRow_(values[i]));
  return out;
}

function hasActiveChallengeInRole_(challenges, role, ref, excludeId) {
  return challenges.some(challenge => {
    if (!challenge.id || challenge.id === excludeId) return false;
    if (text_(challenge.tipo) === 'amistoso' || text_(challenge.tipo) === 'campeonato') return false;
    if (!isActiveChallengeStatus_(challenge.status)) return false;
    return challengePlayerMatchesRole_(challenge, role, ref);
  });
}

function hasActiveLeagueMatch_(challenges, ref, excludeId) {
  return challenges.some(challenge => {
    if (!challenge.id || challenge.id === excludeId || text_(challenge.tipo) !== 'liga') return false;
    if (!isActiveChallengeStatus_(challenge.status)) return false;
    return challengePlayerMatchesRole_(challenge, 'retador', ref) || challengePlayerMatchesRole_(challenge, 'retado', ref);
  });
}

function isPureAdminLeagueReference_(ref) {
  return text_(ref && ref.email).toLowerCase() === 'uctenisclub@gmail.com';
}

function isSamePlayerReference_(a, b) {
  const idA = text_(a && a.id), idB = text_(b && b.id);
  const emailA = text_(a && a.email).toLowerCase(), emailB = text_(b && b.email).toLowerCase();
  const nameA = norm_(a && a.nombre), nameB = norm_(b && b.nombre);
  return Boolean((idA && idA === idB) || (emailA && emailA === emailB) || (nameA && nameA === nameB));
}

function hasUnresolvedChallengeBetween_(challenges, refA, refB, excludeId) {
  return challenges.some(c => {
    if (!c.id || c.id === excludeId) return false;
    if (['pendiente', 'aceptado'].indexOf(c.status) < 0) return false;
    const matchesA = challengePlayerMatchesRole_(c, 'retador', refA) || challengePlayerMatchesRole_(c, 'retado', refA);
    const matchesB = challengePlayerMatchesRole_(c, 'retador', refB) || challengePlayerMatchesRole_(c, 'retado', refB);
    return matchesA && matchesB;
  });
}

function validateChallengeCreation_(challenge) {
  const retadorRef = { id: challenge.retadorId, nombre: challenge.retadorNombre, email: challenge.retadorEmail };
  const retadoRef  = { id: challenge.retadoId,  nombre: challenge.retadoNombre,  email: challenge.retadoEmail };

  if (isSamePlayerReference_(retadorRef, retadoRef)) {
    return { ok: false, msg: 'No puedes desafiarte a ti mismo.' };
  }
  if (text_(challenge.tipo) === 'liga' && (isPureAdminLeagueReference_(retadorRef) || isPureAdminLeagueReference_(retadoRef))) {
    return { ok: false, msg: 'La cuenta administradora no participa como jugador en la liga.' };
  }

  if (text_(challenge.tipo) === 'amistoso' || text_(challenge.tipo) === 'campeonato') {
    const challenges = loadAllChallengesMerged_();
    if (challenge.status === 'pendiente' && hasUnresolvedChallengeBetween_(challenges, retadorRef, retadoRef, challenge.id)) {
      return { ok: false, msg: 'Ya existe una invitación sin resolver entre estos dos jugadores.' };
    }
    return { ok: true };
  }
  if (text_(challenge.tipo) === 'liga') {
    if (challenge.status !== 'pendiente') return { ok: true };
    const challenges = loadAllChallengesMerged_();
    if (hasActiveLeagueMatch_(challenges, retadorRef, challenge.id)) {
      return { ok: false, msg: 'El retador ya tiene una invitación de liga activa.' };
    }
    if (hasActiveLeagueMatch_(challenges, retadoRef, challenge.id)) {
      return { ok: false, msg: 'El rival ya tiene una invitación de liga activa.' };
    }
    if (hasUnresolvedChallengeBetween_(challenges, retadorRef, retadoRef, challenge.id)) {
      return { ok: false, msg: 'Ya existe una invitación de liga sin resolver entre estos jugadores.' };
    }
    return { ok: true };
  }
  if (challenge.status !== 'pendiente') return { ok: true };

  const genero = normalizeGender_(challenge.genero);
  if (!genero) return { ok: false, msg: 'Género de desafío no válido.' };

  const ss = getSpreadsheet_();
  const entries = readRankingEntries_(ss, genero);
  const retadorIndex = findRankingEntryIndex_(entries, retadorRef);
  const retadoIndex  = findRankingEntryIndex_(entries, retadoRef);

  if (retadorIndex < 0 || retadoIndex < 0) {
    return { ok: false, msg: 'Ambos jugadores deben estar activos en la escalerilla.' };
  }
  if (!(retadoIndex < retadorIndex && retadorIndex - retadoIndex <= 3)) {
    return { ok: false, msg: 'Solo se puede desafiar hasta 3 posiciones superiores.' };
  }

  const challenges = loadAllChallengesMerged_();
  if (hasActiveChallengeInRole_(challenges, 'retador', retadorRef, challenge.id)) {
    return { ok: false, msg: 'El retador ya tiene un desafío activo como retador.' };
  }
  if (hasActiveChallengeInRole_(challenges, 'retado', retadoRef, challenge.id)) {
    return { ok: false, msg: 'El retado ya tiene un desafío activo como retado.' };
  }
  return { ok: true };
}

function challengeFromRow_(row) {
  const challenge = {
    id: text_(row[0]),
    retadorId: text_(row[1]),
    retadorNombre: text_(row[2]),
    retadorEmail: text_(row[3]),
    retadoId: text_(row[4]),
    retadoNombre: text_(row[5]),
    retadoEmail: text_(row[6]),
    genero: text_(row[7]),
    // Sheets suele convertir la fecha en un objeto Date; con text() quedaba
    // "Sun Nov 01 2026 …", que la liga no reconoce y daba el partido por
    // no jugado en los avisos automáticos.
    fecha: formatSheetDate_(row[8]),
    cancha: text_(row[9]),
    status: text_(row[10]) || 'pendiente',
    marcador: text_(row[11]) || null,
    ganadorId: text_(row[12]) || null,
    creado: text_(row[13]),
    actualizado: text_(row[14]),
    slot: formatSheetSlot_(row[15]),
    courtId: text_(row[16]) || '',
    eventId: text_(row[17]) || '',
    bookingId: text_(row[18]) || '',
    tipo: text_(row[19]) || 'ranking',
    fechaResultado: text_(row[20]) || '',
    resultadoIngresadoPor: text_(row[21]) || '',
    resultadoIngresadoPorEmail: text_(row[22]) || '',
    fechaConfirmacion: text_(row[23]) || '',
    confirmadoPor: text_(row[24]) || '',
    resultadoReclamado: row[25] === true || text_(row[25]) === 'true',
    reclamoResultado: text_(row[26]) || '',
    fechaReclamo: text_(row[27]) || '',
    reclamadoPor: text_(row[28]) || '',
    rankingAplicado: text_(row[29]) || ''
  };
  return normalizeChallengeCompletion_(challenge);
}

function hasRecordedChallengeResult_(challenge) {
  return Boolean(challenge && (text_(challenge.marcador) || text_(challenge.ganadorId)));
}

function normalizeChallengeCompletion_(challenge) {
  if (!challenge) return challenge;

  if (!challenge.status) {
    challenge.status = hasRecordedChallengeResult_(challenge) ? 'completado' : 'pendiente';
  } else if (challenge.status === 'terminado') {
    challenge.status = hasRecordedChallengeResult_(challenge) ? 'completado' : 'aceptado';
  }

  if (CHALLENGE_OFFICIAL_STATUSES.indexOf(challenge.status) < 0 && challenge.status !== 'eliminado') {
    challenge.status = hasRecordedChallengeResult_(challenge) ? 'completado' : 'pendiente';
  }

  if (hasRecordedChallengeResult_(challenge) && !challenge.fechaResultado) {
    challenge.fechaResultado = challenge.actualizado || challenge.creado || new Date().toISOString();
  }

  const now = new Date().getTime();
  if (challenge.status === 'pendiente') {
    const createdAt = challengeTime_(challenge.creado || challenge.actualizado);
    if (createdAt && now - createdAt >= CHALLENGE_RESPONSE_MS) {
      challenge.status = 'vencido';
      challenge.actualizado = challenge.actualizado || new Date().toISOString();
    }
  }

  if (challenge.status === 'resultado_pendiente' && !isChallengeResultDisputed_(challenge)) {
    const resultAt = challengeTime_(challenge.fechaResultado || challenge.actualizado);
    if (resultAt && now - resultAt >= CHALLENGE_RESULT_CONFIRM_MS) {
      challenge.status = 'completado';
      challenge.fechaConfirmacion = challenge.fechaConfirmacion || new Date().toISOString();
      challenge.confirmadoPor = challenge.confirmadoPor || 'automatico_24h';
      challenge.actualizado = challenge.fechaConfirmacion;
    }
  }
  return challenge;
}

function challengeToRow_(challenge) {
  return [
    challenge.id, challenge.retadorId, challenge.retadorNombre, challenge.retadorEmail,
    challenge.retadoId, challenge.retadoNombre, challenge.retadoEmail, challenge.genero,
    challenge.fecha, challenge.cancha, challenge.status, challenge.marcador, challenge.ganadorId,
    challenge.creado, challenge.actualizado, challenge.slot || '', challenge.courtId || '',
    challenge.eventId || '', challenge.bookingId || '', challenge.tipo || 'ranking',
    challenge.fechaResultado || '', challenge.resultadoIngresadoPor || '',
    challenge.resultadoIngresadoPorEmail || '', challenge.fechaConfirmacion || '',
    challenge.confirmadoPor || '', challenge.resultadoReclamado === true,
    challenge.reclamoResultado || '', challenge.fechaReclamo || '',
    challenge.reclamadoPor || '', challenge.rankingAplicado || ''
  ];
}

function publicChallenge_(challenge) {
  return {
    id: challenge.id,
    retadorId: challenge.retadorId, retadorNombre: challenge.retadorNombre,
    retadoId: challenge.retadoId, retadoNombre: challenge.retadoNombre,
    genero: challenge.genero, fecha: challenge.fecha, cancha: challenge.cancha,
    status: challenge.status, marcador: challenge.marcador || null,
    ganadorId: challenge.ganadorId || null, creado: challenge.creado,
    actualizado: challenge.actualizado, slot: challenge.slot || '',
    courtId: challenge.courtId || '', eventId: challenge.eventId || '',
    bookingId: challenge.bookingId || '', tipo: challenge.tipo || 'ranking',
    fechaResultado: challenge.fechaResultado || '',
    resultadoIngresadoPor: challenge.resultadoIngresadoPor || '',
    resultadoIngresadoPorEmail: challenge.resultadoIngresadoPorEmail || '',
    fechaConfirmacion: challenge.fechaConfirmacion || '',
    confirmadoPor: challenge.confirmadoPor || '',
    resultadoReclamado: challenge.resultadoReclamado === true,
    reclamoResultado: challenge.reclamoResultado || '',
    fechaReclamo: challenge.fechaReclamo || '',
    reclamadoPor: challenge.reclamadoPor || '',
    rankingAplicado: challenge.rankingAplicado || ''
  };
}

// =======================================================
// ✅ VALIDACIÓN DE MIEMBROS (Firebase + fallback)
// =======================================================

const KNOWN_PLAYER_EMAILS = [
  'uctenisclub@gmail.com',
  'dsilva@uct.cl'
];

function validateMember_(email) {
  const needle = text_(email).toLowerCase();
  if (!needle) return { ok: false, msg: 'Correo no proporcionado.' };

  // 1. Buscar en Socios (ranking_players)
  const result = findFirebasePlayerByEmail_(needle);
  if (result && result.player) {
    return { ok: true, msg: 'Miembro validado.', player: result.player, source: 'firebase' };
  }

  // 2. Buscar en Funcionarios (uct_staff)
  const staffResult = findFirebaseStaffByEmail_(needle);
  if (staffResult && staffResult.staff) {
    return { ok: true, msg: 'Funcionario validado.', player: staffResult.staff, source: 'staff' };
  }

  // 3. Socio inactivo (fuera de la escalerilla): sigue siendo socio y puede
  // reservar cancha; solo no juega escalerilla ni liga.
  const inactiveResult = findFirebasePlayerByEmail_(needle, true);
  if (inactiveResult && inactiveResult.player) {
    return { ok: true, msg: 'Socio validado (inactivo en la escalerilla).', player: inactiveResult.player, source: 'firebase', inactive: true };
  }

  if ((result && result.connectionError) || (staffResult && staffResult.connectionError)) {
    if (KNOWN_PLAYER_EMAILS.indexOf(needle) !== -1) {
      console.warn('Firebase no disponible, validando por lista de respaldo: ' + needle);
      return { ok: true, msg: 'Miembro validado (modo respaldo - Firebase no disponible).', source: 'fallback' };
    }
    return { ok: false, msg: 'Error temporal al verificar acceso. Por favor intenta nuevamente en unos segundos.' };
  }

  // 4. Cualquier correo institucional @uct.cl obtiene acceso de solo lectura,
  // aunque aún no esté cargado como socio/funcionario (debe activarlo un admin).
  if (needle.endsWith('@uct.cl') && needle !== '@uct.cl') {
    return { ok: true, msg: 'Acceso de solo lectura (correo institucional).', source: 'uct_domain', readOnly: true };
  }

  return { ok: false, msg: 'El correo no se encuentra registrado en Firebase.' };
}

/** Funcionario activo con ese correo: { staff } o null; { staff: null,
 * connectionError } si Firestore no respondió. Se recuerda unos minutos
 * (lo pide cada verificación de admin). */
function findFirebaseStaffByEmail_(email) {
  const needle = text_(email).toLowerCase();
  if (!needle || !CONFIG.FIREBASE_PROJECT_ID || !CONFIG.FIREBASE_API_KEY) return null;
  const memoKey = 'stf|' + needle;
  if (hasExecMemo_(memoKey)) return EXEC_MEMO[memoKey];
  const hash = cacheHash_(needle);
  const cacheKey = hash ? 'stf_' + hash : '';
  const cached = cacheGetJson_(cacheKey);
  if (cached) {
    EXEC_MEMO[memoKey] = cached.staff ? cached : null;
    return EXEC_MEMO[memoKey];
  }
  const result = queryFirebaseStaffByEmail_(needle);
  if (!result || !result.connectionError) {
    EXEC_MEMO[memoKey] = result;
    cachePutJson_(cacheKey, { staff: (result && result.staff) || null }, result ? 300 : 60);
  }
  return result;
}

function forgetCachedStaff_(email) {
  const needle = text_(email).toLowerCase();
  delete EXEC_MEMO['stf|' + needle];
  const hash = cacheHash_(needle);
  if (hash) cacheRemove_('stf_' + hash);
}

function queryFirebaseStaffByEmail_(needle) {
  try {
    const firestoreUrl = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents:runQuery?key='
      + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    const queryPayload = {
      structuredQuery: {
        from: [{ collectionId: 'uct_staff' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'emailLower' },
            op: 'EQUAL',
            value: { stringValue: needle }
          }
        },
        limit: 1
      }
    };
    const response = UrlFetchApp.fetch(firestoreUrl, bookingFetchOptions_('post', queryPayload));
    if (response.getResponseCode() !== 200) {
      console.warn('Respuesta no exitosa de Firestore para staff (' + response.getResponseCode() + ')');
      return { staff: null, connectionError: true };
    }
    const results = JSON.parse(response.getContentText());
    for (let i = 0; i < results.length; i++) {
      if (!results[i].document) continue;
      const staff = firebaseStaffFromDocument_(results[i].document);
      if (staff && staff.email && text_(staff.email).toLowerCase() === needle && staff.activo !== false) {
        return { staff: staff };
      }
    }
  } catch (error) {
    console.warn('Error al verificar staff en Firebase:', error.message);
    return { staff: null, connectionError: true };
  }
  return null;
}

function firebaseStaffFromDocument_(doc) {
  const fields = doc.fields || {};
  const id = text_(firestoreField_(fields, 'id')) || doc.name.split('/').pop();
  return {
    id: id,
    nombre: text_(firestoreField_(fields, 'nombre')),
    email: text_(firestoreField_(fields, 'email')),
    genero: text_(firestoreField_(fields, 'genero') || firestoreField_(fields, 'gender')),
    foto: text_(firestoreField_(fields, 'foto')),
    telefono: text_(firestoreField_(fields, 'telefono')),
    rut: text_(firestoreField_(fields, 'rut')),
    unidad: text_(firestoreField_(fields, 'unidad')),
    userType: 'funcionario',
    isAdmin: firestoreBool_(fields, 'isAdmin', false),
    activo: firestoreBool_(fields, 'activo', true)
  };
}

function challengeFirestoreUrl_(challengeId) {
  return 'https://firestore.googleapis.com/v1/projects/'
    + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents/ranking_challenges'
    + (challengeId ? '/' + encodeURIComponent(challengeId) : '')
    + '?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
}

function challengeFromFirestore_(raw, docId) {
  const src = raw || {};
  return normalizeChallengeCompletion_({
    id: text_(src.id) || text_(docId),
    retadorId: text_(src.retadorId),
    retadorNombre: text_(src.retadorNombre),
    retadorEmail: text_(src.retadorEmail),
    retadoId: text_(src.retadoId),
    retadoNombre: text_(src.retadoNombre),
    retadoEmail: text_(src.retadoEmail),
    genero: text_(src.genero),
    fecha: text_(src.fecha),
    cancha: text_(src.cancha),
    status: text_(src.status) || 'pendiente',
    marcador: text_(src.marcador),
    ganadorId: text_(src.ganadorId),
    creado: text_(src.creado),
    actualizado: text_(src.actualizado),
    slot: text_(src.slot),
    courtId: text_(src.courtId),
    eventId: text_(src.eventId),
    bookingId: text_(src.bookingId),
    tipo: text_(src.tipo) || 'ranking',
    fechaResultado: text_(src.fechaResultado),
    resultadoIngresadoPor: text_(src.resultadoIngresadoPor),
    resultadoIngresadoPorEmail: text_(src.resultadoIngresadoPorEmail),
    fechaConfirmacion: text_(src.fechaConfirmacion),
    confirmadoPor: text_(src.confirmadoPor),
    resultadoReclamado: src.resultadoReclamado === true || text_(src.resultadoReclamado).toLowerCase() === 'true',
    reclamoResultado: text_(src.reclamoResultado),
    fechaReclamo: text_(src.fechaReclamo),
    reclamadoPor: text_(src.reclamadoPor),
    rankingAplicado: text_(src.rankingAplicado)
  });
}

function getChallengeFromFirestore_(challengeId) {
  if (!CONFIG.FIREBASE_PROJECT_ID || !CONFIG.FIREBASE_API_KEY || !challengeId) return null;
  const response = UrlFetchApp.fetch(challengeFirestoreUrl_(challengeId), bookingFetchOptions_('get'));
  const code = response.getResponseCode();
  if (code === 404) return null;
  if (code !== 200) throw new Error('Firestore ranking_challenges GET ' + code);
  const body = JSON.parse(response.getContentText());
  const raw = firestoreValueToJs_({ mapValue: { fields: body.fields || {} } }) || {};
  return challengeFromFirestore_(raw, text_(body.name).split('/').pop() || challengeId);
}

function listChallengesFromFirestore_() {
  if (!CONFIG.FIREBASE_PROJECT_ID || !CONFIG.FIREBASE_API_KEY) return [];
  const list = [];
  let pageToken = '';
  for (let guard = 0; guard < 20; guard++) {
    const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents/ranking_challenges?pageSize=300&key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY)
      + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('get'));
    if (response.getResponseCode() !== 200) {
      throw new Error('Firestore ranking_challenges LIST ' + response.getResponseCode());
    }
    const body = JSON.parse(response.getContentText());
    (body.documents || []).forEach(function(d) {
      const raw = firestoreValueToJs_({ mapValue: { fields: d.fields || {} } }) || {};
      const id = text_(d.name).split('/').pop();
      list.push(challengeFromFirestore_(raw, id));
    });
    pageToken = body.nextPageToken || '';
    if (!pageToken) break;
  }
  return list;
}

function saveChallengeToFirestore_(challenge, extra) {
  const mirror = publicChallenge_(challenge);
  mirror.retadorEmail = challenge.retadorEmail;
  mirror.retadoEmail = challenge.retadoEmail;
  Object.keys(extra || {}).forEach(function(k) { mirror[k] = extra[k]; });
  if (!CONFIG.FIREBASE_PROJECT_ID || !CONFIG.FIREBASE_API_KEY || !challenge || !challenge.id) {
    return { ok: false, challenge: mirror, msg: 'Falta configuración de Firestore.' };
  }
  try {
    const fields = {};
    Object.keys(mirror).forEach(function(k) { fields[k] = jsToFirestoreValue_(mirror[k]); });
    const response = UrlFetchApp.fetch(challengeFirestoreUrl_(challenge.id), bookingFetchOptions_('patch', { fields: fields }));
    const code = response.getResponseCode();
    if (code >= 300) {
      const errText = response.getContentText().substring(0, 200);
      console.warn('Error guardando desafío en Firestore (' + challenge.id + '): ' + code + ' ' + errText);
      return { ok: false, challenge: mirror, msg: 'Firestore rechazó el guardado (' + code + ').' };
    }
    return { ok: true, challenge: mirror };
  } catch (e) {
    console.warn('Error guardando desafío en Firestore:', e.message);
    return { ok: false, challenge: mirror, msg: e.message };
  }
}

function loadAllChallengesMerged_() {
  const byId = {};
  const order = [];
  let sheetOk = false;
  try {
    const sheet = getChallengesSheet_({ readOnly: true });
    if (sheet) {
      sheetOk = true;
      loadAllChallenges_(sheet).forEach(function(c) {
        if (!c.id) return;
        byId[c.id] = c;
        order.push(c.id);
      });
    }
  } catch (e) {
    console.warn('loadAllChallengesMerged_ sheet:', e.message);
  }
  try {
    listChallengesFromFirestore_().forEach(function(c) {
      if (!c.id) return;
      const existing = byId[c.id];
      if (!existing) {
        byId[c.id] = c;
        order.push(c.id);
      } else {
        const fsStage = CHALLENGE_STATUS_STAGE[c.status];
        const shStage = CHALLENGE_STATUS_STAGE[existing.status];
        const fsTime = challengeTime_(c.actualizado || c.creado);
        const shTime = challengeTime_(existing.actualizado || existing.creado);
        if ((fsStage !== undefined && shStage !== undefined && fsStage > shStage) ||
            (fsStage === shStage && fsTime > shTime)) {
          byId[c.id] = Object.assign({}, existing, c);
        }
      }
    });
  } catch (e) {
    if (!sheetOk) throw e;
    console.warn('loadAllChallengesMerged_ firestore:', e.message);
  }
  return order.map(function(id) { return byId[id]; });
}

/**
 * Actualiza campos de un desafío en Firestore (ranking_challenges), que es lo
 * que leen el Ranking, la Liga y la portada. Va con la identidad del propio
 * Apps Script: sin ella Firestore rechazaba la escritura en silencio y los
 * cambios (resultados, confirmaciones, cancelaciones) quedaban solo en la
 * planilla. Devuelve true si Firestore lo aceptó.
 */
function updateChallengeInFirebase_(challengeId, fields) {
  if (!CONFIG.FIREBASE_PROJECT_ID || !CONFIG.FIREBASE_API_KEY || !challengeId) return false;
  try {
    const firestoreUrl = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents/ranking_challenges/'
      + encodeURIComponent(challengeId)
      + '?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);

    const docFields = {};
    const fieldPaths = [];
    Object.keys(fields).forEach(function(key) {
      const val = fields[key];
      if (val === null || val === undefined) return;
      docFields[key] = typeof val === 'boolean' ? { booleanValue: val } : { stringValue: String(val) };
      fieldPaths.push('updateMask.fieldPaths=' + encodeURIComponent(key));
    });
    if (!fieldPaths.length) return true;

    // Solo actualiza un desafío que ya está en Firestore: uno antiguo que
    // vive solo en la planilla no debe aparecer como registro a medias.
    const response = UrlFetchApp.fetch(firestoreUrl + '&currentDocument.exists=true&' + fieldPaths.join('&'),
      bookingFetchOptions_('patch', { fields: docFields }));
    if (response.getResponseCode() === 404) return false;
    if (response.getResponseCode() >= 300) {
      console.warn('Error updating Firebase Firestore (' + challengeId + '): ' + response.getContentText().substring(0, 200));
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Error updating Firebase Firestore:', err);
    return false;
  }
}

/** Campos de resultado de un desafío leído de la planilla, para Firestore. */
function challengeResultFields_(challenge) {
  return {
    status: challenge.status,
    marcador: challenge.marcador || '',
    ganadorId: challenge.ganadorId || '',
    actualizado: challenge.actualizado || new Date().toISOString(),
    fechaResultado: challenge.fechaResultado || '',
    resultadoIngresadoPor: challenge.resultadoIngresadoPor || '',
    resultadoIngresadoPorEmail: challenge.resultadoIngresadoPorEmail || '',
    fechaConfirmacion: challenge.fechaConfirmacion || '',
    confirmadoPor: challenge.confirmadoPor || '',
    resultadoReclamado: challenge.resultadoReclamado === true,
    reclamoResultado: challenge.reclamoResultado || ''
  };
}

// Avance de un desafío: un estado de más abajo nunca pisa a uno de más arriba.
const CHALLENGE_STATUS_STAGE = {
  pendiente: 0, aceptado: 0,
  resultado_pendiente: 1,
  completado: 2, wo_retador: 2, wo_retado: 2, rechazado: 2, vencido: 2, eliminado: 2
};

/**
 * Lleva a Firestore lo que la planilla ya sabe y Firestore no: resultados
 * anotados, confirmaciones (también las automáticas de 24 h), rechazos,
 * vencimientos y cancelaciones. Solo avanza estados (nunca vuelve atrás lo
 * que Firestore ya tiene más adelantado) y solo toca desafíos que existen en
 * ambos lados. Corre con el trigger de 30 minutos y con el diario; se puede
 * ejecutar a mano desde el editor para reparar de inmediato.
 */
function syncChallengesToFirestore() {
  const docs = {};
  let pageToken = '';
  for (let guard = 0; guard < 20; guard++) {
    const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents/ranking_challenges?pageSize=300&key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY)
      + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('get'));
    if (response.getResponseCode() !== 200) {
      console.warn('syncChallengesToFirestore: Firestore ' + response.getResponseCode());
      return { ok: false, msg: 'No se pudo leer Firestore (' + response.getResponseCode() + ').' };
    }
    const body = JSON.parse(response.getContentText());
    (body.documents || []).forEach(function(d) {
      const doc = firestoreValueToJs_({ mapValue: { fields: d.fields || {} } }) || {};
      docs[text_(d.name).split('/').pop()] = doc;
    });
    pageToken = body.nextPageToken || '';
    if (!pageToken) break;
  }

  const updated = [];
  const sheet = getChallengesSheet_({ readOnly: true });
  (sheet ? loadAllChallenges_(sheet) : []).forEach(function(c) {
    const doc = c.id && docs[c.id];
    if (!doc) return;
    const sheetStage = CHALLENGE_STATUS_STAGE[c.status];
    const docStage = CHALLENGE_STATUS_STAGE[text_(doc.status)];
    if (sheetStage === undefined || sheetStage <= (docStage === undefined ? -1 : docStage)) return;
    if (updateChallengeInFirebase_(c.id, challengeResultFields_(c))) {
      updated.push(c.id + ': ' + text_(doc.status) + ' → ' + c.status);
    }
  });
  if (updated.length) console.log('syncChallengesToFirestore: ' + updated.join(' | '));
  return { ok: true, updated: updated };
}

// Campo de la ficha con la inscripción de la temporada vigente (liga.js).
const LEAGUE_ENROLLMENT_FIELD = 'liga2026';
const LEAGUE_MAX_ADVANCE_DAYS = 21;

/** true si el jugador con ese correo está inscrito (y no retirado) en la
 * liga. Falla cerrado: ante cualquier error responde false. */
function isLeagueEnrolledEmail_(email) {
  const needle = text_(email).toLowerCase();
  if (!needle || !CONFIG.FIREBASE_PROJECT_ID || !CONFIG.FIREBASE_API_KEY) return false;
  try {
    const url = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents:runQuery?key='
      + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    const fieldsToTry = ['emailLower', 'email'];
    for (let i = 0; i < fieldsToTry.length; i++) {
      const response = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        payload: JSON.stringify({ structuredQuery: {
          from: [{ collectionId: 'ranking_players' }],
          where: { fieldFilter: { field: { fieldPath: fieldsToTry[i] }, op: 'EQUAL', value: { stringValue: needle } } },
          limit: 1
        } })
      });
      if (response.getResponseCode() !== 200) return false;
      const results = JSON.parse(response.getContentText());
      for (let j = 0; j < results.length; j++) {
        const doc = results[j].document;
        if (!doc) continue;
        const enrollment = firestoreValueToJs_((doc.fields || {})[LEAGUE_ENROLLMENT_FIELD]) || {};
        return enrollment.inscrito === true && enrollment.retirado !== true;
      }
    }
  } catch (err) {
    console.warn('No se pudo verificar la inscripción de liga:', err);
  }
  return false;
}

/** Busca la ficha de un socio por correo. Por defecto solo fichas activas;
 * con includeInactive también las inactivas (fuera de la escalerilla). */
function findFirebasePlayerByEmail_(email, includeInactive) {
  const needle = text_(email).toLowerCase();
  if (!needle || !CONFIG.FIREBASE_PROJECT_ID || !CONFIG.FIREBASE_API_KEY) return null;

  // Una sola búsqueda (activa o inactiva) sirve para ambos casos y se
  // recuerda unos minutos: el inicio de sesión y cada verificación de admin
  // la pedían de nuevo, hasta 4 consultas a Firestore por petición.
  const memoKey = 'ply|' + needle;
  const hash = cacheHash_(needle);
  const cacheKey = hash ? 'ply_' + hash : '';
  let lookup = hasExecMemo_(memoKey) ? EXEC_MEMO[memoKey] : cacheGetJson_(cacheKey);
  if (!lookup) {
    lookup = lookupFirebasePlayerByEmail_(needle);
    if (!lookup.connectionError) cachePutJson_(cacheKey, lookup, lookup.player ? 300 : 60);
  }
  if (!lookup.connectionError) EXEC_MEMO[memoKey] = lookup;

  if (lookup.connectionError) return { player: null, connectionError: true };
  if (lookup.player && (includeInactive || isFirebasePlayerActive_(lookup.player))) return { player: lookup.player };
  return null;
}

/** Ficha con ese correo, prefiriendo una activa: { player } (player null si
 * no hay) o { connectionError: true }. */
function lookupFirebasePlayerByEmail_(needle) {
  const fieldsToTry = ['emailLower', 'email'];
  let lastConnectionError = false;
  let inactive = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    lastConnectionError = false;
    for (let i = 0; i < fieldsToTry.length; i++) {
      const result = queryFirebasePlayerByEmailField_(fieldsToTry[i], needle, true);
      if (result && result.player) {
        if (isFirebasePlayerActive_(result.player)) return { player: result.player };
        inactive = inactive || result.player;
      }
      if (result && result.connectionError) lastConnectionError = true;
    }
    if (!lastConnectionError || inactive) break;
    if (attempt < 1) Utilities.sleep(1500);
  }

  if (inactive) return { player: inactive };
  if (lastConnectionError) return { player: null, connectionError: true };
  return { player: null };
}

function queryFirebasePlayerByEmailField_(fieldPath, email, includeInactive) {
  try {
    const firestoreUrl = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents:runQuery?key='
      + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    const queryPayload = {
      structuredQuery: {
        from: [{ collectionId: 'ranking_players' }],
        where: {
          fieldFilter: {
            field: { fieldPath: fieldPath },
            op: 'EQUAL',
            value: { stringValue: email }
          }
        },
        limit: 1
      }
    };
    const response = UrlFetchApp.fetch(firestoreUrl, bookingFetchOptions_('post', queryPayload));
    if (response.getResponseCode() !== 200) {
      console.warn('Respuesta no exitosa de Firestore (' + response.getResponseCode() + ')');
      return { player: null, connectionError: true };
    }
    const results = JSON.parse(response.getContentText());
    for (let i = 0; i < results.length; i++) {
      if (!results[i].document) continue;
      const player = firebasePlayerFromDocument_(results[i].document);
      if (player && player.email && text_(player.email).toLowerCase() === email && (includeInactive || isFirebasePlayerActive_(player))) {
        return { player: player };
      }
    }
    return null;
  } catch (fbError) {
    console.warn('Error de red al consultar Firebase Firestore:', fbError);
    return { player: null, connectionError: true };
  }
}

function firebasePlayerFromDocument_(doc) {
  const fields = doc.fields || {};
  const id = text_(firestoreField_(fields, 'id')) || doc.name.split('/').pop();
  return {
    id: id,
    nombre: text_(firestoreField_(fields, 'nombre')),
    email: text_(firestoreField_(fields, 'email')),
    genero: text_(firestoreField_(fields, 'genero') || firestoreField_(fields, 'gender')),
    categoria: text_(firestoreField_(fields, 'categoria')),
    mano: text_(firestoreField_(fields, 'mano') || firestoreField_(fields, 'manoHabil')),
    reves: text_(firestoreField_(fields, 'reves')),
    foto: text_(firestoreField_(fields, 'foto')),
    telefono: text_(firestoreField_(fields, 'telefono')),
    isAdmin: firestoreBool_(fields, 'isAdmin', false),
    activo: firestoreBool_(fields, 'activo', true),
    participaRanking: firestoreBool_(fields, 'participaRanking', true)
  };
}

function firestoreField_(fields, name) {
  const value = fields && fields[name];
  if (!value) return '';
  if (Object.prototype.hasOwnProperty.call(value, 'stringValue')) return value.stringValue;
  if (Object.prototype.hasOwnProperty.call(value, 'integerValue')) return Number(value.integerValue);
  if (Object.prototype.hasOwnProperty.call(value, 'doubleValue')) return Number(value.doubleValue);
  if (Object.prototype.hasOwnProperty.call(value, 'booleanValue')) return value.booleanValue;
  return '';
}

function firestoreBool_(fields, name, fallback) {
  const value = fields && fields[name];
  if (!value || !Object.prototype.hasOwnProperty.call(value, 'booleanValue')) return fallback;
  return value.booleanValue;
}

function isFirebasePlayerActive_(player) {
  return player.activo !== false;
}

// =======================================================
// 🔒 RUT — DATO SENSIBLE, FUERA DE LA COLECCIÓN PÚBLICA
// =======================================================
// El resto de la ficha de un jugador vive en Firestore (ranking_players),
// que el cliente lee directamente y por lo tanto es visible para cualquiera
// (aunque la UI solo lo muestre al dueño o a un admin, el dato viaja igual
// en la respuesta). El RUT se guarda aparte, en ranking_players_private,
// a la que el cliente nunca accede directamente: solo se lee/escribe aquí,
// con la identidad privilegiada del propio Apps Script, tras verificar que
// quien pide el dato es el dueño de esa ficha o un administrador.

function playerPrivateFirestoreUrl_(playerId) {
  return 'https://firestore.googleapis.com/v1/projects/'
    + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents/ranking_players_private/' + encodeURIComponent(playerId)
    + '?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
}

function playerPublicFirestoreUrl_(playerId) {
  return 'https://firestore.googleapis.com/v1/projects/'
    + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents/ranking_players/' + encodeURIComponent(playerId)
    + '?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
}

function isOwnerOrAdminOfPlayer_(playerId, idToken) {
  const verifiedEmail = verifyGoogleIdToken_(idToken);
  if (!verifiedEmail) return false;
  if (isAdminRequest_({ idToken: idToken })) return true;
  try {
    const response = UrlFetchApp.fetch(playerPublicFirestoreUrl_(playerId), bookingFetchOptions_('get', undefined, idToken));
    if (response.getResponseCode() !== 200) return false;
    const doc = JSON.parse(response.getContentText());
    const value = firestoreValueToJs_({ mapValue: { fields: doc.fields || {} } }) || {};
    return text_(value.emailLower || value.email).toLowerCase() === verifiedEmail;
  } catch (e) {
    return false;
  }
}

function getPlayerRut_(data) {
  const playerId = text_(data.playerId);
  if (!playerId) return { ok: false, msg: 'Falta el ID del jugador.' };
  if (!isOwnerOrAdminOfPlayer_(playerId, data.idToken)) {
    return { ok: false, msg: 'No tienes permiso para ver este dato.' };
  }
  try {
    const response = UrlFetchApp.fetch(playerPrivateFirestoreUrl_(playerId), bookingFetchOptions_('get', undefined, data.idToken));
    if (response.getResponseCode() === 404) return { ok: true, rut: '' };
    if (response.getResponseCode() !== 200) return { ok: false, msg: 'No se pudo leer el RUT.' };
    const doc = JSON.parse(response.getContentText());
    const value = firestoreValueToJs_({ mapValue: { fields: doc.fields || {} } }) || {};
    return { ok: true, rut: text_(value.rut) };
  } catch (e) {
    return { ok: false, msg: 'No se pudo leer el RUT: ' + e.message };
  }
}

function savePlayerRut_(data) {
  const playerId = text_(data.playerId);
  if (!playerId) return { ok: false, msg: 'Falta el ID del jugador.' };
  if (!isOwnerOrAdminOfPlayer_(playerId, data.idToken)) {
    return { ok: false, msg: 'No tienes permiso para editar este dato.' };
  }
  try {
    const response = UrlFetchApp.fetch(
      playerPrivateFirestoreUrl_(playerId),
      bookingFetchOptions_('patch', { fields: { rut: { stringValue: text_(data.rut) } } }, data.idToken)
    );
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
      return { ok: false, msg: 'No se pudo guardar el RUT.' };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, msg: 'No se pudo guardar el RUT: ' + e.message };
  }
}

/** Admin del sitio o integrante de la comisión de la liga. */
function isLeagueAdminRequest_(idToken) {
  const verifiedEmail = verifyGoogleIdToken_(idToken);
  if (!verifiedEmail) return false;
  const league = (CONFIG.LEAGUE_ADMIN_EMAILS || []).map(email => text_(email).toLowerCase());
  return league.indexOf(verifiedEmail) >= 0 || isAdminRequest_({ idToken: idToken });
}

/** Inscripción a la liga: se escribe en el campo `ligaAAAA` de la ficha
 * (ranking_players/{id}) con la identidad del Apps Script. El dueño de la
 * ficha solo puede inscribirse/darse de baja; el admin puede cambiar todo. */
function saveLeagueEnrollment_(data) {
  const playerId = text_(data.playerId);
  const field = text_(data.field);
  if (!playerId) return { ok: false, msg: 'Falta el ID del jugador.' };
  if (!/^liga\d{4}$/.test(field)) return { ok: false, msg: 'Temporada inválida.' };
  const isAdmin = isLeagueAdminRequest_(data.idToken);
  if (!isAdmin && !isOwnerOrAdminOfPlayer_(playerId, data.idToken)) {
    return { ok: false, msg: 'No tienes permiso para editar esta inscripción.' };
  }
  const patch = (data.patch && typeof data.patch === 'object') ? data.patch : {};
  const allowedForOwner = { inscrito: 1, retirado: 1, inscritoEn: 1, rama: 1, numero: 1 };
  const keys = Object.keys(patch);
  if (!keys.length) return { ok: false, msg: 'Sin cambios.' };
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!/^\w+$/.test(k)) return { ok: false, msg: 'Campo inválido.' };
    if (isAdmin) continue;
    if (!allowedForOwner[k]) return { ok: false, msg: 'No tienes permiso para cambiar "' + k + '".' };
    if (k === 'retirado' && patch[k] !== false) return { ok: false, msg: 'No tienes permiso para retirarte.' };
    if (k === 'numero' && patch[k] !== null) return { ok: false, msg: 'No tienes permiso para fijar tu número.' };
  }
  patch.updatedAt = patch.updatedAt || new Date().toISOString();
  try {
    const fields = {};
    const mask = [];
    Object.keys(patch).forEach(function(k) {
      if (k === 'updatedAt') return;
      fields[k] = jsToFirestoreValue_(patch[k]);
      mask.push('updateMask.fieldPaths=' + encodeURIComponent(field + '.' + k));
    });
    const doc = { fields: {} };
    doc.fields[field] = { mapValue: { fields: fields } };
    doc.fields.updatedAt = { stringValue: new Date().toISOString() };
    mask.push('updateMask.fieldPaths=updatedAt');
    const url = playerPublicFirestoreUrl_(playerId) + '&' + mask.join('&');
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('patch', doc, data.idToken));
    const code = response.getResponseCode();
    if (code < 200 || code >= 300) {
      return { ok: false, msg: 'No se pudo guardar la inscripción (' + code + '): ' + response.getContentText().substring(0, 160) };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, msg: 'No se pudo guardar la inscripción: ' + e.message };
  }
}

// =======================================================
// ⚙️ CONFIGURACIÓN DINÁMICA DE HORARIOS (editable por el admin)
// =======================================================

/** Convierte un valor de documento REST de Firestore (stringValue/mapValue/
 * arrayValue/...) a su equivalente JS plano, recursivamente. */
function firestoreValueToJs_(value) {
  if (!value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(firestoreValueToJs_);
  if ('mapValue' in value) {
    const out = {};
    const fields = value.mapValue.fields || {};
    Object.keys(fields).forEach(function(k) { out[k] = firestoreValueToJs_(fields[k]); });
    return out;
  }
  return null;
}

/**
 * Lee uct_config/schedule desde Firestore (horarios regulares por cancha/día,
 * anticipación máxima por tipo de usuario, límite de reservas diarias).
 * Retorna null si el documento no existe o Firestore no responde — en ese
 * caso el llamador debe seguir usando los valores hardcodeados de CONFIG,
 * exactamente el comportamiento de antes de que existiera este panel.
 */
function getDynamicScheduleConfig_(idToken) {
  if (!CONFIG.FIREBASE_PROJECT_ID || !CONFIG.FIREBASE_API_KEY) return null;
  const result = getScheduleConfigPublic_(idToken);
  if (!result.ok) console.warn('No se pudo leer la configuración dinámica de horarios:', result.msg);
  return result.ok ? result.config : null;
}

/**
 * Guarda uct_config/schedule con la identidad privilegiada del propio Apps
 * Script. El panel de admin intentaba escribir este documento directo desde
 * el navegador (SDK de Firestore) y las reglas de seguridad lo rechazaban
 * con "Missing or insufficient permissions" — el mismo problema que ya
 * resolvimos para la lectura, ahora del lado de la escritura.
 */
/**
 * Devuelve uct_config/schedule para el panel de admin y la página de
 * reservas (las reglas de Firestore no permiten leerlo desde el navegador).
 * Distingue "no existe" (config: null) de "falló la lectura" (ok: false),
 * para que el panel nunca guarde encima de una configuración que no pudo leer.
 */
function getScheduleConfigPublic_(idToken) {
  // Cada reserva y cada consulta de disponibilidad la leía de nuevo. Solo
  // cambia con saveScheduleConfig_, que borra esta copia al guardar.
  if (hasExecMemo_(SCHEDULE_CONFIG_CACHE_KEY)) return EXEC_MEMO[SCHEDULE_CONFIG_CACHE_KEY];
  const cached = cacheGetJson_(SCHEDULE_CONFIG_CACHE_KEY);
  if (cached) {
    EXEC_MEMO[SCHEDULE_CONFIG_CACHE_KEY] = cached;
    return cached;
  }
  try {
    const url = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents/uct_config/schedule?key='
      + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    // Autentica con la identidad del Apps Script (scope datastore): las
    // reglas de Firestore no dejan leer este documento a los socios.
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('get', undefined, idToken));
    const code = response.getResponseCode();
    if (code !== 200 && code !== 404) return { ok: false, msg: 'No se pudo leer la configuración (' + code + ').' };
    const doc = code === 200 ? JSON.parse(response.getContentText()) : {};
    const result = { ok: true, config: doc.fields ? firestoreValueToJs_({ mapValue: { fields: doc.fields } }) : null };
    EXEC_MEMO[SCHEDULE_CONFIG_CACHE_KEY] = result;
    cachePutJson_(SCHEDULE_CONFIG_CACHE_KEY, result, 300);
    return result;
  } catch (e) {
    return { ok: false, msg: 'No se pudo leer la configuración: ' + e.message };
  }
}

// Horas mínimas antes del inicio de un bloque para poder reservarlo (0 = hasta
// que empiece). Configurable desde el panel de admin; por defecto 3.
function parseMinLeadHours_(value) {
  var n = Number(value);
  if (value === '' || value === null || value === undefined || !isFinite(n) || n < 0) return 3;
  return Math.min(n, 72);
}

// Canchas cerradas sin fecha de término desde "Estado de canchas" del admin:
// { cjp1: { reason: 'Mal estado', since: ISO } }. Solo se aceptan IDs reales.
function sanitizeClosedCourts_(value) {
  const out = {};
  if (!value || typeof value !== 'object') return out;
  Object.keys(value).forEach(function(courtId) {
    if (!CONFIG.CALENDARS[courtId] || !value[courtId]) return;
    out[courtId] = {
      reason: text_(value[courtId].reason).substring(0, 80),
      since: text_(value[courtId].since) || new Date().toISOString()
    };
  });
  return out;
}

// Franjas semanales de "Clases UCTenis" (Horarios → Parámetros del admin):
// [{ day: 0..6 (0=Dom), slot: 'HH:mm', courts: ['cjp1', ...] }].
// Si nunca se configuraron, rigen las de siempre (martes y miércoles 18:00 en CJP).
const DEFAULT_CLASS_BLOCKS = [
  { day: 2, slot: '18:00', courts: ['cjp1', 'cjp2'] },
  { day: 3, slot: '18:00', courts: ['cjp1', 'cjp2'] }
];

function sanitizeClassBlocks_(value) {
  if (!Array.isArray(value)) return DEFAULT_CLASS_BLOCKS;
  return value.map(function(block) {
    return {
      day: Number(block && block.day),
      slot: text_(block && block.slot),
      courts: (Array.isArray(block && block.courts) ? block.courts : []).map(text_).filter(function(c) { return CONFIG.CALENDARS[c]; })
    };
  }).filter(function(block) {
    return block.day >= 0 && block.day <= 6 && /^\d{1,2}:\d{2}$/.test(block.slot) && block.courts.length;
  });
}

function getClassBlocks_(dynamicConfig) {
  return dynamicConfig && Array.isArray(dynamicConfig.classBlocks) ? sanitizeClassBlocks_(dynamicConfig.classBlocks) : DEFAULT_CLASS_BLOCKS;
}

function isClassBlockSlot_(classBlocks, courtId, dayOfWeek, slot) {
  return classBlocks.some(function(block) {
    return block.day === dayOfWeek && block.slot === slot && block.courts.indexOf(courtId) >= 0;
  });
}

function saveScheduleConfig_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };
  try {
    const config = {
      courtSlots: data.courtSlots || {},
      maxAdvanceDays: data.maxAdvanceDays || {},
      maxBookingsPerDay: Number(data.maxBookingsPerDay) > 0 ? Number(data.maxBookingsPerDay) : 1,
      minLeadHours: parseMinLeadHours_(data.minLeadHours),
      closedCourts: sanitizeClosedCourts_(data.closedCourts),
      classBlocks: sanitizeClassBlocks_(data.classBlocks),
      updatedAt: new Date().toISOString(),
      updatedBy: text_(data.actorEmail || data.adminEmail)
    };
    const fields = {};
    Object.keys(config).forEach(function(key) { fields[key] = jsToFirestoreValue_(config[key]); });
    const url = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents/uct_config/schedule?key='
      + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('patch', { fields: fields }, data.idToken));
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
      return { ok: false, msg: 'No se pudo guardar la configuración: ' + response.getContentText().substring(0, 200) };
    }
    delete EXEC_MEMO[SCHEDULE_CONFIG_CACHE_KEY];
    cacheRemove_(SCHEDULE_CONFIG_CACHE_KEY);
    invalidateSlotsCache_();
    // El panel usa savedFields para detectar si este backend ya conoce los campos nuevos
    return { ok: true, savedFields: Object.keys(config) };
  } catch (e) {
    return { ok: false, msg: 'No se pudo guardar la configuración: ' + e.message };
  }
}

// =======================================================
// 🗄️ RESERVAS — FIRESTORE COMO FUENTE PRINCIPAL
// =======================================================

const BOOKING_COLLECTION = 'court_bookings';
const BOOKING_ACTIVE_STATUSES = ['pending_calendar', 'confirmed', 'calendar_retry'];
const BOOKING_SYNC_ALERT_AFTER = 5;
const BOOKING_SYNC_ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const BOOKING_SYNC_PROPERTY_KEY = 'UCTENIS_BOOKING_SYNC_STATUS';

function bookingDocumentId_(courtId, dateStr, slot) {
  return [text_(courtId).toLowerCase(), text_(dateStr), text_(slot).replace(':', '')].join('_');
}

function isActiveBookingStatus_(status) {
  return BOOKING_ACTIVE_STATUSES.indexOf(text_(status)) >= 0;
}

function jsToFirestoreValue_(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(jsToFirestoreValue_) } };
  if (typeof value === 'object') {
    const fields = {};
    Object.keys(value).forEach(function(key) { fields[key] = jsToFirestoreValue_(value[key]); });
    return { mapValue: { fields: fields } };
  }
  return { stringValue: String(value) };
}

function bookingToFirestoreFields_(booking) {
  const fields = {};
  Object.keys(booking || {}).forEach(function(key) {
    // El RUT sólo se usa al crear la invitación Calendar y no se persiste
    // en la colección operacional de reservas.
    if (key === 'rut') return;
    if (booking[key] !== undefined) fields[key] = jsToFirestoreValue_(booking[key]);
  });
  return fields;
}

function bookingFromFirestoreDocument_(doc) {
  if (!doc || !doc.fields) return null;
  const booking = firestoreValueToJs_({ mapValue: { fields: doc.fields } }) || {};
  booking.id = text_(booking.id) || text_(doc.name).split('/').pop();
  return booking;
}

function bookingFirestoreUrl_(path) {
  return 'https://firestore.googleapis.com/v1/projects/'
    + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents/' + path
    + '?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
}

function bookingFetchOptions_(method, payload, idToken) {
  const options = { method: method || 'get', muteHttpExceptions: true };
  if (payload !== undefined) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }
  // Firestore se consume con la identidad del propietario del Apps Script.
  // Esto evita exponer escrituras directas de reservas a los clientes y hace
  // que las reglas de negocio vivan exclusivamente en este backend.
  try {
    options.headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  } catch (serverAuthError) {
    // Fallback útil sólo en entornos de prueba; en Apps Script debe utilizarse
    // el scope datastore declarado en appsscript.json.
    if (idToken) options.headers = { Authorization: 'Bearer ' + idToken };
  }
  return options;
}

function getBookingDocument_(id, idToken) {
  if (!id) return { ok: false, notFound: true };
  try {
    const response = UrlFetchApp.fetch(
      bookingFirestoreUrl_(BOOKING_COLLECTION + '/' + encodeURIComponent(id)),
      bookingFetchOptions_('get', undefined, idToken)
    );
    const code = response.getResponseCode();
    if (code === 404) return { ok: true, notFound: true, booking: null };
    if (code !== 200) return { ok: false, msg: 'Firestore GET ' + code + ': ' + response.getContentText().substring(0, 180) };
    return { ok: true, booking: bookingFromFirestoreDocument_(JSON.parse(response.getContentText())) };
  } catch (error) {
    return { ok: false, msg: 'No se pudo leer la reserva: ' + error.message };
  }
}

function saveBookingDocument_(booking, idToken) {
  try {
    const response = UrlFetchApp.fetch(
      bookingFirestoreUrl_(BOOKING_COLLECTION + '/' + encodeURIComponent(booking.id)),
      bookingFetchOptions_('patch', { fields: bookingToFirestoreFields_(booking) }, idToken)
    );
    const code = response.getResponseCode();
    if (code < 200 || code >= 300) {
      return { ok: false, msg: 'Firestore PATCH ' + code + ': ' + response.getContentText().substring(0, 220) };
    }
    // Cambió la ocupación de ese día: lo ya leído o guardado queda viejo.
    delete EXEC_MEMO['bk|' + text_(booking.date)];
    invalidateSlotsCache_(text_(booking.date));
    return { ok: true, booking: bookingFromFirestoreDocument_(JSON.parse(response.getContentText())) };
  } catch (error) {
    return { ok: false, msg: 'No se pudo guardar la reserva: ' + error.message };
  }
}

function queryBookingDocuments_(fieldPath, fieldValue, idToken) {
  try {
    const url = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents:runQuery?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    const structuredQuery = { from: [{ collectionId: BOOKING_COLLECTION }] };
    if (fieldPath) {
      structuredQuery.where = {
        fieldFilter: {
          field: { fieldPath: fieldPath },
          op: 'EQUAL',
          value: jsToFirestoreValue_(fieldValue)
        }
      };
    }
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('post', { structuredQuery: structuredQuery }, idToken));
    const code = response.getResponseCode();
    if (code !== 200) return { ok: false, bookings: [], msg: 'Firestore query ' + code + ': ' + response.getContentText().substring(0, 180) };
    const rows = JSON.parse(response.getContentText()) || [];
    return {
      ok: true,
      bookings: rows.map(function(row) { return bookingFromFirestoreDocument_(row.document); }).filter(Boolean)
    };
  } catch (error) {
    return { ok: false, bookings: [], msg: 'No se pudieron consultar reservas: ' + error.message };
  }
}

function getDatabaseBookingsForDate_(dateStr, idToken) {
  // createBooking_ la pedía dos veces (límite diario y disponibilidad en
  // vivo); dentro de una misma petición basta una, hasta que se guarde una
  // reserva de ese día (saveBookingDocument_ borra la copia).
  const memoKey = 'bk|' + text_(dateStr);
  if (hasExecMemo_(memoKey)) return EXEC_MEMO[memoKey];
  const result = queryBookingDocuments_('date', dateStr, idToken);
  if (!result.ok) return result;
  result.bookings = result.bookings.filter(function(booking) { return isActiveBookingStatus_(booking.status); });
  EXEC_MEMO[memoKey] = result;
  return result;
}

/**
 * Igual que getDatabaseBookingsForDate pero para un rango [dateFrom, dateTo]
 * inclusive en una sola consulta a Firestore, en vez de una consulta por
 * día — usado por el calendario semanal del panel admin para no encadenar
 * 7 llamadas remotas seguidas.
 */
function getDatabaseBookingsForDateRange_(dateFrom, dateTo, idToken) {
  try {
    const url = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents:runQuery?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    const structuredQuery = {
      from: [{ collectionId: BOOKING_COLLECTION }],
      where: {
        compositeFilter: {
          op: 'AND',
          filters: [
            { fieldFilter: { field: { fieldPath: 'date' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: dateFrom } } },
            { fieldFilter: { field: { fieldPath: 'date' }, op: 'LESS_THAN_OR_EQUAL',    value: { stringValue: dateTo   } } }
          ]
        }
      }
    };
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('post', { structuredQuery: structuredQuery }, idToken));
    const code = response.getResponseCode();
    if (code !== 200) return { ok: false, bookings: [], msg: 'Firestore query ' + code + ': ' + response.getContentText().substring(0, 180) };
    const rows = JSON.parse(response.getContentText()) || [];
    const bookings = rows.map(function(row) { return bookingFromFirestoreDocument_(row.document); })
      .filter(Boolean)
      .filter(function(booking) { return isActiveBookingStatus_(booking.status); });
    return { ok: true, bookings: bookings };
  } catch (error) {
    return { ok: false, bookings: [], msg: 'No se pudieron consultar reservas: ' + error.message };
  }
}

function publicBooking_(booking) {
  return {
    id: booking.id,
    courtId: booking.courtId,
    fecha: booking.date,
    date: booking.date,
    slot: booking.slot,
    status: booking.status,
    calendarEventId: booking.calendarEventId || '',
    creado: booking.createdAt || '',
    actualizado: booking.updatedAt || ''
  };
}

function createBookingCalendarEvent_(booking) {
  const calId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS[booking.courtId] || CONFIG.CALENDARS['cec1'];
  const calendar = CalendarApp.getCalendarById(calId);
  if (!calendar) throw new Error('Calendario maestro de canchas no encontrado.');
  const startTime = makeLocalDate_(booking.date, booking.slot);
  const endTime = new Date(startTime.getTime() + 90 * 60000);
  const courtName = getCourtName_(booking.courtId);
  const description = [
    'Reserva automática generada desde la plataforma web.',
    'Reserva-ID: ' + booking.id,
    'Cancha: ' + courtName + ' (' + booking.courtId + ')',
    'Usuario: ' + booking.name,
    'Correo: ' + booking.email,
    'RUT: ' + (booking.rut || 'No registrado'),
    'Tipo: ' + booking.userTypeLabel
  ].join('\n');
  const guestEmails = Array.isArray(booking.guestEmails) && booking.guestEmails.length
    ? booking.guestEmails.filter(Boolean)
    : [booking.email].filter(Boolean);
  const eventTitle = booking.matchTitle || ('[' + courtName + '] Reserva UCTenis - ' + booking.name);
  return calendar.createEvent(eventTitle, startTime, endTime, {
    description: description,
    location: courtName,
    guests: guestEmails.join(','),
    sendInvites: true
  });
}

function releaseChallengeBooking_(bookingId, courtId) {
  const stored = getBookingDocument_(bookingId);
  if (stored.ok && stored.booking) {
    const booking = stored.booking;
    const now = new Date().toISOString();
    booking.status = 'cancelled';
    booking.cancelledAt = now;
    booking.updatedAt = now;
    booking.cancelledBy = 'challenge_response';
    booking.calendarCleanupPending = Boolean(booking.calendarEventId);
    saveBookingDocument_(booking);
    const calId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS[booking.courtId] || CONFIG.CALENDARS['cec1'];
    if (booking.calendarEventId && calId) {
      const calendar = CalendarApp.getCalendarById(calId);
      const event = calendar && calendar.getEventById(booking.calendarEventId);
      if (event) event.deleteEvent();
    }
    booking.calendarCleanupPending = false;
    booking.syncError = '';
    booking.updatedAt = new Date().toISOString();
    saveBookingDocument_(booking);
    return true;
  }

  // Compatibilidad con desafíos anteriores, donde bookingId era el eventId.
  const calId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS[courtId] || CONFIG.CALENDARS['cec1'];
  if (bookingId && calId) {
    const legacyCalendar = CalendarApp.getCalendarById(calId);
    const legacyEvent = legacyCalendar && legacyCalendar.getEventById(bookingId);
    if (legacyEvent) legacyEvent.deleteEvent();
  }
  return false;
}

function findCalendarEventForBooking_(booking) {
  const calId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS[booking.courtId] || CONFIG.CALENDARS['cec1'];
  const calendar = CalendarApp.getCalendarById(calId);
  if (!calendar) return null;
  if (booking.calendarEventId) {
    const byId = calendar.getEventById(booking.calendarEventId);
    if (byId) return byId;
  }
  const start = makeLocalDate_(booking.date, booking.slot);
  const end = new Date(start.getTime() + 90 * 60000);
  const marker = 'reserva-id: ' + text_(booking.id).toLowerCase();
  const events = calendar.getEvents(start, end);
  for (let i = 0; i < events.length; i++) {
    if ((events[i].getDescription() || '').toLowerCase().indexOf(marker) >= 0) return events[i];
  }
  return null;
}

function recordBookingSyncRun_(summary) {
  const now = new Date().toISOString();
  const previousRaw = PropertiesService.getScriptProperties().getProperty(BOOKING_SYNC_PROPERTY_KEY);
  let previous = {};
  try { previous = previousRaw ? JSON.parse(previousRaw) : {}; } catch (e) {}
  const status = {
    lastRunAt: now,
    lastRunOk: summary.ok === true && Number(summary.failed || 0) === 0,
    lastSuccessfulSyncAt: summary.ok === true && Number(summary.failed || 0) === 0
      ? now
      : (previous.lastSuccessfulSyncAt || ''),
    confirmed: Number(summary.confirmed || 0),
    cleaned: Number(summary.cleaned || 0),
    failed: Number(summary.failed || 0),
    scanned: Number(summary.scanned || 0),
    msg: text_(summary.msg)
  };
  PropertiesService.getScriptProperties().setProperty(BOOKING_SYNC_PROPERTY_KEY, JSON.stringify(status));
  return status;
}

function sendBookingSyncFailureAlert_(booking, errorMessage) {
  const attempts = Number(booking.syncAttempts || 0);
  if (attempts < BOOKING_SYNC_ALERT_AFTER) return false;
  const lastAlertMs = booking.syncAlertedAt ? new Date(booking.syncAlertedAt).getTime() : 0;
  if (lastAlertMs && Date.now() - lastAlertMs < BOOKING_SYNC_ALERT_COOLDOWN_MS) return false;

  const adminEmails = (CONFIG.ADMINS.emails || []).filter(Boolean).join(',');
  if (!adminEmails) return false;
  try {
    MailApp.sendEmail({
      to: adminEmails,
      subject: '⚠️ UCTenis: reserva sin sincronizar tras ' + attempts + ' intentos',
      htmlBody: [
        '<div style="font-family:Arial,sans-serif;max-width:560px;">',
        '<h2 style="color:#c0392b;">⚠️ Fallo persistente de sincronización</h2>',
        '<p>Una reserva no pudo sincronizarse correctamente con Google Calendar.</p>',
        '<table style="border-collapse:collapse;width:100%;">',
        '<tr><td style="padding:6px;border:1px solid #ddd;">Reserva</td><td style="padding:6px;border:1px solid #ddd;"><strong>' + text_(booking.id) + '</strong></td></tr>',
        '<tr><td style="padding:6px;border:1px solid #ddd;">Cancha</td><td style="padding:6px;border:1px solid #ddd;">' + text_(booking.courtId).toUpperCase() + '</td></tr>',
        '<tr><td style="padding:6px;border:1px solid #ddd;">Fecha y hora</td><td style="padding:6px;border:1px solid #ddd;">' + text_(booking.date) + ' ' + text_(booking.slot) + '</td></tr>',
        '<tr><td style="padding:6px;border:1px solid #ddd;">Intentos</td><td style="padding:6px;border:1px solid #ddd;">' + attempts + '</td></tr>',
        '<tr><td style="padding:6px;border:1px solid #ddd;">Error</td><td style="padding:6px;border:1px solid #ddd;">' + text_(errorMessage) + '</td></tr>',
        '</table><p>Revisa el panel de administración de UCTenis.</p></div>'
      ].join(''),
      name: 'UCTenis Club'
    });
    booking.syncAlertedAt = new Date().toISOString();
    return true;
  } catch (alertError) {
    console.warn('No se pudo enviar alerta de sincronización:', alertError.message);
    return false;
  }
}

function retryPendingBookingSync_(idToken) {
  const result = queryBookingDocuments_('', '', idToken);
  if (!result.ok) {
    recordBookingSyncRun_({ ok: false, failed: 1, msg: result.msg });
    return result;
  }
  const nowMs = Date.now();
  let confirmed = 0, cleaned = 0, failed = 0, deferred = 0;

  // Solo se releen las reservas que de verdad tienen algo pendiente. Antes
  // se releía una por una toda la colección (hasta 500 por pasada, cada
  // pocos minutos) y eso agotaba la cuota diaria de UrlFetch de Google,
  // dejando sin servicio el inicio de sesión y las reservas.
  const needsWork = result.bookings.filter(function(booking) {
    if (booking.status === 'cancelled') return booking.calendarCleanupPending === true;
    if (['pending_calendar', 'calendar_retry'].indexOf(booking.status) < 0) return false;
    try {
      const start = makeLocalDate_(booking.date, booking.slot).getTime();
      return isNaN(start) || start + 90 * 60000 >= nowMs;
    } catch (e) {
      return true; // fecha ilegible: que el ciclo normal la registre como fallo
    }
  });

  needsWork.slice(0, 100).forEach(function(staleBooking) {
    // Lock corto por reserva (no por todo el batch, para no bloquear al
    // resto de la app durante todo el run) y relectura fresca justo antes
    // de escribir: la reserva que trajo la consulta en bloque puede estar
    // desactualizada si el usuario la canceló mientras tanto, y un PATCH a
    // ciegas sobre esa copia vieja resucitaría la cancelación.
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) { deferred++; return; }
    try {
      const fresh = getBookingDocument_(staleBooking.id, idToken);
      if (!fresh.ok || !fresh.booking) return;
      const booking = fresh.booking;

      if (booking.status === 'cancelled' && booking.calendarCleanupPending) {
        booking.syncAttempts = Number(booking.syncAttempts || 0) + 1;
        booking.lastSyncAttemptAt = new Date().toISOString();
        const cancelledEvent = findCalendarEventForBooking_(booking);
        if (cancelledEvent) cancelledEvent.deleteEvent();
        booking.calendarCleanupPending = false;
        booking.syncError = '';
        booking.lastSuccessfulSyncAt = new Date().toISOString();
        booking.updatedAt = new Date().toISOString();
        if (saveBookingDocument_(booking, idToken).ok) cleaned++;
        return;
      }
      if (['pending_calendar', 'calendar_retry'].indexOf(booking.status) < 0) return;
      const start = makeLocalDate_(booking.date, booking.slot);
      if (start.getTime() + 90 * 60000 < nowMs) return;

      booking.syncAttempts = Number(booking.syncAttempts || 0) + 1;
      booking.lastSyncAttemptAt = new Date().toISOString();
      let event = findCalendarEventForBooking_(booking);
      if (!event) event = createBookingCalendarEvent_(booking);
      booking.calendarEventId = event.getId();
      booking.status = 'confirmed';
      booking.calendarSyncedAt = new Date().toISOString();
      booking.lastSuccessfulSyncAt = booking.calendarSyncedAt;
      booking.updatedAt = booking.calendarSyncedAt;
      booking.syncError = '';
      if (saveBookingDocument_(booking, idToken).ok) confirmed++;
      else failed++;
    } catch (error) {
      const booking = staleBooking;
      booking.syncAttempts = Number(booking.syncAttempts || 0) + (booking.lastSyncAttemptAt ? 0 : 1);
      booking.lastSyncAttemptAt = booking.lastSyncAttemptAt || new Date().toISOString();
      booking.status = booking.status === 'cancelled' ? 'cancelled' : 'calendar_retry';
      booking.syncError = error.message;
      sendBookingSyncFailureAlert_(booking, error.message);
      booking.updatedAt = new Date().toISOString();
      saveBookingDocument_(booking, idToken);
      failed++;
    } finally {
      lock.releaseLock();
    }
  });
  const summary = { ok: true, confirmed: confirmed, cleaned: cleaned, failed: failed, deferred: deferred, scanned: result.bookings.length };
  summary.runStatus = recordBookingSyncRun_(summary);
  return summary;
}

/**
 * Función destinada a un trigger de tiempo (recomendado: cada 5 minutos).
 * Reintenta invitaciones pendientes y limpia eventos de reservas canceladas.
 */
function runBookingSyncTrigger() {
  const result = retryPendingBookingSync_();
  if (!result.ok) console.error('runBookingSyncTrigger:', result.msg);
  return result;
}

// =======================================================
// 📅 CALENDARIOS — DISPONIBILIDAD Y RESERVAS
// =======================================================

function getChileOffsetStr_(dateStr) {
  var noonUTC = new Date(dateStr + 'T12:00:00Z');
  var raw = Utilities.formatDate(noonUTC, 'America/Santiago', 'Z');
  return raw.slice(0, 3) + ':' + raw.slice(3);
}

function makeLocalDate_(dateStr, slot) {
  var offsetStr = getChileOffsetStr_(dateStr);
  return new Date(dateStr + 'T' + slot + ':00' + offsetStr);
}

/**
 * Fechas especiales de la hoja 'horarios_especiales' agrupadas por día:
 * { 'yyyy-MM-dd': [[courtId, tipo], ...] }. Abrir la planilla tarda; como
 * solo cambia desde adminFreeSpecialSlots_/adminRemoveSpecialSlots_ (que
 * borran esta copia), se guarda 10 minutos. Si la hoja no se puede leer se
 * sigue sin fechas especiales, como antes.
 */
function getSpecialDatesIndex_() {
  if (hasExecMemo_(SPECIAL_DATES_CACHE_KEY)) return EXEC_MEMO[SPECIAL_DATES_CACHE_KEY];
  const cached = cacheGetJson_(SPECIAL_DATES_CACHE_KEY);
  if (cached) {
    EXEC_MEMO[SPECIAL_DATES_CACHE_KEY] = cached;
    return cached;
  }
  const index = {};
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SHEET_MIEMBROS_ID);
    const sheet = ss.getSheetByName('horarios_especiales');
    if (sheet && sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues().forEach(function(row) {
        const fecha = dateCellToStr_(row[0], ss);
        const courtId = text_(row[1]);
        if (!fecha || !courtId) return;
        (index[fecha] = index[fecha] || []).push([courtId, text_(row[2])]);
      });
    }
  } catch (error) {
    console.warn('No se pudieron leer las fechas especiales:', error.message);
    return index;
  }
  EXEC_MEMO[SPECIAL_DATES_CACHE_KEY] = index;
  cachePutJson_(SPECIAL_DATES_CACHE_KEY, index, 600);
  return index;
}

function forgetSpecialDates_() {
  delete EXEC_MEMO[SPECIAL_DATES_CACHE_KEY];
  cacheRemove_(SPECIAL_DATES_CACHE_KEY);
  invalidateSlotsCache_();
}

function getAvailableSlots_(dateStr, idToken, courtIdFilter) {
  var offsetStr = getChileOffsetStr_(dateStr);
  var startOfDay = new Date(dateStr + 'T00:00:00' + offsetStr);
  var endOfDay   = new Date(dateStr + 'T23:59:59' + offsetStr);
  var noonUTC = new Date(dateStr + 'T12:00:00Z');
  var dayOfWeek = parseInt(Utilities.formatDate(noonUTC, 'America/Santiago', 'u'), 10) % 7;

  let result = { ok: true, date: dateStr, courts: {}, playable: {}, busyLabels: {}, bookingSource: 'database' };

  // Las reservas propias de la plataforma se leen primero desde Firestore.
  const databaseResult = getDatabaseBookingsForDate_(dateStr, idToken);
  const databaseBusy = {};
  if (databaseResult.ok) {
    databaseResult.bookings.forEach(function(booking) {
      databaseBusy[text_(booking.courtId) + '|' + text_(booking.slot)] = true;
    });
  } else {
    result.bookingSource = 'calendar_fallback';
    result.bookingWarning = databaseResult.msg || 'Firestore no disponible.';
  }

  const specialCourts = {};
  const closedCourts = {};
  const specialIndex = getSpecialDatesIndex_();
  (specialIndex[dateStr] || []).forEach(function(entry) {
    if (entry[1] === 'all_day') specialCourts[entry[0]] = true;
    else if (entry[1] === 'closed') closedCourts[entry[0]] = true;
  });

  const dynamicConfig = getDynamicScheduleConfig_(idToken);
  const courtSlotsSource = (dynamicConfig && dynamicConfig.courtSlots) || CONFIG.COURT_SLOTS;
  // Cierre indefinido desde "Estado de canchas"; una fecha especial que abre
  // todos los horarios ese día sigue mandando sobre él.
  const adminClosedCourts = (dynamicConfig && dynamicConfig.closedCourts) || {};
  const classBlocks = getClassBlocks_(dynamicConfig);
  result.closedReasons = {};

  // Leer Calendar una sola vez desde el calendario maestro (Cancha CEC 1)
  const mainCalId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS['cec1'];
  const calendar = CalendarApp.getCalendarById(mainCalId);
  let allEvents = [];
  if (calendar) {
    try {
      allEvents = calendar.getEvents(startOfDay, endOfDay);
    } catch (e) {
      console.warn('No se pudo leer el calendario maestro:', e.message);
    }
  }

  // Indexar tiempos ocupados por cancha
  const busyTimesByCourt = { cec1: [], cec2: [], cjp1: [], cjp2: [] };
  allEvents.forEach(e => {
    // Los cierres/aperturas de "Fechas especiales" se leen de la planilla
    // (specialCourts/closedCourts arriba); su evento en Calendar es solo un
    // reflejo. Si quedó huérfano (período ya borrado) no debe bloquear la cancha.
    if (isSpecialPeriodMirrorEvent_(e)) return;
    const rawTitle = e.getTitle() || '';
    const title = rawTitle.toLowerCase();
    const isClass = title.includes('clases uctenis') || title.includes('clase uctenis');

    // Modo estricto: un evento cuya cancha no se puede determinar con
    // certeza NO debe asumirse como 'cec1' — eso liberaría las otras 3
    // canchas para ese horario aunque el evento real las esté ocupando.
    // Se trata como ocupado en las 4 canchas (falla cerrado) hasta que un
    // admin lo etiquete correctamente.
    const eventCourt = detectCourtFromEvent_(e, true);
    // Calendar solo informa ocupación. El rótulo "Clase" lo determina
    // classBlocks por cancha; un evento antiguo sin cancha no configura CEC.
    const timeItem = { start: e.getStartTime().getTime(), end: e.getEndTime().getTime(), label: '' };

    if (isClass) {
      if (title.includes('cjp') || (eventCourt && eventCourt.startsWith('cjp'))) {
        busyTimesByCourt['cjp1'].push(timeItem);
        busyTimesByCourt['cjp2'].push(timeItem);
      } else if (title.includes('cec') || (eventCourt && eventCourt.startsWith('cec'))) {
        busyTimesByCourt['cec1'].push(timeItem);
        busyTimesByCourt['cec2'].push(timeItem);
      } else {
        // Los eventos antiguos de clases suelen no indicar cancha. Asociar
        // su horario a las franjas administradas antes de bloquear CEC.
        const configuredCourts = classBlocks.filter(function(block) {
          if (block.day !== dayOfWeek) return false;
          const blockStart = makeLocalDate_(dateStr, block.slot).getTime();
          return blockStart < timeItem.end && blockStart + 90 * 60000 > timeItem.start;
        }).reduce(function(courts, block) {
          block.courts.forEach(function(courtId) {
            if (courts.indexOf(courtId) < 0) courts.push(courtId);
          });
          return courts;
        }, []);
        (configuredCourts.length ? configuredCourts : ['cec1', 'cec2', 'cjp1', 'cjp2']).forEach(c => {
          if (!busyTimesByCourt[c]) busyTimesByCourt[c] = [];
          busyTimesByCourt[c].push(timeItem);
        });
      }
    } else if (!eventCourt) {
      ['cec1', 'cec2', 'cjp1', 'cjp2'].forEach(c => {
        if (!busyTimesByCourt[c]) busyTimesByCourt[c] = [];
        busyTimesByCourt[c].push(timeItem);
      });
    } else {
      if (!busyTimesByCourt[eventCourt]) busyTimesByCourt[eventCourt] = [];
      busyTimesByCourt[eventCourt].push(timeItem);
    }
  });

  const courtKeys = Object.keys(CONFIG.CALENDARS);
  for (let i = 0; i < courtKeys.length; i++) {
    const courtKey = courtKeys[i];
    if (courtIdFilter && courtKey !== courtIdFilter) continue;
    if (closedCourts[courtKey] || (adminClosedCourts[courtKey] && !specialCourts[courtKey])) {
      result.courts[courtKey] = [];
      result.playable[courtKey] = [];
      result.busyLabels[courtKey] = {};
      if (adminClosedCourts[courtKey] && !closedCourts[courtKey]) {
        result.closedReasons[courtKey] = text_(adminClosedCourts[courtKey].reason) || 'Cerrada';
      }
      continue;
    }

    if (!calendar) {
      result.courts[courtKey] = { error: "Calendario no encontrado" };
      result.playable[courtKey] = [];
      continue;
    }

    const busyTimes = busyTimesByCourt[courtKey] || [];

    let candidateSlots;
    if (specialCourts[courtKey]) {
      candidateSlots = (dynamicConfig && dynamicConfig.slots) || CONFIG.SLOTS;
    } else if (courtSlotsSource && courtSlotsSource[courtKey]) {
      const courtConfig = courtSlotsSource[courtKey];
      if (Array.isArray(courtConfig)) {
        candidateSlots = courtConfig;
      } else {
        candidateSlots = courtConfig[dayOfWeek] || courtConfig['default'] || CONFIG.SLOTS;
      }
    } else {
      candidateSlots = CONFIG.SLOTS;
    }

    result.playable[courtKey] = candidateSlots;
    result.busyLabels[courtKey] = {};

    let availableSlots = [];
    candidateSlots.forEach(slot => {
      let slotStart = makeLocalDate_(dateStr, slot);
      let slotEnd = new Date(slotStart.getTime() + 90 * 60000);
      let isClassSlot = isClassBlockSlot_(classBlocks, courtKey, dayOfWeek, slot) && !specialCourts[courtKey];
      let busyMatch = busyTimes.find(b => (slotStart.getTime() < b.end && slotEnd.getTime() > b.start));
      let isDatabaseBooking = databaseBusy[courtKey + '|' + slot] === true;

      if (!isDatabaseBooking && !busyMatch) {
        if (isClassSlot) {
          result.busyLabels[courtKey][slot] = 'Clases UCTenis';
        } else {
          availableSlots.push(slot);
        }
      } else if (busyMatch && busyMatch.label) {
        result.busyLabels[courtKey][slot] = busyMatch.label;
      }
    });

    result.courts[courtKey] = availableSlots;
  }

  return result;
}

function createBooking_(data) {
  // El candado global se toma recién para las comprobaciones que dependen de
  // otras reservas: validar la sesión, el socio y las reglas de anticipación
  // no necesita bloquear a los demás que están reservando.
  const lock = LockService.getScriptLock();
  let locked = false;

  try {
  const dateStr = text_(data.date);
  const slot = text_(data.slot);
  const courtId = text_(data.courtId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{1,2}:\d{2}$/.test(slot)) {
    return { ok: false, msg: 'Fecha u horario no válido.' };
  }
  if (!CONFIG.CALENDARS[courtId]) return { ok: false, msg: 'Cancha no válida.' };

  const requestedEmail = text_(data.email).toLowerCase();
  const verifiedBookingEmail = verifyGoogleIdToken_(data.idToken);
  if (!verifiedBookingEmail) {
    return { ok: false, msg: 'Tu sesión de Google venció. Vuelve a ingresar antes de reservar.' };
  }
  if (verifiedBookingEmail !== requestedEmail) {
    return { ok: false, msg: 'La identidad de la sesión no coincide con el correo de la reserva.' };
  }
  let memberCheck = validateMember_(data.email);
  const isVerifiedAdmin = Boolean(verifiedBookingEmail && (
    (CONFIG.ADMINS.emails || []).map(function(email) { return text_(email).toLowerCase(); }).indexOf(verifiedBookingEmail) >= 0 ||
    (memberCheck.player && memberCheck.player.isAdmin === true)
  ));

  // Aceptar también funcionarios UCT (validados por Firebase en el frontend,
  // aquí sólo verificamos que el correo esté en las hojas de cálculo o
  // es un correo @uct.cl registrado en el sistema).
  const isFuncionario = data.userType === 'funcionario' || memberCheck.source === 'staff' ||
    (memberCheck.player && memberCheck.player.userType === 'funcionario');
  // Partido del Campeonato de Liga de un jugador inscrito: puede reservarse
  // con más anticipación (ver más abajo).
  const isLeagueBooking = text_(data.motivo) === 'liga' && isLeagueEnrolledEmail_(verifiedBookingEmail);
  if (!memberCheck.ok && !isFuncionario) return memberCheck;
  // Si es funcionario sin estar en Sheets, aceptamos igual (su validación
  // primaria ya ocurrió via Firebase en el cliente).

  if (memberCheck.readOnly && !isFuncionario) {
    return { ok: false, msg: 'Tu cuenta @uct.cl tiene acceso de solo lectura. Escribe a un administrador de UCTenis para activarte como socio o funcionario y poder reservar canchas.' };
  }

  const dynamicConfig = getDynamicScheduleConfig_(data.idToken);

  // ── Regla: Anticipación máxima según tipo de usuario (configurable) ──
  var MAX_ADVANCE_MS_BACKEND = {
    admin:       7 * 24 * 60 * 60 * 1000,
    socio:       7 * 24 * 60 * 60 * 1000,
    funcionario: 48 * 60 * 60 * 1000
  };
  if (dynamicConfig && dynamicConfig.maxAdvanceDays) {
    ['admin', 'socio', 'funcionario'].forEach(function(key) {
      var dias = Number(dynamicConfig.maxAdvanceDays[key]);
      if (dias > 0) MAX_ADVANCE_MS_BACKEND[key] = dias * 24 * 60 * 60 * 1000;
    });
  }
  var userType = isVerifiedAdmin ? 'admin' : (isFuncionario ? 'funcionario' : 'socio');
  var maxAdvanceMs = MAX_ADVANCE_MS_BACKEND[userType] || MAX_ADVANCE_MS_BACKEND.socio;
  var bookingDate = makeLocalDate_(dateStr, slot);
  var msUntilBooking = bookingDate.getTime() - Date.now();
  var minLeadHours = parseMinLeadHours_(dynamicConfig && dynamicConfig.minLeadHours);
  if (msUntilBooking < minLeadHours * 60 * 60 * 1000) {
    return { ok: false, msg: minLeadHours > 0
      ? 'Las reservas deben realizarse con al menos ' + minLeadHours + ' hora' + (minLeadHours === 1 ? '' : 's') + ' de anticipación.'
      : 'Ese horario ya comenzó.' };
  }
  // Campeonato de Liga: el partido de la fecha puede reservarse con más
  // anticipación que una reserva normal (la fecha dura 10 días), pero solo
  // si quien reserva está inscrito en la liga y con un tope fijo.
  var leagueAdvanceOk = isLeagueBooking &&
    msUntilBooking <= LEAGUE_MAX_ADVANCE_DAYS * 24 * 60 * 60 * 1000;
  if (msUntilBooking > maxAdvanceMs && !leagueAdvanceOk) {
    var maxDiasLabel = Math.round(maxAdvanceMs / (24 * 60 * 60 * 1000) * 10) / 10;
    var maxDiasTexto = maxDiasLabel < 1 ? Math.round(maxAdvanceMs / (60 * 60 * 1000)) + ' horas' : maxDiasLabel + ' días';
    return { ok: false, msg: 'No puedes reservar con más de ' + maxDiasTexto + ' de anticipación.' };
  }

  var noonUTC = new Date(data.date + 'T12:00:00Z');
  var dayOfWeek = parseInt(Utilities.formatDate(noonUTC, 'America/Santiago', 'u'), 10) % 7;
  if (!isVerifiedAdmin && isClassBlockSlot_(getClassBlocks_(dynamicConfig), courtId, dayOfWeek, slot)) {
    return { ok: false, msg: "Este horario está reservado para Clases UCTenis." };
  }

  lock.waitLock(15000);
  locked = true;

  // ── Regla: Máximo de reservas por día (configurable, por defecto 1) ──
  var maxPerDay = (dynamicConfig && Number(dynamicConfig.maxBookingsPerDay) > 0)
    ? Number(dynamicConfig.maxBookingsPerDay) : 1;
  if (!isVerifiedAdmin && data.email && data.date) {
    const existingToday = getUserBookingsForDate_(data.email, data.date, data.idToken);
    // Falla cerrado: si no se pudo comprobar el límite diario, no se debe
    // asumir que el usuario no tiene reservas — eso saltaría la regla de
    // negocio justo cuando Firestore está inestable.
    if (!existingToday.ok) {
      return { ok: false, msg: 'No se pudo comprobar tu límite de reservas diarias. Intenta nuevamente en unos segundos.' };
    }
    if (existingToday.bookings.length >= maxPerDay) {
      return { ok: false, msg: maxPerDay === 1
        ? 'Ya tienes una reserva para este día. Solo se permite 1 reserva diaria por jugador.'
        : 'Ya alcanzaste el máximo de ' + maxPerDay + ' reservas para este día.' };
    }
  }

  // Fuente única de verdad: vuelve a comprobar horario regular, fechas
  // especiales y ocupación real dentro del lock, justo antes de crear.
  // A criterio del admin, los bloques de Clases UCTenis también se pueden ocupar si siguen libres.
  const liveAvailability = getAvailableSlots_(dateStr, data.idToken, courtId);
  const liveCourtSlots = liveAvailability && liveAvailability.courts && liveAvailability.courts[courtId];
  const liveBusyLabels = (liveAvailability && liveAvailability.busyLabels && liveAvailability.busyLabels[courtId]) || {};
  const adminClassOverride = isVerifiedAdmin && liveBusyLabels[slot] === 'Clases UCTenis';
  if (!liveAvailability.ok || (!adminClassOverride && (!Array.isArray(liveCourtSlots) || liveCourtSlots.indexOf(slot) < 0))) {
    return { ok: false, msg: 'Este horario ya no está disponible. Actualiza la agenda y elige otro.' };
  }

  let calId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS[courtId] || CONFIG.CALENDARS['cec1'];
  let calendar = CalendarApp.getCalendarById(calId);
  if (!calendar) return { ok: false, msg: 'Calendario de la cancha no encontrado.' };

  let startTime = makeLocalDate_(data.date, data.slot);
  let endTime = new Date(startTime.getTime() + 90 * 60000);
  // (El chequeo de conflicto en Calendar ya lo hizo getAvailableSlots arriba
  // para esta misma cancha/horario; repetirlo aquí era una segunda llamada
  // a Calendar redundante.)

  const bookingId = bookingDocumentId_(courtId, dateStr, slot);
  const currentBooking = getBookingDocument_(bookingId, data.idToken);
  if (!currentBooking.ok) return { ok: false, msg: currentBooking.msg || 'No se pudo comprobar la reserva en la base de datos.' };
  if (currentBooking.booking && isActiveBookingStatus_(currentBooking.booking.status)) {
    return { ok: false, msg: 'Este horario acaba de ser reservado. Actualiza la agenda y elige otro.' };
  }

  const now = new Date().toISOString();
  var tipoLabel = isFuncionario ? 'Funcionario UCT' : 'Socio UCTenis';
  let booking = {
    id: bookingId,
    courtId: courtId,
    date: dateStr,
    slot: slot,
    userId: text_(data.userId),
    email: requestedEmail,
    emailLower: requestedEmail,
    name: text_(data.name) || (memberCheck.player && text_(memberCheck.player.nombre)) || requestedEmail,
    rut: text_(data.rut),
    userType: userType,
    userTypeLabel: tipoLabel,
    status: 'pending_calendar',
    calendarEventId: '',
    syncAttempts: 0,
    lastSyncAttemptAt: '',
    lastSuccessfulSyncAt: '',
    syncAlertedAt: '',
    createdAt: now,
    updatedAt: now,
    createdBy: verifiedBookingEmail
  };

  const reserved = saveBookingDocument_(booking, data.idToken);
  if (!reserved.ok) {
    return { ok: false, msg: 'No se pudo asegurar el horario en la base de datos. ' + reserved.msg };
  }

  try {
    let event = createBookingCalendarEvent_(booking);
    booking.calendarEventId = event.getId();
    booking.status = 'confirmed';
    booking.updatedAt = new Date().toISOString();
    booking.calendarSyncedAt = booking.updatedAt;
    booking.lastSuccessfulSyncAt = booking.updatedAt;
    booking.syncError = '';
    const confirmed = saveBookingDocument_(booking, data.idToken);
    if (!confirmed.ok) {
      try { event.deleteEvent(); } catch (rollbackError) { console.warn('No se pudo revertir Calendar:', rollbackError.message); }
      booking.status = 'calendar_retry';
      booking.calendarEventId = '';
      booking.syncError = confirmed.msg;
      booking.updatedAt = new Date().toISOString();
      saveBookingDocument_(booking, data.idToken);
      return {
        ok: true,
        pending: true,
        msg: 'La reserva quedó asegurada, pero su confirmación en Google Calendar está pendiente.',
        booking: publicBooking_(booking),
        eventId: ''
      };
    }
    return {
      ok: true,
      msg: '¡Reserva confirmada y agendada en Google Calendar!',
      booking: publicBooking_(booking),
      eventId: booking.calendarEventId
    };
  } catch (e) {
    booking.status = 'calendar_retry';
    booking.syncError = e.message;
    booking.updatedAt = new Date().toISOString();
    saveBookingDocument_(booking, data.idToken);
    return {
      ok: true,
      pending: true,
      msg: 'La reserva quedó asegurada. Google Calendar se sincronizará automáticamente.',
      booking: publicBooking_(booking),
      eventId: ''
    };
  }
  } finally {
    if (locked) lock.releaseLock();
  }
}

function cancelBooking_(data) {
  const verifiedEmail = verifyGoogleIdToken_(data.idToken);
  if (!verifiedEmail) return { ok: false, msg: 'Tu sesión de Google venció. Vuelve a ingresar antes de cancelar.' };

  const bookingId = text_(data.bookingId || data.eventId);

  // saveBookingDocument hace un PATCH ciego del documento completo (sin
  // updateMask), así que leer-modificar-escribir sin lock puede perder una
  // escritura concurrente (p.ej. el cron de sincronización terminando de
  // confirmar el mismo booking justo cuando el usuario lo cancela). Se
  // serializa con el mismo LockService global que usan createBooking y
  // retryPendingBookingSync.
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const stored = getBookingDocument_(bookingId, data.idToken);
    if (!stored.ok) return { ok: false, msg: stored.msg || 'No se pudo leer la reserva.' };

    if (stored.booking) {
      const booking = stored.booking;
      const ownerEmail = text_(booking.email).toLowerCase();
      if (verifiedEmail !== ownerEmail && !isAdminRequest_(data)) {
        return { ok: false, msg: 'No tienes permiso para cancelar esta reserva.' };
      }

      const now = new Date().toISOString();
      booking.status = 'cancelled';
      booking.cancelledAt = now;
      booking.cancelledBy = verifiedEmail;
      booking.updatedAt = now;
      booking.calendarCleanupPending = Boolean(booking.calendarEventId);
      const cancelled = saveBookingDocument_(booking, data.idToken);
      if (!cancelled.ok) return { ok: false, msg: 'No se pudo liberar la reserva en la base de datos. ' + cancelled.msg };

      // El horario ya quedó libre: 'cancelled' en Firestore es la fuente de
      // verdad que usa getAvailableSlots, así que el usuario no necesita
      // esperar a Calendar para eso. Borrar el evento es solo limpieza — se
      // deja pendiente (calendarCleanupPending) y lo resuelve el trigger
      // periódico retryPendingBookingSync, igual que ya hace con la creación
      // cuando Calendar queda pendiente de sincronizar.
      return {
        ok: true,
        msg: 'Reserva cancelada y horario liberado.',
        booking: publicBooking_(booking)
      };
    }
    return cancelLegacyCalendarBooking_(data, bookingId, verifiedEmail);
  } finally {
    lock.releaseLock();
  }
}

function cancelLegacyCalendarBooking_(data, bookingId, verifiedEmail) {

  // Compatibilidad temporal con reservas antiguas cuyo ID era el de Calendar.
  const calId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS[text_(data.courtId)] || CONFIG.CALENDARS['cec1'];
  if (!calId) return { ok: false, msg: 'Reserva no encontrada.' };
  try {
    const calendar = CalendarApp.getCalendarById(calId);
    const event = calendar && calendar.getEventById(bookingId);
    if (event) {
      const description = (event.getDescription() || '').toLowerCase();
      if (description.indexOf(verifiedEmail) < 0 && !isAdminRequest_(data)) {
        return { ok: false, msg: 'No tienes permiso para cancelar esta reserva.' };
      }
      try {
        event.deleteEvent();
      } catch (deleteError) {
        console.warn('cancelBooking (legacy): el evento ya no existía al borrarlo:', deleteError.message);
      }
    }
    return { ok: true, msg: 'Reserva antigua cancelada y horario liberado.' };
  } catch (error) {
    return { ok: false, msg: 'Error al cancelar la reserva antigua: ' + error.message };
  }
}

function getUserBookings_(data) {
  const email = text_(data && data.email).toLowerCase();
  const verifiedEmail = verifyGoogleIdToken_(data && data.idToken);
  if (!email) return { ok: false, msg: 'Correo no proporcionado.' };
  if (!verifiedEmail || (verifiedEmail !== email && !isAdminRequest_(data))) {
    return { ok: false, msg: 'No tienes permiso para consultar estas reservas.' };
  }

  const bookings = [];
  const now = new Date();
  const endRange = new Date();
  endRange.setDate(now.getDate() + 15);
  const startRange = new Date();
  startRange.setHours(0, 0, 0, 0);

  try {
    const databaseResult = queryBookingDocuments_('emailLower', email, data.idToken);
    if (!databaseResult.ok) return { ok: false, msg: databaseResult.msg };
    databaseResult.bookings.forEach(function(booking) {
      if (!isActiveBookingStatus_(booking.status)) return;
      const bookingStart = makeLocalDate_(booking.date, booking.slot);
      if (bookingStart >= startRange && bookingStart <= endRange) bookings.push(publicBooking_(booking));
    });

    const occupiedKeys = {};
    bookings.forEach(function(booking) {
      occupiedKeys[booking.courtId + '|' + booking.fecha + '|' + booking.slot] = true;
    });

    // Durante la transición también se muestran reservas antiguas existentes
    // únicamente en Calendar. Las nuevas siempre salen de Firestore.
    const mainCalId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS['cec1'];
    let calendar = CalendarApp.getCalendarById(mainCalId);
    if (calendar) {
      let events = calendar.getEvents(startRange, endRange);
      events.forEach(e => {
        const desc = e.getDescription() || "";
        const title = e.getTitle() || "";
        const matchesEmail = desc.toLowerCase().includes(email.toLowerCase()) ||
                             title.toLowerCase().includes(email.toLowerCase());
        if (matchesEmail) {
          const courtKey = detectCourtFromEvent_(e);
          const start = e.getStartTime();
          const date = Utilities.formatDate(start, 'America/Santiago', 'yyyy-MM-dd');
          const slot = Utilities.formatDate(start, 'America/Santiago', 'HH:mm');
          const key = courtKey + '|' + date + '|' + slot;
          if (!occupiedKeys[key]) {
            bookings.push({ id: e.getId(), courtId: courtKey, fecha: date, date: date, slot: slot, status: 'legacy_confirmed', calendarEventId: e.getId() });
            occupiedKeys[key] = true;
          }
        }
      });
    }
    bookings.sort(function(a, b) { return a.fecha.localeCompare(b.fecha) || a.slot.localeCompare(b.slot); });
    return { ok: true, bookings: bookings };
  } catch (e) {
    return { ok: false, msg: "Error al leer reservas de Google Calendar: " + e.message };
  }
}

// =======================================================
// 👤 JUGADORES, ADMINISTRACIÓN Y RANKING
// =======================================================

const PLAYER_HEADERS = ['ID','Nombre','Genero','Fecha nac','Categoria','Mano Habil','Reves','Foto','Ranking','Pos. Anterior','Correo','Rut'];
const RANKING_HEADERS = ['Posicion','Nombre','Pos. Anterior','','','ID'];

function applyChallengeResultToRanking_(challenge) {
  if (text_(challenge.tipo) === 'amistoso') return { ok: true, moved: false, msg: 'Partido amistoso: no se altera el ranking.' };
  if (text_(challenge.tipo) === 'campeonato') return { ok: true, moved: false, msg: 'Partido de campeonato: no se altera el ranking.' };
  if (text_(challenge.tipo) === 'liga') return { ok: true, moved: false, msg: 'Partido de liga registrado: suma en la tabla del Campeonato de Liga y no altera la escalerilla.' };
  if (challenge.status === 'resultado_pendiente') return { ok: true, moved: false, msg: 'Resultado pendiente de confirmación: no se altera el ranking.' };
  if (challenge.status === 'wo_retador') return { ok: true, moved: false, msg: 'W.O. del retador: gana el retado y no cambia la escalerilla.' };
  if (['completado','wo_retado'].indexOf(challenge.status) < 0) return { ok: true, moved: false, msg: 'Estado sin movimiento de ranking.' };

  const genero = normalizeGender_(challenge.genero);
  const ganadorId = text_(challenge.ganadorId);
  if (!genero) return { ok: false, msg: 'Genero de desafio no valido.' };
  if (!ganadorId) return { ok: false, msg: 'Ganador no informado.' };

  const winner = ganadorId === challenge.retadorId
    ? { id: challenge.retadorId, nombre: challenge.retadorNombre }
    : { id: challenge.retadoId, nombre: challenge.retadoNombre };
  const loser = ganadorId === challenge.retadorId
    ? { id: challenge.retadoId, nombre: challenge.retadoNombre }
    : { id: challenge.retadorId, nombre: challenge.retadorNombre };

  const ss = getSpreadsheet_();
  const entries = readRankingEntries_(ss, genero);
  const winnerIndex = findRankingEntryIndex_(entries, winner);
  const loserIndex = findRankingEntryIndex_(entries, loser);

  if (winnerIndex < 0 || loserIndex < 0) return { ok: false, msg: 'No se pudo ubicar a ambos jugadores en el ranking.' };
  if (winnerIndex < loserIndex) return { ok: true, moved: false, msg: 'El ganador ya estaba por encima; el ranking mantiene sus posiciones.' };

  const previousMap = buildPreviousPositionMap_(entries);
  const oldWinnerPos = entries[winnerIndex].posicion;
  const oldLoserPos = entries[loserIndex].posicion;
  const moved = entries.splice(winnerIndex, 1)[0];
  entries.splice(loserIndex, 0, moved);

  writeRankingEntries_(ss, genero, entries, previousMap);
  syncPlayerRankingColumns_(ss, genero, entries, previousMap);

  return { ok: true, moved: true, ganadorId: winner.id, perdedorId: loser.id, from: oldWinnerPos, to: oldLoserPos };
}

function getSpreadsheet_() { return SpreadsheetApp.openById(CONFIG.SHEET_MIEMBROS_ID); }

function getPlayersSheet_(ss) {
  const spreadsheet = ss || getSpreadsheet_();
  let sheet = spreadsheet.getSheetByName('jugadores');
  if (!sheet) sheet = spreadsheet.insertSheet('jugadores');
  ensureSheetHeaders_(sheet, PLAYER_HEADERS);
  return sheet;
}

function getRankingSheet_(ss, genero) {
  const spreadsheet = ss || getSpreadsheet_();
  const name = normalizeGender_(genero) === 'F' ? 'rankingfem' : 'rankingmas';
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet && name === 'rankingfem') sheet = spreadsheet.getSheetByName('rankinfem');
  if (!sheet) sheet = spreadsheet.insertSheet(name);
  ensureSheetHeaders_(sheet, RANKING_HEADERS);
  return sheet;
}

function ensureSheetHeaders_(sheet, headers) {
  const width = headers.length;
  const first = sheet.getRange(1, 1, 1, width).getValues()[0];
  if (!text_(first[0])) sheet.getRange(1, 1, 1, width).setValues([headers]);
}

// Nada en este archivo escribe en la hoja 'jugadores' dentro de una misma
// ejecución, así que memorizar el índice por objeto de spreadsheet evita
// releer toda la hoja varias veces en una sola solicitud (ej: al confirmar
// un resultado de desafío, que hoy pide el índice dos veces).
let _playersIndexCache = null;
let _playersIndexCacheSS = null;
function getPlayersIndex_(ss) {
  const spreadsheet = ss || getSpreadsheet_();
  if (_playersIndexCache && _playersIndexCacheSS === spreadsheet) return _playersIndexCache;
  const sheet = getPlayersSheet_(spreadsheet);
  const values = sheet.getDataRange().getValues();
  const players = [], byId = {}, byName = {}, byEmail = {};
  for (let i = 1; i < values.length; i++) {
    const player = playerFromRow_(values[i], i + 1);
    if (!player.id && !player.nombre) continue;
    players.push(player);
    if (player.id) byId[player.id] = player;
    if (player.nombre) byName[norm_(player.nombre)] = player;
    if (player.email) byEmail[player.email.toLowerCase()] = player;
  }
  _playersIndexCache = { sheet: sheet, players: players, byId: byId, byName: byName, byEmail: byEmail };
  _playersIndexCacheSS = spreadsheet;
  return _playersIndexCache;
}

function playerFromRow_(row, rowNumber) {
  return {
    rowNumber: rowNumber,
    id: text_(row[0]), nombre: text_(row[1]),
    genero: normalizeGender_(row[2]),
    fechaNacimiento: formatSheetDate_(row[3]),
    edad: calculateAge_(row[3]),
    categoria: normalizeCategory_(row[4]),
    manoHabil: text_(row[5]), mano: text_(row[5]),
    reves: text_(row[6]), foto: text_(row[7]),
    ranking: numberOrBlank_(row[8]),
    posicionAnterior: numberOrBlank_(row[9]),
    email: text_(row[10]), rut: text_(row[11])
  };
}

function readRankingEntries_(ss, genero) {
  const sheet = getRankingSheet_(ss, genero);
  const playerIndex = getPlayersIndex_(ss);
  const values = sheet.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const id = text_(row[5]);
    const name = text_(row[1]);
    const meta = findPlayerReference_(playerIndex, { id: id, nombre: name });
    const resolvedId = id || (meta ? meta.id : '');
    const resolvedName = name || (meta ? meta.nombre : '');
    if (!resolvedName) continue;
    out.push({
      id: resolvedId, nombre: resolvedName, genero: normalizeGender_(genero),
      posicion: numberOrBlank_(row[0]) || out.length + 1,
      posicionAnterior: numberOrBlank_(row[2]) || (meta ? meta.posicionAnterior : '')
    });
  }
  if (!out.length) {
    playerIndex.players
      .filter(player => player.genero === normalizeGender_(genero))
      .sort((a, b) => (numberOrBlank_(a.ranking) || 9999) - (numberOrBlank_(b.ranking) || 9999) || a.nombre.localeCompare(b.nombre, 'es'))
      .forEach((player, index) => {
        out.push({ id: player.id, nombre: player.nombre, genero: player.genero,
          posicion: numberOrBlank_(player.ranking) || index + 1, posicionAnterior: player.posicionAnterior || '' });
      });
  }
  out.sort((a, b) => Number(a.posicion) - Number(b.posicion) || a.nombre.localeCompare(b.nombre, 'es'));
  return out.map((entry, index) => ({ ...entry, posicion: index + 1 }));
}

function writeRankingEntries_(ss, genero, entries, previousMap) {
  const sheet = getRankingSheet_(ss, genero);
  const rows = entries.map((entry, index) => {
    const key = rankingEntryKey_(entry);
    const hasPrevious = previousMap && Object.prototype.hasOwnProperty.call(previousMap, key);
    const previous = hasPrevious ? previousMap[key] : (entry.posicionAnterior || entry.posicion || index + 1);
    return [index + 1, entry.nombre, previous, '', '', entry.id || ''];
  });
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, RANKING_HEADERS.length).clearContent();
  if (rows.length) sheet.getRange(2, 1, rows.length, RANKING_HEADERS.length).setValues(rows);
}

function syncPlayerRankingColumns_(ss, genero, entries, previousMap) {
  const index = getPlayersIndex_(ss);
  const sheet = index.sheet;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  // Un solo read + un solo write de todo el bloque de columnas (Ranking,
  // Pos. Anterior) en vez de una llamada a la API de Sheets por jugador.
  const range = sheet.getRange(2, 9, lastRow - 1, 2);
  const values = range.getValues();
  let changed = false;
  entries.forEach((entry, indexNumber) => {
    const player = findPlayerReference_(index, entry);
    if (!player) return;
    const rowIdx = player.rowNumber - 2;
    if (rowIdx < 0 || rowIdx >= values.length) return;
    const key = rankingEntryKey_(entry);
    const hasPrevious = previousMap && Object.prototype.hasOwnProperty.call(previousMap, key);
    const previous = hasPrevious ? previousMap[key] : (entry.posicionAnterior || '');
    values[rowIdx][0] = indexNumber + 1;
    values[rowIdx][1] = previous;
    changed = true;
  });
  if (changed) range.setValues(values);
}

function buildPreviousPositionMap_(entries) {
  const map = {};
  entries.forEach(entry => { map[rankingEntryKey_(entry)] = entry.posicion; });
  return map;
}

function findRankingEntryIndex_(entries, ref) {
  return entries.findIndex(entry => matchesPlayerReference_(entry, ref));
}

function findPlayerReference_(index, ref) {
  const id = text_(ref && ref.id);
  const email = text_(ref && ref.email).toLowerCase();
  const nombre = norm_(ref && ref.nombre);
  if (id && index.byId[id]) return index.byId[id];
  if (email && index.byEmail[email]) return index.byEmail[email];
  if (nombre && index.byName[nombre]) return index.byName[nombre];
  return null;
}

function matchesPlayerReference_(player, ref) {
  if (!player || !ref) return false;
  const playerId = text_(player.id), refId = text_(ref.id);
  if (playerId && refId && playerId === refId) return true;
  const playerEmail = text_(player.email).toLowerCase(), refEmail = text_(ref.email).toLowerCase();
  if (playerEmail && refEmail && playerEmail === refEmail) return true;
  const playerName = norm_(player.nombre), refName = norm_(ref.nombre);
  return Boolean(playerName && refName && playerName === refName);
}

function rankingEntryKey_(entry) { return text_(entry.id) || norm_(entry.nombre); }

function normalizeGender_(value) {
  const raw = text_(value).toUpperCase();
  if (raw === 'M' || raw.indexOf('MASC') === 0 || raw === 'HOMBRE' || raw === 'HOMBRES') return 'M';
  if (raw === 'F' || raw.indexOf('FEM') === 0 || raw === 'MUJER' || raw === 'MUJERES') return 'F';
  return '';
}

// Todas las categorias se escriben en palabras (Primera...Quinta), nunca
// como numero/abreviatura. Normaliza en caliente cualquier ficha vieja que
// aun tenga "3ra"/"4ta"/"5ta" o el retirado "Principiante"/"abierta".
var CATEGORY_LABELS_GAS = {
  primera: 'Primera', '1ra': 'Primera', '1': 'Primera',
  segunda: 'Segunda', '2da': 'Segunda', '2': 'Segunda',
  tercera: 'Tercera', '3ra': 'Tercera', '3': 'Tercera',
  cuarta: 'Cuarta', '4ta': 'Cuarta', '4': 'Cuarta',
  quinta: 'Quinta', '5ta': 'Quinta', '5': 'Quinta',
  abierta: 'Quinta', principiante: 'Quinta'
};

function normalizeCategory_(value) {
  const raw = text_(value);
  const key = norm_(raw);
  return CATEGORY_LABELS_GAS[key] || raw;
}

/**
 * Verifica un ID token de Firebase Auth (Google Sign-In) contra el endpoint
 * público de Identity Toolkit y devuelve el correo verificado por Google,
 * o null si el token es inválido, expiró o no corresponde a este proyecto.
 *
 * Esto es necesario porque un `adminEmail`/`adminName` enviado directamente
 * en el POST no prueba nada por sí solo: cualquiera que conozca la URL del
 * Apps Script (visible en db.js) y un correo de administrador podría
 * falsificarlo. El idToken sólo lo puede generar Firebase tras un login
 * real de Google, y Google lo firma — por eso se verifica aquí en el server.
 */
function verifyGoogleIdToken_(idToken) {
  const token = text_(idToken);
  if (!token || !CONFIG.FIREBASE_API_KEY) return null;
  // Una misma petición verificaba el token hasta 4 veces (permiso de
  // jugador, de admin, de comisión…). Se verifica una vez y se recuerda por
  // unos minutos, nunca más allá de su vencimiento.
  const memoKey = 'tok|' + token;
  if (hasExecMemo_(memoKey)) return EXEC_MEMO[memoKey];
  const hash = cacheHash_(token);
  const cacheKey = hash ? 'tok_' + hash : '';
  const cached = cacheGetJson_(cacheKey);
  if (cached && cached.email && (!cached.exp || cached.exp * 1000 > Date.now())) {
    EXEC_MEMO[memoKey] = cached.email;
    return cached.email;
  }
  try {
    const url = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    const response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ idToken: token }),
      muteHttpExceptions: true
    });
    if (response.getResponseCode() !== 200) return null;
    const body = JSON.parse(response.getContentText());
    const account = body.users && body.users[0];
    if (!account || !account.email) return null;
    const email = text_(account.email).toLowerCase();
    EXEC_MEMO[memoKey] = email;
    const exp = idTokenExpiry_(token);
    const ttl = exp ? Math.min(600, exp - Date.now() / 1000 - 30) : 300;
    if (ttl > 5) cachePutJson_(cacheKey, { email: email, exp: exp }, ttl);
    return email;
  } catch (error) {
    console.warn('Error verificando idToken de Google:', error.message);
    return null;
  }
}

function isAdminRequest_(data) {
  const verifiedEmail = verifyGoogleIdToken_(data && data.idToken);
  if (!verifiedEmail) return false;
  if (CONFIG.ADMIN_PIN && text_(data.adminPin || data.pin) !== text_(CONFIG.ADMIN_PIN)) return false;
  const emails = (CONFIG.ADMINS.emails || []).map(email => text_(email).toLowerCase()).filter(Boolean);
  if (emails.indexOf(verifiedEmail) >= 0) return true;

  // Administradores delegados: el propietario asigna isAdmin=true desde la
  // ficha del usuario. El token garantiza que se consulta el correo real.
  const playerResult = findFirebasePlayerByEmail_(verifiedEmail);
  if (playerResult && playerResult.player && playerResult.player.isAdmin === true) return true;
  const staffResult = findFirebaseStaffByEmail_(verifiedEmail);
  return Boolean(staffResult && staffResult.staff && staffResult.staff.isAdmin === true);
}

// =======================================================
// 🏆 RANKING — LECTURA PÚBLICA
// =======================================================

function getRanking_() {
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SHEET_MIEMBROS_ID);
    const maleSheet = ss.getSheetByName('rankingmas');
    const femaleSheet = ss.getSheetByName('rankingfem') || ss.getSheetByName('rankinfem');
    const playersSheet = ss.getSheetByName('jugadores');
    const statsById = getChallengeStatsByPlayer_();

    const playersMap = {}, playersByName = {};
    if (playersSheet) {
      const pdata = playersSheet.getDataRange().getValues();
      for (let i = 1; i < pdata.length; i++) {
        const row = pdata[i];
        const id = text_(row[0]);
        if (!id) continue;
        const player = {
          id: id, nombre: text_(row[1]), genero: text_(row[2]),
          fechaNacimiento: formatSheetDate_(row[3]), edad: calculateAge_(row[3]),
          categoria: normalizeCategory_(row[4]), manoHabil: text_(row[5]), mano: text_(row[5]),
          reves: text_(row[6]), foto: photoFor_(id, row[7]),
          ranking: numberOrBlank_(row[8]), posicionAnterior: numberOrBlank_(row[9]),
          email: text_(row[10])
        };
        playersMap[id] = player;
        if (player.nombre) playersByName[norm_(player.nombre)] = player;
      }
    }

    function parseRankingSheet(sheet, genero) {
      const out = [];
      if (!sheet) return out;
      const data = sheet.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        const r = data[i];
        const posicion = numberOrBlank_(r[0]);
        const nombreRanking = text_(r[1]);
        const posicionAnterior = numberOrBlank_(r[2]);
        const id = r[5] ? r[5].toString().trim() : '';
        const meta = playersMap[id] || playersByName[norm_(nombreRanking)] || {};
        const resolvedId = id || meta.id || '';
        const nombre = nombreRanking || meta.nombre || '';
        const stats = statsById[resolvedId] || { pts: 0, pj: 0, pg: 0, pp: 0 };
        if (!nombre || !posicion) continue;
        out.push({
          id: resolvedId, nombre: nombre, posicion: posicion,
          posicionAnterior: posicionAnterior || meta.posicionAnterior || '',
          genero: genero, fechaNacimiento: meta.fechaNacimiento || '',
          edad: meta.edad || '', categoria: normalizeCategory_(meta.categoria || ''),
          manoHabil: meta.manoHabil || '', mano: meta.mano || meta.manoHabil || '',
          reves: meta.reves || '', foto: resolvedId ? photoFor_(resolvedId, meta.foto) : '',
          email: meta.email || '', pts: stats.pts, pj: stats.pj, pg: stats.pg, pp: stats.pp
        });
      }
      out.sort((a, b) => Number(a.posicion) - Number(b.posicion));
      return out;
    }

    const male = parseRankingSheet(maleSheet, 'M');
    const female = parseRankingSheet(femaleSheet, 'F');
    return { ok: true, male: male, female: female, hombres: male, mujeres: female, updatedAt: new Date().toISOString() };
  } catch (e) {
    return { ok: false, msg: 'No se pudo leer el ranking: ' + e.message };
  }
}

function getChallengeStatsByPlayer_() {
  const stats = {};
  const challenges = loadAllChallengesMerged_();
  function ensure(id) {
    if (!id) return null;
    if (!stats[id]) stats[id] = { pts: 0, pj: 0, pg: 0, pp: 0 };
    return stats[id];
  }
  for (let i = 0; i < challenges.length; i++) {
    const challenge = challenges[i];
    if (['completado','wo_retador','wo_retado'].indexOf(challenge.status) < 0) continue;
    const retador = ensure(challenge.retadorId);
    const retado = ensure(challenge.retadoId);
    if (!retador || !retado) continue;
    retador.pj += 1; retado.pj += 1;
    // Un amistoso puede terminar en empate (sin ganadorId): cuenta como
    // partido jugado para ambos, pero no suma victoria ni derrota a nadie.
    const ganador = ensure(challenge.ganadorId);
    if (!ganador) continue;
    if (challenge.tipo !== 'amistoso' && challenge.tipo !== 'liga') ganador.pts += 3;
    ganador.pg += 1;
    if (challenge.ganadorId === challenge.retadorId) retado.pp += 1;
    if (challenge.ganadorId === challenge.retadoId) retador.pp += 1;
  }
  return stats;
}

// =======================================================
// ⚡ CACHÉ — VELOCIDAD
// =======================================================
// Cada consulta a Google o a Firestore tarda entre 0,3 y 1 segundo. Dos
// niveles evitan repetirlas:
//  · EXEC_MEMO dura solo la ejecución en curso (cada petición web o
//    activador parte con uno vacío): una misma petición ya no verifica la
//    sesión ni busca al socio varias veces.
//  · CacheService comparte resultados entre peticiones durante unos
//    minutos (sesión verificada, ficha del socio, horarios, fechas
//    especiales y disponibilidad de un día).
// Solo se guardan respuestas correctas, nunca errores de conexión, y lo que
// cambia desde el backend borra su entrada al guardarse.
const EXEC_MEMO = {};
const SCHEDULE_CONFIG_CACHE_KEY = 'cfg_schedule';
const SPECIAL_DATES_CACHE_KEY = 'special_dates';
const SLOTS_CACHE_SECONDS = 45;

function scriptCache_() {
  try {
    return typeof CacheService !== 'undefined' ? CacheService.getScriptCache() : null;
  } catch (e) {
    return null;
  }
}

function cacheGetJson_(key) {
  const cache = key ? scriptCache_() : null;
  if (!cache) return null;
  try {
    const raw = cache.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function cachePutJson_(key, value, seconds) {
  const cache = key ? scriptCache_() : null;
  if (!cache) return;
  try {
    const raw = JSON.stringify(value);
    // CacheService no acepta valores de más de 100 KB.
    if (raw.length < 95000) cache.put(key, raw, Math.max(1, Math.min(21600, Math.floor(seconds))));
  } catch (e) {}
}

function cacheRemove_(key) {
  const cache = key ? scriptCache_() : null;
  if (!cache) return;
  try { cache.remove(key); } catch (e) {}
}

/** Clave corta y segura para CacheService (máx. 250 caracteres). */
function cacheHash_(value) {
  try {
    return Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value), Utilities.Charset.UTF_8)
    );
  } catch (e) {
    return '';
  }
}

function hasExecMemo_(key) {
  return Object.prototype.hasOwnProperty.call(EXEC_MEMO, key);
}

/** Segundos epoch en que vence un ID token (campo exp del JWT), o 0. */
function idTokenExpiry_(token) {
  try {
    let part = String(token).split('.')[1] || '';
    while (part.length % 4) part += '=';
    const payload = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(part)).getDataAsString());
    return Number(payload.exp) || 0;
  } catch (e) {
    return 0;
  }
}

// La disponibilidad de un día se guarda bajo una clave que incluye una
// versión general (cambia al tocar horarios o fechas especiales) y otra del
// día (cambia con cada reserva o cancelación de ese día). Así, una respuesta
// que se estaba calculando justo cuando alguien reservó queda guardada bajo
// una clave vieja que nadie vuelve a leer.
function slotsCacheKey_(dateStr) {
  const cache = scriptCache_();
  if (!cache || !/^\d{4}-\d{2}-\d{2}$/.test(text_(dateStr))) return '';
  try {
    const versions = cache.getAll(['slots_gen', 'slots_ver_' + dateStr]);
    return 'slots_' + (versions['slots_gen'] || '0') + '_' + (versions['slots_ver_' + dateStr] || '0') + '_' + dateStr;
  } catch (e) {
    return '';
  }
}

/** Invalida la disponibilidad guardada de un día, o de todos si no se indica. */
function invalidateSlotsCache_(dateStr) {
  const cache = scriptCache_();
  if (!cache) return;
  try {
    cache.put(dateStr ? 'slots_ver_' + dateStr : 'slots_gen', String(Date.now()), 21600);
  } catch (e) {}
}

/** get_available_slots de la web: igual que getAvailableSlots_, pero repite
 * la respuesta de un mismo día durante SLOTS_CACHE_SECONDS. Reservar sigue
 * comprobando la disponibilidad en vivo (createBooking_). */
function getAvailableSlotsCached_(dateStr, idToken) {
  const key = slotsCacheKey_(dateStr);
  const cached = cacheGetJson_(key);
  if (cached) return cached;
  const result = getAvailableSlots_(dateStr, idToken);
  const complete = result && result.ok && result.bookingSource === 'database' &&
    Object.keys(result.courts || {}).every(function(courtId) { return Array.isArray(result.courts[courtId]); });
  if (complete) cachePutJson_(key, result, SLOTS_CACHE_SECONDS);
  return result;
}

// =======================================================
// 🛠️ UTILIDADES GENERALES
// =======================================================

function text_(value) {
  if (value === null || value === undefined) return '';
  return value.toString().replace(/\s+/g, ' ').trim();
}

/** Lee una celda de fecha como 'yyyy-MM-dd', tolerando que Sheets la haya
 * auto-convertido a un objeto Date (ocurre al escribir texto ISO en una
 * celda sin formato de texto forzado). */
function dateCellToStr_(value, ss) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  return text_(value);
}

function norm_(value) {
  return text_(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function numberOrBlank_(value) {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  return Number.isFinite(n) ? n : '';
}

/** Hora del partido como 'HH:mm'. Sheets convierte '19:30' en una hora
 * (Date del 30-12-1899) y con text() quedaba "Sat Dec 30 1899 19:47:15 GMT-0442":
 * la web y challengeMatchTimeHasPassed() no podían leer la hora. */
function formatSheetSlot_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value)) {
    if (!formatSheetSlot_._tz) {
      try { formatSheetSlot_._tz = SpreadsheetApp.openById(CONFIG.SHEET_MIEMBROS_ID).getSpreadsheetTimeZone(); }
      catch (e) { formatSheetSlot_._tz = Session.getScriptTimeZone(); }
    }
    return Utilities.formatDate(value, formatSheetSlot_._tz, 'HH:mm');
  }
  return text_(value);
}

function formatSheetDate_(value) {
  if (!value) return '';
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value)) {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return text_(value);
}

function calculateAge_(value) {
  if (!value) return '';
  let birth = null;
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value)) {
    birth = value;
  } else {
    const raw = text_(value).replace(/-/g, '/');
    const parts = raw.split('/');
    if (parts.length === 3) {
      const day = Number(parts[0]), month = Number(parts[1]) - 1, year = Number(parts[2]);
      if (day && month >= 0 && year) birth = new Date(year, month, day);
    }
  }
  if (!birth || isNaN(birth)) return '';
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const monthDelta = today.getMonth() - birth.getMonth();
  if (monthDelta < 0 || (monthDelta === 0 && today.getDate() < birth.getDate())) age--;
  return age > 0 ? age : '';
}

function photoFor_(id, value) {
  const raw = text_(value);
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw && raw.indexOf('fotos/') === 0) return raw;
  return id ? 'fotos/' + id + '.png' : '';
}

// =======================================================
// 🔔 TRIGGERS AUTOMÁTICOS DE NOTIFICACIONES
// =======================================================

/**
 * Recordatorio 24h antes del partido para ambos jugadores.
 * Instalar como trigger: Tiempo → Día → entre 8 y 9 AM
 */
function sendChallengeReminders() {
  const challenges = loadAllChallengesMerged_();
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = Utilities.formatDate(tomorrow, 'America/Santiago', 'yyyy-MM-dd');
  const RANKING_URL = 'https://uctenis.github.io/reservas-canchas/ranking.html#desafios';

  for (let i = 0; i < challenges.length; i++) {
    const challenge = challenges[i];
    if (challenge.status !== 'aceptado') continue;
    if (!challenge.fecha || challenge.fecha.substring(0, 10) !== tomorrowStr) continue;

    [
      { email: challenge.retadorEmail, nombre: challenge.retadorNombre, rival: challenge.retadoNombre },
      { email: challenge.retadoEmail, nombre: challenge.retadoNombre, rival: challenge.retadorNombre }
    ].forEach(function(j) {
      if (!j.email) return;
      try {
        const tipoLabel = text_(challenge.tipo) === 'amistoso' ? 'amistoso'
          : (text_(challenge.tipo) === 'liga' ? 'partido del Campeonato de Liga' : 'desafío de ranking');
        const htmlBody = [
          '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
          '<div style="background:#1a6b3a;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
          '<p style="color:#c8e6c9;margin:6px 0 0;">⏰ Recordatorio: ¡Mañana juegas!</p></div>',
          '<div style="padding:24px;">',
          '<p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + j.nombre + '</strong>,</p>',
          '<p style="margin:0 0 16px;">Mañana tienes un <strong>' + tipoLabel + '</strong> programado.</p>',
          '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
          '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Rival</td><td style="padding:6px 12px;font-weight:600;">' + j.rival + '</td></tr>',
          challenge.fecha ? '<tr><td style="padding:6px 12px;color:#555;">Fecha</td><td style="padding:6px 12px;font-weight:600;">' + challenge.fecha + '</td></tr>' : '',
          challenge.slot ? '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Hora</td><td style="padding:6px 12px;font-weight:600;">' + challenge.slot + '</td></tr>' : '',
          challenge.cancha ? '<tr><td style="padding:6px 12px;color:#555;">Cancha</td><td style="padding:6px 12px;font-weight:600;">' + challenge.cancha + '</td></tr>' : '',
          '</table>',
          '<p style="margin:0 0 16px;color:#555;">Recuerda llevar pelotas y presentarte 5 minutos antes. ¡Buena suerte! 🎾</p>',
          '<div style="text-align:center;margin:20px 0;"><a href="' + RANKING_URL + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">Ver mis desafíos</a></div>',
          '<p style="color:#888;font-size:12px;margin:16px 0 0;">UCTenis — Plataforma de ranking universitario</p>',
          '</div></div>'
        ].join('');
        MailApp.sendEmail({ to: j.email, subject: '⏰ UCTenis: Mañana juegas vs ' + j.rival + ' — ' + (challenge.slot || challenge.fecha), htmlBody: htmlBody, name: 'UCTenis Club' });
      } catch(e) { console.warn('sendChallengeReminders error:', e.message); }
    });
  }
}

/**
 * Alerta cuando quedan menos de 12h para que venza el plazo de respuesta.
 * Instalar como trigger: Tiempo → Día → entre 12 y 13 PM (además del de las 8 AM)
 */
function sendExpiringChallengeAlerts() {
  const challenges = loadAllChallengesMerged_();
  const now = new Date().getTime();
  const WARN_BEFORE_MS = 12 * 60 * 60 * 1000;
  const RANKING_URL = 'https://uctenis.github.io/reservas-canchas/ranking.html#desafios';

  for (let i = 0; i < challenges.length; i++) {
    const challenge = challenges[i];
    if (challenge.status !== 'pendiente' || !challenge.retadoEmail) continue;
    const createdAt = challengeTime_(challenge.creado || challenge.actualizado);
    if (!createdAt) continue;
    const remaining = CHALLENGE_RESPONSE_MS - (now - createdAt);
    if (remaining <= 0 || remaining > WARN_BEFORE_MS) continue;
    const horas = Math.ceil(remaining / (60 * 60 * 1000));
    const tipoLabel = text_(challenge.tipo) === 'amistoso' ? 'amistoso'
      : (text_(challenge.tipo) === 'liga' ? 'partido de liga' : 'desafío');
    try {
      const htmlBody = [
        '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
        '<div style="background:#e67e22;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
        '<p style="color:#fdebd0;margin:6px 0 0;">⏳ ¡Te quedan ' + horas + ' hora(s) para responder!</p></div>',
        '<div style="padding:24px;">',
        '<p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + (challenge.retadoNombre || 'jugador') + '</strong>,</p>',
        '<p style="margin:0 0 16px;"><strong>' + (challenge.retadorNombre || 'Un jugador') + '</strong> te envió un ' + tipoLabel + ' y te quedan <strong>' + horas + ' hora(s)</strong> para responder.</p>',
        '<div style="text-align:center;margin:20px 0;"><a href="' + RANKING_URL + '" style="background:#e67e22;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">Responder ahora</a></div>',
        '<p style="color:#888;font-size:12px;margin:16px 0 0;">UCTenis — Plataforma de ranking universitario</p>',
        '</div></div>'
      ].join('');
      MailApp.sendEmail({ to: challenge.retadoEmail, subject: '⏳ UCTenis: ' + horas + 'h para responder el ' + tipoLabel + ' de ' + (challenge.retadorNombre || 'tu rival'), htmlBody: htmlBody, name: 'UCTenis Club' });
    } catch(e) { console.warn('sendExpiringChallengeAlerts error:', e.message); }
  }
}

// =======================================================
// 🎂 SALUDOS DE CUMPLEAÑOS
// =======================================================
const BIRTHDAY_SITE_URL = 'https://uctenis.github.io/reservas-canchas/';

/** Lista todas las fichas de ranking_players (con identidad del Apps Script). */
function listAllFirebasePlayerDocs_() {
  const docs = [];
  let pageToken = '';
  for (let guard = 0; guard < 20; guard++) {
    const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents/ranking_players?pageSize=300&key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY)
      + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('get'));
    if (response.getResponseCode() !== 200) {
      throw new Error('Firestore ' + response.getResponseCode() + ': ' + response.getContentText().substring(0, 160));
    }
    const body = JSON.parse(response.getContentText());
    (body.documents || []).forEach(function(d) {
      docs.push(firestoreValueToJs_({ mapValue: { fields: d.fields || {} } }) || {});
    });
    pageToken = body.nextPageToken || '';
    if (!pageToken) break;
  }
  return docs;
}

function escapeHtmlBday_(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/** true si hoy (hora de Chile) es el cumpleaños de `birth` (yyyy-MM-dd).
 * Quien nace un 29 de febrero celebra el 28 en los años no bisiestos. */
function isBirthdayToday_(birth, now) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text_(birth));
  if (!m) return false;
  const today = Utilities.formatDate(now, 'America/Santiago', 'yyyy-MM-dd').split('-').map(Number);
  const month = Number(m[2]);
  let day = Number(m[3]);
  const year = today[0];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  if (month === 2 && day === 29 && !leap) day = 28;
  return today[1] === month && today[2] === day;
}

function birthdayHeadline_(player) {
  const lines = [
    'Que este año te traiga puntos ganadores y cero dobles faltas',
    'Hoy el marcador es 40-0 a tu favor',
    'Un año más de golpes, de risas y de buenas tardes de cancha',
    'Hoy te toca a ti sacar: que sea un ace',
    'Que tu año venga con drive profundo y revés sin errores'
  ];
  const seed = String(player.id || player.nombre || '').split('').reduce(function(s, ch) { return s + ch.charCodeAt(0); }, 0);
  return lines[seed % lines.length];
}

function buildBirthdayEmail_(player, now) {
  const first = escapeHtmlBday_(text_(player.nombre).split(/\s+/)[0] || 'amigo/a');
  const birth = /^(\d{4})/.exec(text_(player.fechaNacimiento));
  const age = birth ? Number(Utilities.formatDate(now, 'America/Santiago', 'yyyy')) - Number(birth[1]) : 0;
  const female = text_(player.genero || player.gender).toUpperCase().charAt(0) === 'F';
  const pos = Number(player.posicion != null && player.posicion !== '' ? player.posicion : player.pos);
  const detalles = [];
  if (age > 0 && age < 100) detalles.push('Hoy cumples <strong>' + age + '</strong> y el club entero lo celebra contigo.');
  if (pos > 0 && player.participaRanking !== false) {
    detalles.push('Mientras tanto, en la escalerilla ' + (female ? 'damas' : 'varones') + ' estás en el <strong>puesto #' + pos + '</strong>'
      + (pos === 1 ? ': ¡el mejor regalo ya lo tienes, la cima!' : ': un buen día para empezar a escalar.'));
  }
  if (player.liga2026 && player.liga2026.inscrito === true && player.liga2026.retirado !== true) {
    detalles.push('Y como ya estás en el <strong>Campeonato de Liga 2026</strong>, cada partido de este año suma para tu historia.');
  }
  const detalleHtml = detalles.map(function(d) { return '<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#33443b;">' + d + '</p>'; }).join('');
  const headline = birthdayHeadline_(player);
  const html = [
    '<div style="background:#f3f6f4;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 6px 24px rgba(10,23,18,.12);">',
    '<div style="background:linear-gradient(135deg,#0a1712,#1a6b3a);padding:34px 24px;text-align:center;">',
    '<div style="font-size:46px;line-height:1;">🎂🎾</div>',
    '<h1 style="color:#ffffff;margin:14px 0 6px;font-size:26px;letter-spacing:.3px;">¡Feliz cumpleaños, ' + first + '!</h1>',
    '<p style="color:#f5c76a;margin:0;font-size:14px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;">UCTenis Club</p>',
    '</div>',
    '<div style="padding:28px 28px 8px;">',
    '<p style="margin:0 0 14px;font-size:18px;color:#0a1712;font-weight:bold;">' + headline + '.</p>',
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#33443b;">Todo el equipo de UCTenis te manda un abrazo grande en tu día. Gracias por ser parte del club, por cuidar la cancha y por hacer de cada tarde de tenis un buen momento.</p>',
    detalleHtml,
    '<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#33443b;">Te invitamos a celebrarlo como más te gusta: <strong>con una raqueta en la mano</strong>. 🎉</p>',
    '<div style="text-align:center;margin:8px 0 26px;"><a href="' + BIRTHDAY_SITE_URL + 'reservas.html" style="background:#f59e0b;color:#0a1712;padding:14px 30px;border-radius:999px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block;">Reservar mi cancha de cumpleaños</a></div>',
    '</div>',
    '<div style="background:#f3f6f4;padding:16px 24px;text-align:center;">',
    '<p style="margin:0;color:#6b7c73;font-size:12px;">Con cariño, la comisión de UCTenis · Universidad Católica de Temuco</p>',
    '</div>',
    '</div></div>'
  ].join('');
  const plain = '¡Feliz cumpleaños, ' + text_(player.nombre).split(/\s+/)[0] + '! ' + headline + '. Todo el equipo de UCTenis te manda un abrazo. Reserva tu cancha: ' + BIRTHDAY_SITE_URL + 'reservas.html';
  return { subject: '🎂 ¡Feliz cumpleaños, ' + text_(player.nombre).split(/\s+/)[0] + '! — UCTenis', html: html, plain: plain };
}

/** Envía el saludo a quien cumple años hoy. Seguro de re-ejecutar: guarda una
 * marca por socio y año para no repetir el correo. */
function sendBirthdayGreetings() {
  const now = new Date();
  const props = PropertiesService.getScriptProperties();
  const year = Utilities.formatDate(now, 'America/Santiago', 'yyyy');
  let players;
  try { players = listAllFirebasePlayerDocs_(); } catch (e) { console.error('sendBirthdayGreetings:', e.message); return { ok: false, msg: e.message }; }
  let sent = 0;
  players.forEach(function(player) {
    try {
      const email = text_(player.email).toLowerCase();
      if (!email || !/@/.test(email) || /@uctenis\.local$/.test(email)) return;
      if (player.activo === false || player.activo === 'false') return;
      if (!isBirthdayToday_(player.fechaNacimiento, now)) return;
      const key = 'bday_' + text_(player.id || email) + '_' + year;
      if (props.getProperty(key)) return;
      const mail = buildBirthdayEmail_(player, now);
      MailApp.sendEmail({ to: email, subject: mail.subject, htmlBody: mail.html, body: mail.plain, name: 'UCTenis Club' });
      props.setProperty(key, '1');
      sent++;
    } catch (e) { console.warn('Cumpleaños error ' + player.email + ':', e.message); }
  });
  return { ok: true, sent: sent };
}

/**
 * Función unificada para el trigger diario.
 * Instalar como trigger: Tiempo → Día → entre 8 y 9 AM
 */
function runDailyTrigger() {
  try { retryPendingBookingSync_(); } catch(e) { console.error('retryPendingBookingSync:', e.message); }
  try { sendChallengeReminders(); } catch(e) { console.error('sendChallengeReminders:', e.message); }
  try { sendExpiringChallengeAlerts(); } catch(e) { console.error('sendExpiringChallengeAlerts:', e.message); }
  try { sendDailyCourtDigest(); } catch(e) { console.error('sendDailyCourtDigest:', e.message); }
  try { sendBirthdayGreetings(); } catch(e) { console.error('sendBirthdayGreetings:', e.message); }
  try { sendLeagueNotifications(); } catch(e) { console.error('sendLeagueNotifications:', e.message); }
  try { syncChallengesToFirestore(); } catch(e) { console.error('syncChallengesToFirestore:', e.message); }
}

/**
 * Resumen semanal de desafíos para los admins.
 * Instalar como trigger: Tiempo → Semana → Lunes → entre 8 y 9 AM
 */
function sendWeeklyChallengesSummary() {
  const challenges = loadAllChallengesMerged_();
  const adminEmails = (CONFIG.ADMINS.emails || []).filter(Boolean).join(',');
  if (!adminEmails) return;
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const RANKING_URL = 'https://uctenis.github.io/reservas-canchas/ranking.html#desafios';

  const completados = [], activos = [], disputados = [];
  for (let i = 0; i < challenges.length; i++) {
    const c = challenges[i];
    if (!c.id) continue;
    const tipo = text_(c.tipo) === 'amistoso' ? '[Amistoso]' : (text_(c.tipo) === 'liga' ? '[Liga]' : '[Ranking]');
    if (['completado','wo_retado','wo_retador'].indexOf(c.status) >= 0) {
      const at = new Date(c.fechaConfirmacion || c.actualizado || '');
      if (!isNaN(at) && at >= weekAgo) completados.push(tipo + ' ' + (c.retadorNombre||'?') + ' vs ' + (c.retadoNombre||'?') + ' — ' + (c.marcador||'W.O.'));
    }
    if (['pendiente','aceptado','resultado_pendiente'].indexOf(c.status) >= 0)
      activos.push(tipo + ' ' + (c.retadorNombre||'?') + ' vs ' + (c.retadoNombre||'?') + ' [' + c.status + ']');
    if (c.resultadoReclamado)
      disputados.push((c.retadorNombre||'?') + ' vs ' + (c.retadoNombre||'?') + ' — ' + (c.marcador||'?'));
  }

  function section(title, items, empty) {
    return '<h3 style="color:#2c3e50;border-bottom:1px solid #eee;padding-bottom:4px;">' + title + ' (' + items.length + ')</h3>'
      + (items.length ? '<ul style="padding-left:20px;margin:0 0 16px;">' + items.map(function(x){ return '<li>' + x + '</li>'; }).join('') + '</ul>'
                      : '<p style="color:#999;font-style:italic;">' + empty + '</p>');
  }

  try {
    const htmlBody = [
      '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
      '<div style="background:#1a6b3a;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
      '<p style="color:#c8e6c9;margin:6px 0 0;">📊 Resumen Semanal de Desafíos</p></div>',
      '<div style="padding:24px;">',
      section('✅ Completados esta semana', completados, 'Sin partidos completados.'),
      section('⚡ Desafíos activos', activos, 'No hay desafíos activos.'),
      section('⚠️ Disputas pendientes', disputados, 'Sin disputas.'),
      '<div style="text-align:center;margin:20px 0;"><a href="' + RANKING_URL + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;">Ver Ranking</a></div>',
      '<p style="color:#888;font-size:12px;">UCTenis — Notificación automática semanal</p>',
      '</div></div>'
    ].join('');
    MailApp.sendEmail({ to: adminEmails, subject: '📊 UCTenis — Resumen Semanal ' + Utilities.formatDate(now, 'America/Santiago', 'dd/MM/yyyy'), htmlBody: htmlBody, name: 'UCTenis Club' });
  } catch(e) { console.error('sendWeeklyChallengesSummary:', e.message); }
}

/**
 * Estadísticas mensuales personalizadas por jugador.
 * Instalar como trigger: Tiempo → Mes → Día 1 → entre 8 y 9 AM
 */
function sendMonthlyPlayerStats() {
  const challenges = loadAllChallengesMerged_();
  const now = new Date();
  const firstOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const firstOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const months = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
  const mesLabel = months[firstOfLastMonth.getMonth()] + ' ' + firstOfLastMonth.getFullYear();
  const RANKING_URL = 'https://uctenis.github.io/reservas-canchas/ranking.html';

  const stats = {};
  function ensure(email, nombre) {
    if (!email) return;
    if (!stats[email]) stats[email] = { nombre: nombre || email, pj: 0, pg: 0, pp: 0 };
  }

  for (let i = 0; i < challenges.length; i++) {
    const c = challenges[i];
    if (['completado','wo_retado','wo_retador'].indexOf(c.status) < 0) continue;
    const at = new Date(c.fechaConfirmacion || c.actualizado || '');
    if (isNaN(at) || at < firstOfLastMonth || at >= firstOfThisMonth) continue;
    ensure(c.retadorEmail, c.retadorNombre);
    ensure(c.retadoEmail, c.retadoNombre);
    if (c.retadorEmail) stats[c.retadorEmail].pj++;
    if (c.retadoEmail) stats[c.retadoEmail].pj++;
    const ganEmail = c.ganadorId === c.retadorId ? c.retadorEmail : c.retadoEmail;
    const perEmail = ganEmail === c.retadorEmail ? c.retadoEmail : c.retadorEmail;
    if (ganEmail && stats[ganEmail]) stats[ganEmail].pg++;
    if (perEmail && stats[perEmail]) stats[perEmail].pp++;
  }

  const rankingData = getRanking_();
  const rkMap = {};
  [(rankingData.male||[]), (rankingData.female||[])].forEach(function(list) {
    list.forEach(function(p) { if (p.email) rkMap[p.email.toLowerCase()] = p; });
  });

  Object.keys(stats).forEach(function(email) {
    const s = stats[email];
    const rk = rkMap[email.toLowerCase()] || {};
    const pos = rk.posicion || '—';
    const mov = (rk.posicion && rk.posicionAnterior)
      ? (rk.posicion < rk.posicionAnterior ? '⬆️ +' + (rk.posicionAnterior - rk.posicion)
       : rk.posicion > rk.posicionAnterior ? '⬇️ -' + (rk.posicion - rk.posicionAnterior) : '➡️ Sin cambios')
      : '—';
    try {
      const htmlBody = [
        '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
        '<div style="background:#1a6b3a;padding:24px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
        '<p style="color:#c8e6c9;margin:6px 0 0;">📈 Tu resumen de ' + mesLabel + '</p></div>',
        '<div style="padding:24px;">',
        '<p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + s.nombre + '</strong>,</p>',
        '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
        '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Partidos jugados</td><td style="padding:6px 12px;font-weight:600;">' + s.pj + '</td></tr>',
        '<tr><td style="padding:6px 12px;color:#555;">Victorias</td><td style="padding:6px 12px;font-weight:600;color:#1a6b3a;">✅ ' + s.pg + '</td></tr>',
        '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Derrotas</td><td style="padding:6px 12px;font-weight:600;">' + s.pp + '</td></tr>',
        '<tr><td style="padding:6px 12px;color:#555;">Posición actual</td><td style="padding:6px 12px;font-weight:600;">#' + pos + '</td></tr>',
        '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Movimiento del mes</td><td style="padding:6px 12px;font-weight:600;">' + mov + '</td></tr>',
        '</table>',
        '<div style="text-align:center;margin:20px 0;"><a href="' + RANKING_URL + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;">Ver Ranking</a></div>',
        '<p style="color:#888;font-size:12px;">UCTenis — Resumen mensual automático</p>',
        '</div></div>'
      ].join('');
      MailApp.sendEmail({ to: email, subject: '📈 UCTenis — Tu resumen de ' + mesLabel, htmlBody: htmlBody, name: 'UCTenis Club' });
    } catch(e) { console.warn('sendMonthlyPlayerStats error ' + email + ':', e.message); }
  });
}

// =======================================================
// 📅 AGENDA DIARIA Y FIN DE SEMANA — CORREOS DE CANCHAS

/**
 * Devuelve true si la cancha está completamente cerrada (todos los días sin slots).
 * Usado para omitirla en los correos de agenda.
 */
function isCourtClosed_(courtKey) {
  const slots = CONFIG.COURT_SLOTS && CONFIG.COURT_SLOTS[courtKey];
  if (!slots) return false;
  return Object.values(slots).every(function(daySlots) { return !daySlots || daySlots.length === 0; });
}
// =======================================================

/**
 * Obtiene todas las reservas UCTenis de un día específico desde los calendarios de canchas.
 * Devuelve un array de objetos { courtKey, courtName, slot, nombre, email } ordenado por hora.
 * @param {string} dateStr - Fecha en formato 'yyyy-MM-dd'
 * @returns {Array}
 */
function getBookingsForDate_(dateStr) {
  const offsetStr = getChileOffsetStr_(dateStr);
  const startOfDay = new Date(dateStr + 'T00:00:00' + offsetStr);
  const endOfDay   = new Date(dateStr + 'T23:59:59' + offsetStr);

  const bookings = [];
  const occupiedKeys = {};
  const databaseResult = getDatabaseBookingsForDate_(dateStr);
  if (databaseResult.ok) {
    databaseResult.bookings.forEach(function(booking) {
      const key = booking.courtId + '|' + booking.slot;
      bookings.push({
        id: booking.id,
        courtKey: booking.courtId,
        courtName: getCourtName_(booking.courtId),
        slot: booking.slot,
        nombre: booking.name || 'Jugador/a',
        email: booking.email || '',
        rut: booking.rut || '',
        userTypeLabel: booking.userTypeLabel || '',
        // 'amistoso' | 'ranking' (desafío) cuando la reserva viene de un
        // desafío/amistoso (matchType lo pone createChallengeCalendarInvite
        // al asociar el partido a la reserva); vacío = reserva normal.
        tipo: booking.matchType || '',
        status: booking.status
      });
      occupiedKeys[key] = true;
    });
  }

  const mainCalId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS['cec1'];
  try {
    const calendar = CalendarApp.getCalendarById(mainCalId);
    if (calendar) {
      const events = calendar.getEvents(startOfDay, endOfDay);
      events.forEach(function(ev) {
        const title = ev.getTitle() || '';
        const titleLower = title.toLowerCase();
        // Incluir reservas UCTenis, desafíos y amistosos
        if (!titleLower.includes('reserva uctenis') && !titleLower.includes('desafio') && !titleLower.includes('amistoso') && !titleLower.includes('partido de liga')) return;

        const courtKey = detectCourtFromEvent_(ev);
        const desc = ev.getDescription() || '';
        const emailMatch = desc.match(/correo:\s*([^\n\r]+)/i);
        const rutMatch = desc.match(/rut:\s*([^\n\r]+)/i);
        const tipoMatch = desc.match(/tipo:\s*([^\n\r]+)/i);
        const userMatch = desc.match(/usuario:\s*([^\n\r]+)/i);

        const cleanTitle = title.replace(/^\[[^\]]+\]\s*/i, '').replace(/^reserva uctenis\s*-\s*/i, '').trim();
        const nombre = (userMatch && userMatch[1].trim()) || cleanTitle || 'Jugador/a';
        const email = emailMatch ? emailMatch[1].trim() : '';
        const rut = rutMatch ? rutMatch[1].trim() : '';
        const userTypeLabel = tipoMatch ? tipoMatch[1].trim() : '';
        const tipo = titleLower.includes('amistoso') ? 'amistoso' : (titleLower.includes('partido de liga') ? 'liga' : (titleLower.includes('desafio') ? 'ranking' : ''));
        const start = ev.getStartTime();
        const slot = Utilities.formatDate(start, 'America/Santiago', 'HH:mm');
        const bookingKey = courtKey + '|' + slot;
        if (occupiedKeys[bookingKey]) return;

        bookings.push({
          courtKey: courtKey,
          courtName: getCourtName_(courtKey),
          slot: slot,
          nombre: nombre,
          email: email,
          rut: rut,
          userTypeLabel: userTypeLabel,
          tipo: tipo,
          status: 'confirmed'
        });
        occupiedKeys[bookingKey] = true;
      });
    }
  } catch(e) {
    console.warn('getBookingsForDate error en calendar maestro: ' + e.message);
  }

  // Excluir canchas completamente cerradas (ej: CEC mientras están fuera de servicio)
  const activeBookings = bookings.filter(function(b) { return !isCourtClosed_(b.courtKey); });

  // Ordenar por hora, luego por cancha
  activeBookings.sort(function(a, b) {
    if (a.slot !== b.slot) return a.slot < b.slot ? -1 : 1;
    return a.courtKey < b.courtKey ? -1 : 1;
  });

  return activeBookings;
}

/**
 * Devuelve las reservas de una semana (7 días desde startDate) para el
 * calendario del panel admin (pestaña "Reservas"). Reutiliza la misma
 * fuente de verdad que los correos de agenda, así que nunca puede mostrar
 * una cancha no operativa (isCourtClosed ya las excluye en
 * getBookingsForDate) ni clasificarlas distinto.
 * Requiere autenticación de admin (idToken).
 * Params: { startDate: 'yyyy-MM-dd' (idealmente un lunes), idToken }
 */
/**
 * Igual que getBookingsForDate pero para un rango de días en una sola
 * pasada: una consulta a Firestore y una lectura de Calendar cubriendo todo
 * el rango, en vez de encadenar ambas llamadas por cada día (lo que hacía
 * el calendario semanal del panel admin lento — hasta 14 llamadas remotas
 * seguidas para 7 días — y propenso a que una respuesta lenta y vieja
 * pisara en el navegador los datos de una semana más nueva ya cargada).
 * Devuelve { 'yyyy-MM-dd': [bookings...], ... } para cada día del rango,
 * ya filtrado por canchas cerradas y ordenado igual que getBookingsForDate.
 * @param {string} dateFromStr - Primer día del rango, 'yyyy-MM-dd'
 * @param {string} dateToStr - Último día del rango (inclusive), 'yyyy-MM-dd'
 */
function getBookingsForDateRange_(dateFromStr, dateToStr) {
  const days = {};
  const occupiedKeysByDay = {};
  for (let cursor = new Date(dateFromStr + 'T12:00:00Z'); ; cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000)) {
    const dateStr = Utilities.formatDate(cursor, 'America/Santiago', 'yyyy-MM-dd');
    days[dateStr] = [];
    occupiedKeysByDay[dateStr] = {};
    if (dateStr >= dateToStr) break;
  }

  const databaseResult = getDatabaseBookingsForDateRange_(dateFromStr, dateToStr);
  if (databaseResult.ok) {
    databaseResult.bookings.forEach(function(booking) {
      const dateStr = text_(booking.date);
      if (!(dateStr in days)) return;
      const key = booking.courtId + '|' + booking.slot;
      days[dateStr].push({
        id: booking.id,
        courtKey: booking.courtId,
        courtName: getCourtName_(booking.courtId),
        slot: booking.slot,
        nombre: booking.name || 'Jugador/a',
        email: booking.email || '',
        rut: booking.rut || '',
        userTypeLabel: booking.userTypeLabel || '',
        tipo: booking.matchType || '',
        status: booking.status
      });
      occupiedKeysByDay[dateStr][key] = true;
    });
  }

  const startOfRange = new Date(dateFromStr + 'T00:00:00' + getChileOffsetStr_(dateFromStr));
  const endOfRange = new Date(dateToStr + 'T23:59:59' + getChileOffsetStr_(dateToStr));
  const mainCalId = CONFIG.MAIN_CALENDAR_ID || CONFIG.CALENDARS['cec1'];
  try {
    const calendar = CalendarApp.getCalendarById(mainCalId);
    if (calendar) {
      const events = calendar.getEvents(startOfRange, endOfRange);
      events.forEach(function(ev) {
        const title = ev.getTitle() || '';
        const titleLower = title.toLowerCase();
        if (!titleLower.includes('reserva uctenis') && !titleLower.includes('desafio') && !titleLower.includes('amistoso') && !titleLower.includes('partido de liga')) return;

        const start = ev.getStartTime();
        const dateStr = Utilities.formatDate(start, 'America/Santiago', 'yyyy-MM-dd');
        if (!(dateStr in days)) return;

        const courtKey = detectCourtFromEvent_(ev);
        const desc = ev.getDescription() || '';
        const emailMatch = desc.match(/correo:\s*([^\n\r]+)/i);
        const rutMatch = desc.match(/rut:\s*([^\n\r]+)/i);
        const tipoMatch = desc.match(/tipo:\s*([^\n\r]+)/i);
        const userMatch = desc.match(/usuario:\s*([^\n\r]+)/i);

        const cleanTitle = title.replace(/^\[[^\]]+\]\s*/i, '').replace(/^reserva uctenis\s*-\s*/i, '').trim();
        const nombre = (userMatch && userMatch[1].trim()) || cleanTitle || 'Jugador/a';
        const email = emailMatch ? emailMatch[1].trim() : '';
        const rut = rutMatch ? rutMatch[1].trim() : '';
        const userTypeLabel = tipoMatch ? tipoMatch[1].trim() : '';
        const tipo = titleLower.includes('amistoso') ? 'amistoso' : (titleLower.includes('partido de liga') ? 'liga' : (titleLower.includes('desafio') ? 'ranking' : ''));
        const slot = Utilities.formatDate(start, 'America/Santiago', 'HH:mm');
        const bookingKey = courtKey + '|' + slot;
        if (occupiedKeysByDay[dateStr][bookingKey]) return;

        days[dateStr].push({
          courtKey: courtKey,
          courtName: getCourtName_(courtKey),
          slot: slot,
          nombre: nombre,
          email: email,
          rut: rut,
          userTypeLabel: userTypeLabel,
          tipo: tipo,
          status: 'confirmed'
        });
        occupiedKeysByDay[dateStr][bookingKey] = true;
      });
    }
  } catch (e) {
    console.warn('getBookingsForDateRange error en calendar maestro: ' + e.message);
  }

  Object.keys(days).forEach(function(dateStr) {
    days[dateStr] = days[dateStr]
      .filter(function(b) { return !isCourtClosed_(b.courtKey); })
      .sort(function(a, b) {
        if (a.slot !== b.slot) return a.slot < b.slot ? -1 : 1;
        return a.courtKey < b.courtKey ? -1 : 1;
      });
  });

  return days;
}

function adminGetCourtBookingsForWeek_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };

  const startDate = text_(data.startDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return { ok: false, msg: 'Fecha no válida (usa yyyy-MM-dd).' };

  const endDate = Utilities.formatDate(
    new Date(new Date(startDate + 'T12:00:00Z').getTime() + 6 * 24 * 60 * 60 * 1000),
    'America/Santiago', 'yyyy-MM-dd'
  );
  const daysMap = getBookingsForDateRange_(startDate, endDate);
  const days = Object.keys(daysMap).sort().map(function(date) { return { date: date, bookings: daysMap[date] }; });
  return { ok: true, startDate: startDate, days: days };
}

/**
 * Genera el HTML de la tabla de reservas para el correo (administradores y seguridad).
 * @param {Array} bookings - Array de reservas
 * @returns {string} HTML de la tabla
 */
function buildCourtDigestTable_(bookings) {
  const rows = bookings.map(function(b, i) {
    const bg = i % 2 === 0 ? 'background:#f9f9f9;' : '';
    const rutLabel = b.rut ? ('<br><span style="color:#666;font-size:12px;">RUT: ' + b.rut + '</span>') : '';
    const tipoBadge = b.userTypeLabel ? (' <span style="font-size:11px;background:#e8f5e9;color:#2e7d32;padding:2px 6px;border-radius:4px;font-weight:600;">' + b.userTypeLabel + '</span>') : '';
    return '<tr style="' + bg + '">' +
      '<td style="padding:8px 12px;font-weight:600;color:#1a6b3a;white-space:nowrap;">' + b.slot + '</td>' +
      '<td style="padding:8px 12px;font-weight:600;">' + b.courtName + '</td>' +
      '<td style="padding:8px 12px;">' + b.nombre + tipoBadge + rutLabel + '</td>' +
      '</tr>';
  }).join('');

  return '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:14px;">' +
    '<thead><tr style="background:#1a6b3a;color:#fff;">' +
    '<th style="padding:8px 12px;text-align:left;">Hora</th>' +
    '<th style="padding:8px 12px;text-align:left;">Cancha</th>' +
    '<th style="padding:8px 12px;text-align:left;">Reservado por / Acceso</th>' +
    '</tr></thead>' +
    '<tbody>' + rows + '</tbody>' +
    '</table>';
}

/**
 * Correo de agenda diaria de canchas para los admins.
 * ✅ Solo se envía si hay al menos una reserva en el día.
 * Instalar como trigger: Tiempo → Día → entre 7 y 8 AM
 */
function sendDailyCourtDigest() {
  const adminEmails = (CONFIG.ADMINS.emails || []).filter(Boolean).join(',');
  if (!adminEmails) return;

  const today = new Date();
  const dateStr = Utilities.formatDate(today, 'America/Santiago', 'yyyy-MM-dd');
  const dateLabel = Utilities.formatDate(today, 'America/Santiago', "EEEE dd'/'MM'/'yyyy");

  const bookings = getBookingsForDate_(dateStr);

  // ✅ Solo enviar si hay reservas
  if (bookings.length === 0) {
    console.log('sendDailyCourtDigest: Sin reservas para ' + dateStr + '. No se envía correo.');
    return;
  }

  const table = buildCourtDigestTable_(bookings);
  const RESERVAS_URL = 'https://uctenis.github.io/reservas-canchas/reservas.html';

  const htmlBody = [
    '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
    '<div style="background:#1a6b3a;padding:24px;text-align:center;">',
    '<h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
    '<p style="color:#c8e6c9;margin:6px 0 0;">📅 Agenda de canchas — Hoy</p>',
    '</div>',
    '<div style="padding:24px;">',
    '<p style="font-size:15px;margin:0 0 16px;">Reservas confirmadas para el día de hoy <strong>' + dateLabel + '</strong>:</p>',
    table,
    '<div style="text-align:center;margin:20px 0;"><a href="' + RESERVAS_URL + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;">Ver reservas en línea</a></div>',
    '<p style="color:#888;font-size:12px;">UCTenis — Notificación automática diaria</p>',
    '</div></div>'
  ].join('');

  try {
    MailApp.sendEmail({
      to: adminEmails,
      subject: '📅 UCTenis — Agenda de hoy ' + Utilities.formatDate(today, 'America/Santiago', 'dd/MM/yyyy') + ' (' + bookings.length + ' reserva' + (bookings.length !== 1 ? 's' : '') + ')',
      htmlBody: htmlBody,
      name: 'UCTenis Club'
    });
    console.log('sendDailyCourtDigest: Correo enviado con ' + bookings.length + ' reservas.');
  } catch(e) {
    console.error('sendDailyCourtDigest error al enviar: ' + e.message);
  }
}

/**
 * Correo de agenda del fin de semana para los admins.
 * ✅ Solo se envía si hay al menos una reserva el sábado o el domingo.
 * Instalar como trigger: Tiempo → Semana → Viernes → entre 7 y 8 AM
 */
function sendWeekendCourtDigest() {
  const adminEmails = (CONFIG.ADMINS.emails || []).filter(Boolean).join(',');
  if (!adminEmails) return;

  // Calcular sábado y domingo de este fin de semana
  const now = new Date();
  const dayOfWeek = now.getDay(); // 0=Dom, 1=Lun ... 5=Vie, 6=Sab
  const daysUntilSat = (6 - dayOfWeek + 7) % 7 || 7;
  const saturday = new Date(now);
  saturday.setDate(now.getDate() + daysUntilSat);
  const sunday = new Date(saturday);
  sunday.setDate(saturday.getDate() + 1);

  const satStr = Utilities.formatDate(saturday, 'America/Santiago', 'yyyy-MM-dd');
  const sunStr = Utilities.formatDate(sunday, 'America/Santiago', 'yyyy-MM-dd');
  const satLabel = Utilities.formatDate(saturday, 'America/Santiago', 'dd/MM/yyyy');
  const sunLabel = Utilities.formatDate(sunday, 'America/Santiago', 'dd/MM/yyyy');

  const satBookings = getBookingsForDate_(satStr);
  const sunBookings = getBookingsForDate_(sunStr);

  // ✅ Solo enviar si hay reservas en al menos uno de los dos días
  if (satBookings.length === 0 && sunBookings.length === 0) {
    console.log('sendWeekendCourtDigest: Sin reservas para el fin de semana ' + satStr + '/' + sunStr + '. No se envía correo.');
    return;
  }

  const RESERVAS_URL = 'https://uctenis.github.io/reservas-canchas/reservas.html';

  function daySection(label, dayBookings) {
    if (dayBookings.length === 0) {
      return '<h3 style="color:#2c3e50;border-bottom:1px solid #eee;padding-bottom:4px;margin-bottom:8px;">' + label + '</h3>' +
             '<p style="color:#999;font-style:italic;margin:0 0 20px;">Sin reservas agendadas.</p>';
    }
    return '<h3 style="color:#2c3e50;border-bottom:1px solid #eee;padding-bottom:4px;margin-bottom:8px;">' + label + ' (' + dayBookings.length + ' reserva' + (dayBookings.length !== 1 ? 's' : '') + ')</h3>' +
           buildCourtDigestTable_(dayBookings);
  }

  const totalReservas = satBookings.length + sunBookings.length;

  const htmlBody = [
    '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
    '<div style="background:#1a6b3a;padding:24px;text-align:center;">',
    '<h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
    '<p style="color:#c8e6c9;margin:6px 0 0;">🏖️ Agenda del fin de semana</p>',
    '</div>',
    '<div style="padding:24px;">',
    '<p style="font-size:15px;margin:0 0 20px;">Reservas confirmadas para el próximo fin de semana:</p>',
    daySection('📅 Sábado ' + satLabel, satBookings),
    daySection('📅 Domingo ' + sunLabel, sunBookings),
    '<div style="text-align:center;margin:20px 0;"><a href="' + RESERVAS_URL + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;">Ver reservas en línea</a></div>',
    '<p style="color:#888;font-size:12px;">UCTenis — Notificación automática semanal</p>',
    '</div></div>'
  ].join('');

  try {
    MailApp.sendEmail({
      to: adminEmails,
      subject: '🏖️ UCTenis — Agenda fin de semana ' + satLabel + ' (' + totalReservas + ' reserva' + (totalReservas !== 1 ? 's' : '') + ')',
      htmlBody: htmlBody,
      name: 'UCTenis Club'
    });
    console.log('sendWeekendCourtDigest: Correo enviado con ' + totalReservas + ' reservas.');
  } catch(e) {
    console.error('sendWeekendCourtDigest error al enviar: ' + e.message);
  }
}

// =======================================================
// 📊 ESTADÍSTICAS ADMIN
// =======================================================

// =======================================================
// 👤 FUNCIONARIOS UCT
// =======================================================

/**
 * Helper: retorna las reservas de un usuario en un día específico.
 * Usado por createBooking para la regla de 1 reserva/día.
 *
 * Solo consulta Firestore (fuente principal de reservas desde hace tiempo).
 * Antes también barría los 4 calendarios buscando reservas "legacy" hechas
 * directamente en Calendar antes de la migración — un costo de 4 llamadas a
 * Calendar en cada intento de reserva. Como esta función solo se usa para
 * fechas futuras, cualquier reserva legítima ya está en Firestore; el caso
 * de una reserva legacy sin migrar para una fecha futura es prácticamente
 * inexistente meses después de la migración.
 */
function getUserBookingsForDate_(email, dateStr, idToken) {
  if (!email || !dateStr) return { ok: true, bookings: [] };
  const normalizedEmail = text_(email).toLowerCase();
  const databaseResult = getDatabaseBookingsForDate_(dateStr, idToken);
  // Antes esto devolvía [] si Firestore fallaba, y createBooking lo leía
  // como "0 reservas hoy" — un hiccup transitorio de Firestore dejaba
  // pasar una segunda reserva del mismo día sin que nadie lo notara. Ahora
  // se propaga el error para que el llamador falle cerrado.
  if (!databaseResult.ok) return { ok: false, msg: databaseResult.msg, bookings: [] };
  return {
    ok: true,
    bookings: databaseResult.bookings
      .filter(function(booking) { return text_(booking.email).toLowerCase() === normalizedEmail; })
      .map(function(booking) { return { courtId: booking.courtId, bookingId: booking.id, eventId: booking.calendarEventId || '' }; })
  };
}

/**
 * Admin: crea un nuevo funcionario UCT en Firebase y le envía email de bienvenida.
 * Requiere: { adminEmail, adminPin, nombre, email, genero?, unidad?, telefono? }
 */
function adminCreateStaff_(data) {
  if (!checkAdminAccess_(data)) return { ok: false, msg: 'Acceso restringido al administrador.' };
  const requesterEmail = verifyGoogleIdToken_(data && data.idToken);
  const canManageAdminRoles = (CONFIG.ADMINS.emails || []).map(function(value) {
    return text_(value).toLowerCase();
  }).indexOf(requesterEmail) >= 0;
  let nombre  = text_(data.nombre);
  const email   = text_(data.email).toLowerCase().trim();
  const genero  = text_(data.genero) || '';
  const unidad  = text_(data.unidad) || '';
  const telefono = text_(data.telefono) || '';
  const isAdmin = canManageAdminRoles && (data.isAdmin === true || data.isAdmin === 'true');
  if (!email)  return { ok: false, msg: 'El correo del funcionario es obligatorio.' };
  if (!email.endsWith('@uct.cl')) return { ok: false, msg: 'El correo debe ser institucional (@uct.cl).' };

  if (!nombre) {
    const username = email.split('@')[0];
    const parts = username.split('.');
    nombre = parts.map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
  }

  // Verificar que no exista ya en Firebase (via REST para Apps Script)
  const fbResult = firebaseCreateStaff_({
    nombre, email, emailLower: email, genero, unidad, telefono,
    activo: true, isAdmin: isAdmin, userType: 'funcionario',
    creadoPor: text_(data.adminEmail),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });

  if (!fbResult.ok) return fbResult;
  forgetCachedStaff_(email);

  // Email de bienvenida al funcionario
  try {
    const appUrl = 'https://uctenis.github.io/reservas-canchas/reservas.html';
    const htmlBody = [
      '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">',
      '<div style="background:#1a6b3a;padding:24px;text-align:center;">',
      '<h1 style="color:#fff;margin:0;font-size:22px;">🎾 UCTenis</h1>',
      '<p style="color:#c8e6c9;margin:6px 0 0;">Bienvenido/a al sistema de canchas UCT</p>',
      '</div>',
      '<div style="padding:24px;">',
      '<p style="font-size:16px;margin:0 0 16px;">Hola <strong>' + nombre + '</strong>,</p>',
      '<p style="margin:0 0 16px;">El administrador de UCTenis te ha habilitado para reservar canchas de tenis en la UCT.</p>',
      '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">',
      '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Tipo de acceso</td><td style="padding:6px 12px;font-weight:600;">Funcionario UCT</td></tr>',
      '<tr><td style="padding:6px 12px;color:#555;">Correo registrado</td><td style="padding:6px 12px;font-weight:600;">' + email + '</td></tr>',
      '<tr style="background:#f5f5f5;"><td style="padding:6px 12px;color:#555;">Anticipación máxima</td><td style="padding:6px 12px;font-weight:600;">48 horas</td></tr>',
      '<tr><td style="padding:6px 12px;color:#555;">Límite diario</td><td style="padding:6px 12px;font-weight:600;">1 reserva por día</td></tr>',
      '</table>',
      '<p style="margin:0 0 16px;">Para reservar, ingresa con tu correo institucional UCT usando Google:</p>',
      '<div style="text-align:center;margin:20px 0;"><a href="' + appUrl + '" style="background:#1a6b3a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">Reservar Cancha</a></div>',
      '<p style="color:#888;font-size:12px;margin:16px 0 0;">UCTenis — Sistema de reservas UCT</p>',
      '</div></div>'
    ].join('');
    MailApp.sendEmail({
      to: email,
      subject: '🎾 UCTenis: Acceso habilitado para reservar canchas',
      htmlBody: htmlBody,
      name: 'UCTenis Club',
      replyTo: (CONFIG.ADMINS.emails || [])[0] || ''
    });
  } catch(e) {
    console.warn('adminCreateStaff: no se pudo enviar email de bienvenida:', e.message);
  }

  return { ok: true, msg: 'Funcionario creado y notificado por correo.', staff: fbResult.staff };
}

/**
 * Admin: migra un usuario entre tipos (socio ↔ funcionario).
 * Requiere: { adminEmail, adminPin, email, fromType, toType }
 * ADVERTENCIA: fromType='socio' → toType='funcionario' es destructivo (se pierde posición ranking).
 */
function adminMigrateUser_(data) {
  if (!checkAdminAccess_(data)) return { ok: false, msg: 'Acceso restringido al administrador.' };
  const email    = text_(data.email).toLowerCase().trim();
  const fromType = text_(data.fromType);
  const toType   = text_(data.toType);
  if (!email)    return { ok: false, msg: 'Correo del usuario requerido.' };
  if (!fromType || !toType) return { ok: false, msg: 'fromType y toType son requeridos.' };
  if (fromType === toType)  return { ok: false, msg: 'El usuario ya es de ese tipo.' };

  // La migración real en Firestore la ejecuta el cliente (db.migrateUserType).
  // Este endpoint sólo valida el acceso de admin y envía notificación por email.
  const nombreUsuario = text_(data.nombre) || email;
  const esAscenso = (fromType === 'funcionario' && toType === 'socio');
  const tipoDestino = esAscenso ? 'Socio UCTenis' : 'Funcionario UCT';
  const mensajeEmail = esAscenso
    ? 'Ahora eres parte del Club UCTenis y tienes acceso al ranking y la escalerilla.'
    : 'Tu perfil ha sido actualizado a Funcionario UCT. Puedes seguir reservando canchas.';

  try {
    MailApp.sendEmail({
      to: email,
      subject: '🎾 UCTenis: Tu perfil fue actualizado a ' + tipoDestino,
      htmlBody: '<div style="font-family:Arial,sans-serif;max-width:520px;"><div style="background:#1a6b3a;padding:20px;text-align:center;"><h1 style="color:#fff;margin:0;">🎾 UCTenis</h1></div><div style="padding:20px;"><p>Hola <strong>' + nombreUsuario + '</strong>,</p><p>' + mensajeEmail + '</p><p style="color:#888;font-size:12px;">UCTenis — Sistema de reservas UCT</p></div></div>',
      name: 'UCTenis Club'
    });
  } catch(e) { console.warn('adminMigrateUser email error:', e.message); }

  return { ok: true, msg: nombreUsuario + ' migrado a ' + tipoDestino + '. Email de notificación enviado.', adminValidated: true };
}

// ── Helpers Firebase REST para Apps Script (sin SDK) ──────────────────────

function firebaseCreateStaff_(staffData) {
  try {
    const projectId = CONFIG.FIREBASE_PROJECT_ID;
    const apiKey    = CONFIG.FIREBASE_API_KEY;
    const docId     = 'stf_' + staffData.emailLower.replace(/[^a-z0-9]/g, '_');
    const url = 'https://firestore.googleapis.com/v1/projects/' + projectId +
                '/databases/(default)/documents/uct_staff/' + docId + '?key=' + apiKey;
    const fields = {};
    Object.entries(staffData).forEach(([k, v]) => {
      if (v === undefined) return;
      if (typeof v === 'boolean') fields[k] = { booleanValue: v };
      else fields[k] = { stringValue: String(v) };
    });
    const payload = JSON.stringify({ fields });
    const response = UrlFetchApp.fetch(url, {
      method: 'PATCH',
      contentType: 'application/json',
      payload,
      muteHttpExceptions: true
    });
    if (response.getResponseCode() >= 400) {
      return { ok: false, msg: 'Firebase error: ' + response.getContentText().substring(0, 200) };
    }
    return { ok: true, staff: { id: docId, ...staffData } };
  } catch(e) {
    return { ok: false, msg: 'Error al guardar en Firebase: ' + e.message };
  }
}

/** Verifica que la petición venga de un admin válido */
function checkAdminAccess_(data) {
  // Reutiliza la misma verificación de idToken que isAdminRequest: el correo
  // debe venir confirmado por Google, no simplemente declarado por el cliente.
  return isAdminRequest_(data);
}

// =======================================================
// 🏆 CAMPEONATOS — ELIMINACIÓN DIRECTA
// =======================================================
// Firestore: tournament_championships/{id}. Apps Script es la única capa
// autorizada para escribir; la salida pública omite datos de contacto.

const TOURNAMENT_COLLECTION = 'tournament_championships';
const TOURNAMENT_SIZES = [8, 16, 32];
const TOURNAMENT_STATUSES = ['draft', 'registration', 'draw', 'in_progress', 'finished', 'archived'];

function tournamentFirestoreUrl_(id) {
  return 'https://firestore.googleapis.com/v1/projects/'
    + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents/' + TOURNAMENT_COLLECTION
    + (id ? '/' + encodeURIComponent(id) : '')
    + '?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
}

function tournamentFromDocument_(doc) {
  if (!doc || !doc.fields) return null;
  const item = firestoreValueToJs_({ mapValue: { fields: doc.fields } }) || {};
  item.id = text_(item.id) || text_(doc.name).split('/').pop();
  item.participants = Array.isArray(item.participants) ? item.participants : [];
  item.matches = Array.isArray(item.matches) ? item.matches : [];
  item.news = Array.isArray(item.news) ? item.news : [];
  return item;
}

function readTournament_(id, idToken) {
  try {
    const response = UrlFetchApp.fetch(tournamentFirestoreUrl_(id), bookingFetchOptions_('get', undefined, idToken));
    const code = response.getResponseCode();
    if (code === 404) return { ok: true, tournament: null };
    if (code !== 200) return { ok: false, msg: 'Firestore GET ' + code };
    return { ok: true, tournament: tournamentFromDocument_(JSON.parse(response.getContentText())) };
  } catch (error) {
    return { ok: false, msg: 'No se pudo leer el campeonato: ' + error.message };
  }
}

function listTournamentDocuments_(idToken) {
  try {
    const url = 'https://firestore.googleapis.com/v1/projects/'
      + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents:runQuery?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
    const payload = { structuredQuery: { from: [{ collectionId: TOURNAMENT_COLLECTION }] } };
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('post', payload, idToken));
    if (response.getResponseCode() !== 200) return { ok: false, tournaments: [], msg: 'No se pudieron consultar los campeonatos.' };
    const rows = JSON.parse(response.getContentText()) || [];
    return { ok: true, tournaments: rows.map(function(row) { return tournamentFromDocument_(row.document); }).filter(Boolean) };
  } catch (error) {
    return { ok: false, tournaments: [], msg: error.message };
  }
}

function writeTournament_(tournament, idToken) {
  const response = UrlFetchApp.fetch(
    tournamentFirestoreUrl_(tournament.id),
    bookingFetchOptions_('patch', { fields: jsToFirestoreValue_(tournament).mapValue.fields }, idToken)
  );
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    return { ok: false, msg: 'No se pudo guardar el campeonato (' + code + '): ' + response.getContentText().substring(0, 180) };
  }
  return { ok: true, tournament: tournamentFromDocument_(JSON.parse(response.getContentText())) };
}

function publicTournament_(tournament) {
  if (!tournament) return null;
  const output = JSON.parse(JSON.stringify(tournament));
  output.participants = output.participants.map(function(player) {
    return {
      id: text_(player.id), name: text_(player.name), seed: Number(player.seed) || '',
      clubMember: player.clubMember === true, clubPlayerId: text_(player.clubPlayerId),
      category: text_(player.category), city: text_(player.city), status: text_(player.status) || 'active'
    };
  });
  (output.matches || []).forEach(function(match) {
    ['player1', 'player2', 'winner'].forEach(function(key) {
      if (match[key]) {
        delete match[key].email;
        delete match[key].phone;
        delete match[key].rut;
      }
    });
  });
  return output;
}

function getTournaments_(data) {
  const result = listTournamentDocuments_(data && data.idToken);
  if (!result.ok) return result;
  const admin = isAdminRequest_(data || {});
  const list = result.tournaments
    .filter(function(item) { return admin || item.published === true; })
    .sort(function(a, b) {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return text_(b.startDate || b.updatedAt).localeCompare(text_(a.startDate || a.updatedAt));
    })
    .map(function(item) { return admin ? item : publicTournament_(item); });
  return { ok: true, tournaments: list };
}

function getTournament_(data) {
  const result = readTournament_(text_(data && data.id), data && data.idToken);
  if (!result.ok || !result.tournament) return result.ok ? { ok: false, msg: 'Campeonato no encontrado.' } : result;
  if (result.tournament.published !== true && !isAdminRequest_(data || {})) {
    return { ok: false, msg: 'Campeonato no publicado.' };
  }
  return { ok: true, tournament: isAdminRequest_(data || {}) ? result.tournament : publicTournament_(result.tournament) };
}

function tournamentSlug_(value) {
  return norm_(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').substring(0, 54);
}

function normalizeTournamentParticipant_(player, index) {
  const name = text_(player && (player.name || player.nombre));
  return {
    id: text_(player && player.id) || ('p_' + Utilities.getUuid().substring(0, 8)),
    name: name,
    email: text_(player && player.email).toLowerCase(),
    phone: text_(player && (player.phone || player.telefono)),
    clubMember: Boolean(player && (player.clubMember === true || player.clubMember === 'true')),
    clubPlayerId: text_(player && player.clubPlayerId),
    category: text_(player && (player.category || player.categoria)),
    city: text_(player && player.city),
    seed: Number(player && player.seed) || index + 1,
    status: text_(player && player.status) || 'active'
  };
}

/**
 * Borrador e inscripciones son decisiones editoriales del administrador.
 * Desde que existe un cuadro, el estado se deriva del avance real y no se
 * puede forzar enviando otro valor desde el navegador.
 */
function resolveTournamentStatus_(payloadStatus, existing) {
  const tournament = existing || {};
  const matches = Array.isArray(tournament.matches) ? tournament.matches : [];
  if (text_(tournament.status) === 'archived') return 'archived';
  if (tournament.champion || matches.some(function(match) {
    return match.roundName === 'Final' && match.status === 'completed';
  })) return 'finished';
  if (matches.some(function(match) {
    return match.status === 'scheduled' || match.status === 'completed';
  })) return 'in_progress';
  if (matches.length) return 'draw';
  return text_(payloadStatus) === 'registration' ? 'registration' : 'draft';
}

function adminSaveTournament_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };
  const payload = data.tournament || {};
  const requestedSize = Number(payload.size) || 8;
  if (TOURNAMENT_SIZES.indexOf(requestedSize) < 0) return { ok: false, msg: 'El cuadro debe ser de 8, 16 o 32 jugadores.' };
  if (!text_(payload.name)) return { ok: false, msg: 'El nombre del campeonato es obligatorio.' };
  const existingResult = payload.id ? readTournament_(text_(payload.id), data.idToken) : { ok: true, tournament: null };
  if (!existingResult.ok) return existingResult;
  const existing = existingResult.tournament || {};
  const now = new Date().toISOString();
  const participants = Array.isArray(payload.participants)
    ? payload.participants.map(normalizeTournamentParticipant_).filter(function(p) { return p.name; })
    : (existing.participants || []);
  if (participants.length > requestedSize) return { ok: false, msg: 'Hay mas inscritos que cupos disponibles.' };
  const id = text_(payload.id) || (tournamentSlug_(payload.name) + '-' + new Date().getTime().toString(36));
  const status = resolveTournamentStatus_(payload.status, existing);
  const tournament = {
    id: id,
    name: text_(payload.name),
    edition: text_(payload.edition),
    tagline: text_(payload.tagline),
    description: text_(payload.description),
    venue: text_(payload.venue),
    surface: text_(payload.surface) || 'Mixta',
    category: text_(payload.category) || 'Todo competidor',
    gender: text_(payload.gender) || 'Abierto',
    startDate: text_(payload.startDate),
    endDate: text_(payload.endDate),
    registrationDeadline: text_(payload.registrationDeadline),
    registrationInfo: text_(payload.registrationInfo),
    rules: text_(payload.rules),
    prize: text_(payload.prize),
    organizer: text_(payload.organizer) || 'UCTenis Club',
    contact: text_(payload.contact),
    accent: text_(payload.accent) || '#d8ff3e',
    size: requestedSize,
    status: status,
    published: payload.published === true || payload.published === 'true',
    featured: payload.featured === true || payload.featured === 'true',
    participants: participants,
    matches: existing.matches || [],
    news: existing.news || [],
    champion: existing.champion || null,
    createdAt: existing.createdAt || now,
    updatedAt: now,
    updatedBy: verifyGoogleIdToken_(data.idToken) || ''
  };
  return writeTournament_(tournament, data.idToken);
}

function seededPositions_(size) {
  let order = [1, 2];
  while (order.length < size) {
    const max = order.length * 2 + 1;
    const next = [];
    order.forEach(function(seed) { next.push(seed, max - seed); });
    order = next;
  }
  return order;
}

function tournamentPlayerSnapshot_(player) {
  if (!player) return null;
  return { id: player.id, name: player.name, email: player.email || '', phone: player.phone || '', seed: player.seed || '' };
}

function buildTournamentBracket_(tournament) {
  const size = Number(tournament.size);
  const players = (tournament.participants || []).filter(function(p) { return p.status !== 'withdrawn'; }).slice();
  players.sort(function(a, b) { return (Number(a.seed) || 999) - (Number(b.seed) || 999) || a.name.localeCompare(b.name); });
  if (players.length < 2) return { ok: false, msg: 'Se necesitan al menos 2 inscritos para generar el cuadro.' };
  const bySeed = {};
  players.forEach(function(player, index) { bySeed[index + 1] = player; });
  const slots = seededPositions_(size).map(function(seed) { return tournamentPlayerSnapshot_(bySeed[seed]); });
  const rounds = Math.log(size) / Math.log(2);
  const matches = [];
  for (let round = 1; round <= rounds; round++) {
    const count = size / Math.pow(2, round);
    for (let index = 1; index <= count; index++) {
      matches.push({
        id: 'R' + round + 'M' + index,
        round: round,
        roundName: round === rounds ? 'Final' : (round === rounds - 1 ? 'Semifinal' : (round === rounds - 2 ? 'Cuartos de final' : 'Ronda de ' + (size / Math.pow(2, round - 1)))),
        position: index,
        player1: round === 1 ? slots[(index - 1) * 2] : null,
        player2: round === 1 ? slots[(index - 1) * 2 + 1] : null,
        winner: null,
        score: [],
        status: 'pending',
        date: '', slot: '', courtId: '', bookingId: '',
        nextMatchId: round < rounds ? ('R' + (round + 1) + 'M' + Math.ceil(index / 2)) : ''
      });
    }
  }
  autoAdvanceTournamentByes_(matches);
  return { ok: true, matches: matches };
}

function setTournamentNextPlayer_(matches, match, winner) {
  if (!match.nextMatchId || !winner) return;
  const next = matches.find(function(item) { return item.id === match.nextMatchId; });
  if (!next) return;
  const side = match.position % 2 === 1 ? 'player1' : 'player2';
  next[side] = tournamentPlayerSnapshot_(winner);
}

function autoAdvanceTournamentByes_(matches) {
  let changed = true;
  while (changed) {
    changed = false;
    matches.forEach(function(match) {
      if (match.status === 'completed' || match.status === 'bye' || match.status === 'void') return;
      const only = match.player1 && !match.player2 ? match.player1 : (!match.player1 && match.player2 ? match.player2 : null);
      if (match.round > 1) {
        const feeders = matches.filter(function(source) { return source.nextMatchId === match.id; });
        const allFeedersSettled = feeders.length === 2 && feeders.every(function(source) { return source.status === 'completed' || source.status === 'bye' || source.status === 'void'; });
        if (!allFeedersSettled) return;
      }
      if (!match.player1 && !match.player2) {
        match.status = 'void';
        changed = true;
        return;
      }
      if (!only) return;
      match.winner = tournamentPlayerSnapshot_(only);
      match.status = 'bye';
      match.scoreLabel = 'BYE';
      setTournamentNextPlayer_(matches, match, only);
      changed = true;
    });
  }
}

function adminGenerateTournamentBracket_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const stored = readTournament_(text_(data.id), data.idToken);
    if (!stored.ok || !stored.tournament) return stored.ok ? { ok: false, msg: 'Campeonato no encontrado.' } : stored;
    if (stored.tournament.matches.length && data.confirmReplace !== true) {
      return { ok: false, needsConfirmation: true, msg: 'El cuadro ya existe. Regenerarlo elimina resultados y horarios actuales.' };
    }
    const bracket = buildTournamentBracket_(stored.tournament);
    if (!bracket.ok) return bracket;
    stored.tournament.matches = bracket.matches;
    stored.tournament.status = 'draw';
    stored.tournament.champion = null;
    stored.tournament.updatedAt = new Date().toISOString();
    return writeTournament_(stored.tournament, data.idToken);
  } finally {
    lock.releaseLock();
  }
}

function parseTournamentSets_(raw) {
  const sets = Array.isArray(raw) ? raw : [];
  return sets.map(function(set) {
    return { a: Number(set.a), b: Number(set.b), tiebreakA: text_(set.tiebreakA), tiebreakB: text_(set.tiebreakB) };
  }).filter(function(set) { return Number.isFinite(set.a) && Number.isFinite(set.b); });
}

function validateTournamentScore_(sets, walkoverWinnerId, player1, player2) {
  if (walkoverWinnerId) {
    if (walkoverWinnerId !== text_(player1 && player1.id) && walkoverWinnerId !== text_(player2 && player2.id)) {
      return { ok: false, msg: 'El ganador por W.O. no pertenece al partido.' };
    }
    return { ok: true, winnerId: walkoverWinnerId, label: 'W.O.' };
  }
  if (sets.length < 2 || sets.length > 3) return { ok: false, msg: 'Ingresa 2 o 3 sets.' };
  let winsA = 0, winsB = 0;
  for (let i = 0; i < sets.length; i++) {
    const a = sets[i].a, b = sets[i].b;
    const regular = (Math.max(a, b) === 6 && Math.abs(a - b) >= 2) ||
      (Math.max(a, b) === 7 && (Math.min(a, b) === 5 || Math.min(a, b) === 6));
    const matchTieBreak = i === 2 && Math.max(a, b) >= 10 && Math.abs(a - b) >= 2;
    if (!regular && !matchTieBreak) return { ok: false, msg: 'El set ' + (i + 1) + ' no tiene un marcador valido.' };
    if (a > b) winsA++; else winsB++;
  }
  if (winsA < 2 && winsB < 2) return { ok: false, msg: 'El partido debe tener un ganador de 2 sets.' };
  if (winsA === winsB) return { ok: false, msg: 'El marcador no define un ganador.' };
  return {
    ok: true,
    winnerId: winsA > winsB ? player1.id : player2.id,
    label: sets.map(function(set) { return set.a + '-' + set.b; }).join(', ')
  };
}

function releaseTournamentBooking_(bookingId, idToken, reason) {
  if (!bookingId) return { ok: true, skipped: true };
  const stored = getBookingDocument_(bookingId, idToken);
  if (!stored.ok) {
    return { ok: false, msg: stored.msg || 'No se pudo leer la reserva ' + bookingId + '.' };
  }
  // Una reserva ya eliminada no debe impedir reintentar un borrado que
  // quedo a medias en una ejecucion anterior.
  if (!stored.booking) return { ok: true, notFound: true };
  const booking = stored.booking;
  booking.status = 'cancelled';
  booking.cancelledAt = new Date().toISOString();
  booking.cancelledBy = reason || 'tournament_reschedule';
  booking.calendarCleanupPending = Boolean(booking.calendarEventId);
  booking.updatedAt = booking.cancelledAt;
  const cancelled = saveBookingDocument_(booking, idToken);
  if (!cancelled.ok) {
    return { ok: false, msg: cancelled.msg || 'No se pudo liberar la reserva ' + bookingId + '.' };
  }
  if (booking.calendarEventId) {
    try {
      const calendar = CalendarApp.getCalendarById(CONFIG.MAIN_CALENDAR_ID);
      const event = calendar && calendar.getEventById(booking.calendarEventId);
      if (event) event.deleteEvent();
      booking.calendarCleanupPending = false;
      const cleaned = saveBookingDocument_(booking, idToken);
      if (!cleaned.ok) console.warn('No se pudo confirmar la limpieza de ' + bookingId + ': ' + cleaned.msg);
    } catch (error) { console.warn('Limpieza de partido reprogramado:', error.message); }
  }
  return { ok: true, bookingId: bookingId };
}

function adminScheduleTournamentMatch_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };
  const dateStr = text_(data.date), slot = text_(data.slot), courtId = text_(data.courtId);
  const isElsewhere = courtId === 'otro';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{1,2}:\d{2}$/.test(slot) || (!isElsewhere && !CONFIG.CALENDARS[courtId])) {
    return { ok: false, msg: 'Fecha, hora o cancha no valida.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const stored = readTournament_(text_(data.id), data.idToken);
    if (!stored.ok || !stored.tournament) return { ok: false, msg: 'Campeonato no encontrado.' };
    const tournament = stored.tournament;
    const match = tournament.matches.find(function(item) { return item.id === text_(data.matchId); });
    if (!match) return { ok: false, msg: 'Partido no encontrado.' };
    if (!match.player1 || !match.player2) return { ok: false, msg: 'El partido aun no tiene ambos jugadores definidos.' };
    const newBookingId = isElsewhere ? '' : bookingDocumentId_(courtId, dateStr, slot);
    let booking = null;
    if (!isElsewhere) {
      const availability = getAvailableSlots_(dateStr, data.idToken, courtId);
      const busyLabels = (availability && availability.busyLabels && availability.busyLabels[courtId]) || {};
      const available = availability.ok && ((Array.isArray(availability.courts[courtId]) && availability.courts[courtId].indexOf(slot) >= 0) || busyLabels[slot] === 'Clases UCTenis');
      const existing = getBookingDocument_(newBookingId, data.idToken);
      const ownsExisting = existing.ok && existing.booking && existing.booking.tournamentId === tournament.id && existing.booking.matchId === match.id;
      if (!available && !ownsExisting) return { ok: false, msg: 'La cancha ya no esta disponible en ese horario.' };
      if (match.bookingId && match.bookingId !== newBookingId) {
        const releasedPrevious = releaseTournamentBooking_(match.bookingId, data.idToken);
        if (!releasedPrevious || !releasedPrevious.ok) {
          return {
            ok: false,
            msg: (releasedPrevious && releasedPrevious.msg) || 'No se pudo liberar la reserva anterior del partido.'
          };
        }
      }
      const now = new Date().toISOString();
      booking = ownsExisting ? existing.booking : {
        id: newBookingId, courtId: courtId, date: dateStr, slot: slot,
        userId: 'tournament:' + tournament.id, email: verifyGoogleIdToken_(data.idToken) || '',
        emailLower: verifyGoogleIdToken_(data.idToken) || '', name: tournament.name,
        userType: 'admin', userTypeLabel: 'Campeonato UCTenis',
        status: 'pending_calendar', calendarEventId: '', syncAttempts: 0,
        createdAt: now, tournamentId: tournament.id, matchId: match.id
      };
      booking.guestEmails = [match.player1.email, match.player2.email].filter(Boolean);
      booking.matchTitle = '[' + getCourtName_(courtId) + '] ' + tournament.name + ': ' + match.player1.name + ' vs ' + match.player2.name;
      booking.updatedAt = now;
      const reserved = saveBookingDocument_(booking, data.idToken);
      if (!reserved.ok) return reserved;
      try {
        const event = findCalendarEventForBooking_(booking) || createBookingCalendarEvent_(booking);
        booking.calendarEventId = event.getId();
        booking.status = 'confirmed';
        booking.calendarSyncedAt = new Date().toISOString();
        booking.updatedAt = booking.calendarSyncedAt;
        booking.syncError = '';
        saveBookingDocument_(booking, data.idToken);
      } catch (error) {
        booking.status = 'calendar_retry';
        booking.syncError = error.message;
        saveBookingDocument_(booking, data.idToken);
      }
    } else if (match.bookingId) {
      const releasedPrevious = releaseTournamentBooking_(match.bookingId, data.idToken);
      if (!releasedPrevious || !releasedPrevious.ok) {
        return {
          ok: false,
          msg: (releasedPrevious && releasedPrevious.msg) || 'No se pudo liberar la reserva anterior del partido.'
        };
      }
    }
    const previous = match.date && match.slot && (match.date !== dateStr || match.slot !== slot || match.courtId !== courtId)
      ? leagueOptionLabel_({ date: match.date, slot: match.slot, courtId: match.courtId || courtId }) : '';
    const unchanged = match.date === dateStr && match.slot === slot && match.courtId === courtId;
    match.date = dateStr; match.slot = slot; match.courtId = courtId; match.bookingId = booking ? booking.id : '';
    match.status = match.status === 'completed' ? 'completed' : 'scheduled';
    tournament.status = tournament.status === 'finished' ? 'finished' : 'in_progress';
    tournament.updatedAt = new Date().toISOString();
    const saved = writeTournament_(tournament, data.idToken);
    if (!saved.ok) return saved;

    // Correo de confirmación con la hora a cada jugador (si se volvió a
    // guardar la misma hora, no se repite el aviso).
    const emails = { sent: [], failed: [], skipped: [] };
    if (!unchanged) {
      const when = leagueOptionLabel_({ date: dateStr, slot: slot, courtId: courtId });
      [{ me: match.player1, rival: match.player2 }, { me: match.player2, rival: match.player1 }].forEach(function(p) {
        const to = text_(p.me.email).toLowerCase();
        if (!to) { emails.skipped.push(text_(p.me.name)); return; }
        const ok = sendLeagueMail_(to,
          (previous ? '🔁 ' + tournament.name + ': cambió la hora de tu partido vs ' : '📅 ' + tournament.name + ': tu partido vs ') + text_(p.rival.name) + ' · ' + when,
          leagueEmailHtml_(previous ? 'Cambió la hora de tu partido' : 'Tu partido quedó agendado', 'Hola <strong>' + escapeHtmlBday_(text_(p.me.name).split(' ')[0]) + '</strong>,', [
            'Tu partido de <strong>' + escapeHtmlBday_(match.roundName || 'campeonato') + '</strong> contra <strong>' + escapeHtmlBday_(p.rival.name) + '</strong> quedó agendado y la cancha reservada:',
            '<span style="display:block;padding:14px;border-radius:12px;background:#fef3c7;color:#78350f;font-size:17px;font-weight:bold;text-align:center;">📅 ' + escapeHtmlBday_(when) + '</span>',
            previous ? 'La hora anterior (<s>' + escapeHtmlBday_(previous) + '</s>) quedó liberada.' : '',
            'También te llega la invitación de Google Calendar. Si no puedes a esa hora, avísale a la organización cuanto antes.'
          ].filter(Boolean), leagueButton_(LEAGUE_SITE_URL + 'campeonato.html?id=' + encodeURIComponent(tournament.id), 'Ver el campeonato', true),
          'Organización · ' + escapeHtmlBday_(tournament.organizer || 'UCTenis Club'), tournament.name));
        (ok ? emails.sent : emails.failed).push(to);
      });
    }
    return { ok: true, tournament: saved.tournament, calendarPending: Boolean(booking && booking.status !== 'confirmed'), emails: emails };
  } finally {
    lock.releaseLock();
  }
}

function tournamentNewsForResult_(tournament, match, winner, scoreLabel) {
  const isFinal = match.roundName === 'Final';
  return {
    id: 'news_' + new Date().getTime().toString(36),
    type: isFinal ? 'champion' : 'result',
    title: isFinal ? winner.name + ' es campeon/a de ' + tournament.name : winner.name + ' avanza a la siguiente ronda',
    summary: match.player1.name + ' vs ' + match.player2.name + ' termino ' + scoreLabel + '.',
    matchId: match.id,
    publishedAt: new Date().toISOString()
  };
}

function adminRecordTournamentMatch_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const stored = readTournament_(text_(data.id), data.idToken);
    if (!stored.ok || !stored.tournament) return { ok: false, msg: 'Campeonato no encontrado.' };
    const tournament = stored.tournament;
    const match = tournament.matches.find(function(item) { return item.id === text_(data.matchId); });
    if (!match || !match.player1 || !match.player2) return { ok: false, msg: 'Partido incompleto o no encontrado.' };
    const sets = parseTournamentSets_(data.sets);
    const score = validateTournamentScore_(sets, text_(data.walkoverWinnerId), match.player1, match.player2);
    if (!score.ok) return score;
    const winner = score.winnerId === match.player1.id ? match.player1 : match.player2;
    match.score = sets;
    match.scoreLabel = score.label;
    match.winner = tournamentPlayerSnapshot_(winner);
    match.status = 'completed';
    match.completedAt = new Date().toISOString();
    match.recordedBy = verifyGoogleIdToken_(data.idToken) || '';
    setTournamentNextPlayer_(tournament.matches, match, winner);
    autoAdvanceTournamentByes_(tournament.matches);
    if (match.roundName === 'Final') {
      tournament.champion = tournamentPlayerSnapshot_(winner);
      tournament.status = 'finished';
    } else if (tournament.status === 'draw') {
      tournament.status = 'in_progress';
    }
    tournament.news = [tournamentNewsForResult_(tournament, match, winner, score.label)].concat(tournament.news || []).slice(0, 40);
    tournament.updatedAt = new Date().toISOString();
    return writeTournament_(tournament, data.idToken);
  } finally {
    lock.releaseLock();
  }
}

function adminDeleteTournament_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };
  const stored = readTournament_(text_(data.id), data.idToken);
  if (!stored.ok || !stored.tournament) return { ok: false, msg: 'Campeonato no encontrado.' };
  stored.tournament.status = 'archived';
  stored.tournament.published = false;
  stored.tournament.featured = false;
  stored.tournament.updatedAt = new Date().toISOString();
  return writeTournament_(stored.tournament, data.idToken);
}

/**
 * Borra el documento del campeonato de Firestore de forma permanente
 * (a diferencia de adminDeleteTournament, que solo lo archiva/oculta).
 * Antes de borrar el campeonato, libera la reserva de cancha de cada
 * partido que ya tenia horario asignado (booking cancelado en Firestore +
 * su evento borrado de Calendar) -- si no, esas canchas quedaban bloqueadas
 * para siempre aunque el campeonato ya no existiera.
 */
function adminPermanentlyDeleteTournament_(data) {
  if (!isAdminRequest_(data)) return { ok: false, msg: 'Acceso reservado al administrador.' };
  const id = text_(data.id);
  if (!id) return { ok: false, msg: 'Falta el ID del campeonato.' };

  // Se serializa con la programacion de partidos. Sin este lock, un admin
  // podia asignar una cancha entre la lectura del campeonato y su DELETE,
  // dejando una reserva activa cuyo campeonato ya no existia.
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const stored = readTournament_(id, data.idToken);
    if (!stored.ok) return stored;

    const bookingIds = [];
    const seenBookingIds = {};
    if (stored.tournament) {
      (stored.tournament.matches || []).forEach(function(match) {
        const bookingId = text_(match.bookingId);
        if (bookingId && !seenBookingIds[bookingId]) {
          seenBookingIds[bookingId] = true;
          bookingIds.push(bookingId);
        }
      });
    }

    const releaseErrors = [];
    bookingIds.forEach(function(bookingId) {
      const released = releaseTournamentBooking_(bookingId, data.idToken, 'tournament_deleted');
      if (!released || !released.ok) {
        releaseErrors.push((released && released.msg) || ('No se pudo liberar la reserva ' + bookingId + '.'));
      }
    });
    // Fallar cerrado: conservar el campeonato permite reintentar y evita
    // perder la unica referencia a una reserva que aun bloquea una cancha.
    if (releaseErrors.length) {
      return {
        ok: false,
        msg: 'No se elimino el campeonato porque no se pudieron liberar todas sus canchas: ' + releaseErrors.join(' | '),
        released: bookingIds.length - releaseErrors.length,
        failed: releaseErrors.length
      };
    }

    const response = UrlFetchApp.fetch(tournamentFirestoreUrl_(id), bookingFetchOptions_('delete', undefined, data.idToken));
    const code = response.getResponseCode();
    if (code !== 200 && code !== 404) {
      return { ok: false, msg: 'No se pudo eliminar el campeonato (' + code + '): ' + response.getContentText().substring(0, 180) };
    }
    return { ok: true, deletedId: id };
  } catch (error) {
    return { ok: false, msg: 'No se pudo eliminar el campeonato: ' + error.message };
  } finally {
    lock.releaseLock();
  }
}


// =======================================================
// 🎾 LIGA — PROPUESTAS DE HORARIO Y AVISOS AUTOMÁTICOS
// =======================================================
// Un jugador propone hasta 3 horarios (cancha libre dentro del plazo de la
// fecha) y su rival elige uno con un clic desde el correo: al aceptar se
// reserva la cancha y el partido queda confirmado para ambos. Además, el
// trigger diario avisa cuando abre cada fecha, recuerda los partidos sin
// agendar (día 5 y últimas 48 h) y manda a la comisión los pendientes.
//
// Los avisos calculan el fixture con liga.js, cuya copia va al final de este
// archivo (node sync_liga_backend.js la actualiza).

const LEAGUE_PROPOSALS_COLLECTION = 'league_proposals';
const LEAGUE_SITE_URL = 'https://uctenis.github.io/reservas-canchas/';
const LEAGUE_MAX_OPTIONS = 3;

function leagueProposalUrl_(id) {
  return 'https://firestore.googleapis.com/v1/projects/'
    + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents/' + LEAGUE_PROPOSALS_COLLECTION
    + (id ? '/' + encodeURIComponent(id) : '')
    + '?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
}

function saveLeagueProposal_(proposal) {
  const fields = {};
  Object.keys(proposal).forEach(function(k) { fields[k] = jsToFirestoreValue_(proposal[k]); });
  const response = UrlFetchApp.fetch(leagueProposalUrl_(proposal.id), bookingFetchOptions_('patch', { fields: fields }));
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) return { ok: false, msg: 'No se pudo guardar la propuesta (' + code + ').' };
  return { ok: true };
}

function readLeagueProposal_(id) {
  const response = UrlFetchApp.fetch(leagueProposalUrl_(id), bookingFetchOptions_('get'));
  if (response.getResponseCode() === 404) return null;
  if (response.getResponseCode() !== 200) throw new Error('No se pudo leer la propuesta.');
  const doc = JSON.parse(response.getContentText());
  return firestoreValueToJs_({ mapValue: { fields: doc.fields || {} } }) || null;
}

/** Propuestas pendientes; con `email`, solo las que involucran a ese jugador. */
function listPendingLeagueProposals_(email) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents:runQuery?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
  const query = { structuredQuery: { from: [{ collectionId: LEAGUE_PROPOSALS_COLLECTION }],
    where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'pendiente' } } } } };
  const response = UrlFetchApp.fetch(url, bookingFetchOptions_('post', query));
  if (response.getResponseCode() !== 200) throw new Error('No se pudieron leer las propuestas.');
  const needle = text_(email).toLowerCase();
  return (JSON.parse(response.getContentText()) || [])
    .filter(function(row) { return row.document; })
    .map(function(row) { return firestoreValueToJs_({ mapValue: { fields: row.document.fields || {} } }) || {}; })
    .filter(function(p) { return !needle || p.fromEmail === needle || p.toEmail === needle; });
}

function leagueOptionLabel_(option) {
  const parts = text_(option.date).split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const days = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  return days[d.getDay()] + ' ' + d.getDate() + ' ' + months[d.getMonth()] + ' · ' + option.slot + ' · ' + getCourtName_(option.courtId);
}

function leagueDateLabel_(iso) {
  const parts = text_(iso).split('-').map(Number);
  if (parts.length !== 3) return text_(iso);
  const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return parts[2] + ' de ' + months[parts[1] - 1];
}

/** Enlace de WhatsApp a un teléfono chileno (acepta 9XXXXXXXX, +569…, etc.). */
function leagueWhatsAppUrl_(phone, message) {
  let digits = text_(phone).replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length === 8) digits = '569' + digits;
  else if (digits.length === 9 && digits.charAt(0) === '9') digits = '56' + digits;
  if (digits.length < 10) return '';
  return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message || '');
}

function leaguePlayerPhone_(email) {
  try {
    const found = findFirebasePlayerByEmail_(email, true);
    return found && found.player ? text_(found.player.telefono) : '';
  } catch (e) { return ''; }
}

/** Carcasa común de los correos de la liga (ámbar, como la página). */
function leagueEmailHtml_(headline, greeting, paragraphs, buttonsHtml, footnote, kicker) {
  return [
    '<div style="background:#f4f1e8;padding:22px 10px;font-family:Arial,Helvetica,sans-serif;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 6px 24px rgba(10,23,18,.12);">',
    '<div style="background:linear-gradient(135deg,#78350f,#0a1712);padding:26px 24px;text-align:center;">',
    '<p style="color:#fbbf24;margin:0;font-size:12px;font-weight:bold;letter-spacing:1.6px;text-transform:uppercase;">' + escapeHtmlBday_(kicker || 'Campeonato de Liga UCTenis') + '</p>',
    '<h1 style="color:#ffffff;margin:10px 0 0;font-size:22px;line-height:1.3;">' + headline + '</h1>',
    '</div>',
    '<div style="padding:24px 26px 10px;">',
    greeting ? '<p style="margin:0 0 14px;font-size:16px;color:#0a1712;">' + greeting + '</p>' : '',
    paragraphs.map(function(p) { return '<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#33443b;">' + p + '</p>'; }).join(''),
    buttonsHtml || '',
    '</div>',
    '<div style="background:#f4f1e8;padding:14px 24px;text-align:center;">',
    '<p style="margin:0;color:#6b7c73;font-size:12px;">' + (footnote || 'Comisión organizadora · UCTenis Club') + '</p>',
    '</div></div></div>'
  ].join('');
}

function leagueButton_(href, label, primary) {
  return '<a href="' + href + '" style="display:block;margin:0 0 10px;padding:13px 18px;border-radius:10px;text-align:center;text-decoration:none;font-weight:bold;font-size:15px;'
    + (primary ? 'background:#f59e0b;color:#0a1712;' : 'background:#ffffff;color:#0a1712;border:2px solid #f59e0b;') + '">' + label + '</a>';
}

function leagueWhatsAppButton_(url, name) {
  return url ? '<a href="' + url + '" style="display:block;margin:0 0 10px;padding:12px 18px;border-radius:10px;text-align:center;text-decoration:none;font-weight:bold;font-size:14px;background:#25d366;color:#ffffff;">💬 Escribirle a ' + escapeHtmlBday_(name) + ' por WhatsApp</a>' : '';
}

function sendLeagueMail_(to, subject, html) {
  if (!to) return false;
  try {
    MailApp.sendEmail({ to: to, subject: subject, htmlBody: html, name: 'UCTenis Liga', replyTo: (CONFIG.ADMINS.emails || [])[0] || '' });
    return true;
  } catch (e) {
    console.warn('Correo de liga a ' + to + ' falló:', e.message);
    return false;
  }
}

/**
 * Jugador propone horarios a su rival de la fecha.
 * data: { idToken, fromId, toId, toEmail, toNombre, fromNombre, genero, fecha (n° de fecha), plazo (yyyy-MM-dd), options: [{date, slot, courtId}], nota }
 */
function leagueProposeSlots_(data) {
  const fromEmail = verifyGoogleIdToken_(data && data.idToken);
  if (!fromEmail) return { ok: false, msg: 'Tu sesión de Google venció. Vuelve a ingresar.' };
  if (!isLeagueEnrolledEmail_(fromEmail)) return { ok: false, msg: 'Solo los inscritos en la liga pueden proponer horarios.' };
  const toEmail = text_(data.toEmail).toLowerCase();
  if (!toEmail || toEmail === fromEmail) return { ok: false, msg: 'Rival no válido.' };

  const today = Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd');
  const limit = Utilities.formatDate(new Date(Date.now() + LEAGUE_MAX_ADVANCE_DAYS * 86400000), 'America/Santiago', 'yyyy-MM-dd');
  const plazo = text_(data.plazo);
  const raw = Array.isArray(data.options) ? data.options.slice(0, LEAGUE_MAX_OPTIONS) : [];
  const options = [];
  for (let i = 0; i < raw.length; i++) {
    const o = { date: text_(raw[i].date), slot: text_(raw[i].slot), courtId: text_(raw[i].courtId) || 'otro' };
    const isElsewhere = o.courtId === 'otro';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date) || !/^\d{1,2}:\d{2}$/.test(o.slot) || (!isElsewhere && !CONFIG.CALENDARS[o.courtId])) {
      return { ok: false, msg: 'Uno de los horarios no es válido.' };
    }
    if (o.date < today || o.date > limit) {
      return { ok: false, msg: 'El ' + leagueOptionLabel_(o) + ' queda fuera del rango de reserva disponible.' };
    }
    if (!isElsewhere) {
      const free = getAvailableSlots_(o.date, data.idToken, o.courtId);
      if (!free.ok || !Array.isArray(free.courts[o.courtId]) || free.courts[o.courtId].indexOf(o.slot) < 0) {
        return { ok: false, msg: 'El ' + leagueOptionLabel_(o) + ' ya no está libre. Elige otro.' };
      }
    }
    options.push(o);
  }
  if (!options.length) return { ok: false, msg: 'Elige al menos un horario.' };

  // Una propuesta nueva entre los mismos dos reemplaza a las anteriores
  // (también la contrapropuesta de quien respondió "ninguna me sirve").
  try {
    listPendingLeagueProposals_(fromEmail).forEach(function(p) {
      if ((p.fromEmail === fromEmail && p.toEmail === toEmail) || (p.fromEmail === toEmail && p.toEmail === fromEmail)) {
        p.status = 'reemplazada';
        p.respondedAt = new Date().toISOString();
        saveLeagueProposal_(p);
      }
    });
  } catch (e) { console.warn('No se pudieron cerrar propuestas anteriores:', e.message); }

  const now = new Date().toISOString();
  const proposal = {
    id: 'prop_' + Utilities.getUuid().replace(/-/g, '').substring(0, 16),
    temporada: text_(data.temporada) || '2026',
    fecha: Number(data.fecha) || 0,
    plazo: plazo,
    genero: text_(data.genero),
    fromId: text_(data.fromId), fromEmail: fromEmail, fromNombre: text_(data.fromNombre) || fromEmail,
    toId: text_(data.toId), toEmail: toEmail, toNombre: text_(data.toNombre) || toEmail,
    options: options,
    nota: text_(data.nota).substring(0, 240),
    status: 'pendiente',
    createdAt: now
  };
  const saved = saveLeagueProposal_(proposal);
  if (!saved.ok) return saved;

  const first = escapeHtmlBday_(text_(proposal.toNombre).split(' ')[0]);
  const fromName = escapeHtmlBday_(proposal.fromNombre);
  const buttons = options.map(function(o, i) {
    return leagueButton_(LEAGUE_SITE_URL + 'liga.html?propuesta=' + proposal.id + '&opcion=' + (i + 1), '✅ ' + leagueOptionLabel_(o), i === 0);
  }).join('')
    + leagueButton_(LEAGUE_SITE_URL + 'liga.html?propuesta=' + proposal.id + '&opcion=0', 'Ninguna me sirve · proponer otros horarios', false)
    + leagueWhatsAppButton_(leagueWhatsAppUrl_(leaguePlayerPhone_(fromEmail), 'Hola ' + text_(proposal.fromNombre).split(' ')[0] + ', vi tu propuesta para nuestro partido de liga 🎾'), text_(proposal.fromNombre).split(' ')[0]);
  const html = leagueEmailHtml_(
    fromName + ' te propone horarios' + (proposal.fecha ? ' para la Fecha ' + proposal.fecha : ''),
    'Hola <strong>' + first + '</strong>,',
    [
      '<strong>' + fromName + '</strong> eligió ' + (options.length === 1 ? 'un horario' : options.length + ' horarios') + ' con cancha libre para su partido' + (proposal.plazo ? ' (plazo: <strong>' + leagueDateLabel_(proposal.plazo) + '</strong>)' : '') + '. Toca el que te acomode: se reserva la cancha y el partido queda confirmado para los dos.',
      proposal.nota ? '<em style="color:#78350f;">“' + escapeHtmlBday_(proposal.nota) + '”</em>' : ''
    ].filter(Boolean),
    buttons,
    'Si alguien toma la cancha antes, te pediremos elegir otro horario.'
  );
  sendLeagueMail_(toEmail, '🎾 Liga: ' + proposal.fromNombre + ' te propone ' + (options.length === 1 ? 'un horario' : options.length + ' horarios'), html);
  return { ok: true, proposal: proposal };
}

/** Propuestas pendientes del jugador (enviadas y recibidas). */
function leagueMyProposals_(data) {
  const email = verifyGoogleIdToken_(data && data.idToken);
  if (!email) return { ok: false, msg: 'Tu sesión de Google venció.' };
  try {
    const today = Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd');
    const list = listPendingLeagueProposals_(email).map(function(p) {
      p.options = (p.options || []).filter(function(o) { return o.date >= today; });
      return p;
    }).filter(function(p) { return p.options.length; });
    return { ok: true, email: email, proposals: list };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

function leagueGetProposal_(data) {
  const email = verifyGoogleIdToken_(data && data.idToken);
  if (!email) return { ok: false, msg: 'Tu sesión de Google venció.' };
  try {
    const p = readLeagueProposal_(text_(data.id));
    if (!p) return { ok: false, msg: 'La propuesta ya no existe.' };
    if (p.fromEmail !== email && p.toEmail !== email && !isLeagueAdminRequest_(data.idToken)) return { ok: false, msg: 'Esta propuesta no es tuya.' };
    return { ok: true, email: email, proposal: p };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

/**
 * El rival elige una opción: se reserva la cancha a su nombre (con la
 * anticipación extendida de liga), se registra el partido ya aceptado,
 * se agregan ambos a la cita de Calendar y se avisa a los dos.
 */
function leagueAcceptProposal_(data) {
  const email = verifyGoogleIdToken_(data && data.idToken);
  if (!email) return { ok: false, msg: 'Tu sesión de Google venció. Vuelve a ingresar.' };
  let proposal;
  try { proposal = readLeagueProposal_(text_(data.id)); } catch (e) { return { ok: false, msg: e.message }; }
  if (!proposal) return { ok: false, msg: 'La propuesta ya no existe.' };
  if (proposal.toEmail !== email) return { ok: false, msg: 'Solo ' + proposal.toNombre + ' puede aceptar esta propuesta.' };
  if (proposal.status !== 'pendiente') {
    return { ok: false, msg: proposal.status === 'aceptada' ? 'Esta propuesta ya fue aceptada.' : 'Esta propuesta fue reemplazada por una más nueva. Revisa la liga.' };
  }
  const option = (proposal.options || [])[Number(data.opcion) - 1];
  if (!option) return { ok: false, msg: 'Opción no válida.' };
  const isElsewhere = !option.courtId || option.courtId === 'otro';
  let booking = { ok: true, booking: null };
  if (!isElsewhere) {
    booking = createBooking_({
      idToken: data.idToken, email: email, name: proposal.toNombre, userId: proposal.toId,
      date: option.date, slot: option.slot, courtId: option.courtId, motivo: 'liga'
    });
    if (!booking.ok) return { ok: false, msg: booking.msg || 'No se pudo reservar la cancha.', slotTaken: true };
  }

  const now = new Date().toISOString();
  const courtName = getCourtName_(option.courtId);
  const challenge = normalizeChallengeCompletion_({
    id: 'chal-' + Date.now(),
    retadorId: proposal.fromId, retadorNombre: proposal.fromNombre, retadorEmail: proposal.fromEmail,
    retadoId: proposal.toId, retadoNombre: proposal.toNombre, retadoEmail: proposal.toEmail,
    genero: proposal.genero, fecha: option.date, cancha: courtName, status: 'aceptado',
    marcador: '', ganadorId: '', creado: now, actualizado: now,
    slot: option.slot, courtId: option.courtId, eventId: '', bookingId: (booking.booking && booking.booking.id) || '',
    tipo: 'liga', fechaResultado: '', resultadoIngresadoPor: '', resultadoIngresadoPorEmail: '',
    fechaConfirmacion: '', confirmadoPor: '', resultadoReclamado: false, reclamoResultado: '',
    fechaReclamo: '', reclamadoPor: '', rankingAplicado: ''
  });
  let sheetSaved = false;
  try {
    getChallengesSheet_().appendRow(challengeToRow_(challenge));
    sheetSaved = true;
  } catch (sheetErr) {
    console.warn('leagueAcceptProposal_ sheet write skipped:', sheetErr.message);
  }

  const invite = createChallengeCalendarInvite_({
    challengeId: challenge.id, retadorNombre: challenge.retadorNombre, retadorEmail: challenge.retadorEmail,
    retadoNombre: challenge.retadoNombre, retadoEmail: challenge.retadoEmail,
    fecha: option.date, fechaLabel: leagueOptionLabel_(option), slot: option.slot, cancha: courtName,
    courtId: option.courtId, bookingId: challenge.bookingId, tipo: 'liga'
  });

  const savedFs = saveChallengeToFirestore_(challenge, {
    courtLabel: courtName,
    ligaTemporada: text_(proposal.temporada),
    ligaFecha: Number(proposal.fecha) || 0,
    propuestaId: proposal.id
  });
  if (!sheetSaved && !savedFs.ok) {
    return { ok: false, msg: 'No se pudo registrar el partido de liga: ' + (savedFs.msg || 'error de almacenamiento') };
  }
  const mirror = savedFs.challenge;

  proposal.status = 'aceptada';
  proposal.respondedAt = now;
  proposal.chosen = Number(data.opcion);
  proposal.challengeId = challenge.id;
  saveLeagueProposal_(proposal);

  const when = leagueOptionLabel_(option);
  [{ to: proposal.fromEmail, me: proposal.fromNombre, rival: proposal.toNombre },
   { to: proposal.toEmail, me: proposal.toNombre, rival: proposal.fromNombre }].forEach(function(p) {
    sendLeagueMail_(p.to, '✅ Liga confirmada: ' + proposal.fromNombre + ' vs ' + proposal.toNombre + ' · ' + when,
      leagueEmailHtml_('¡Partido confirmado!', 'Hola <strong>' + escapeHtmlBday_(text_(p.me).split(' ')[0]) + '</strong>,', [
        'Tu partido' + (proposal.fecha ? ' de la <strong>Fecha ' + proposal.fecha + '</strong>' : '') + ' contra <strong>' + escapeHtmlBday_(p.rival) + '</strong> quedó agendado y la cancha reservada:',
        '<span style="display:block;padding:14px;border-radius:12px;background:#fef3c7;color:#78350f;font-size:17px;font-weight:bold;text-align:center;">📅 ' + escapeHtmlBday_(when) + '</span>',
        'Lleven pelotas en buen estado. Al terminar, registren el resultado en la página de la liga.'
      ], leagueButton_(LEAGUE_SITE_URL + 'liga.html', 'Ver mi liga', true)));
  });

  return { ok: true, challenge: mirror, calendar: invite };
}

/**
 * La comisión agenda directamente un partido de liga entre dos socios, sin
 * esperar a que se pongan de acuerdo en la página: reserva la cancha, deja
 * el partido aceptado, invita a ambos en Calendar y les avisa por correo.
 * Si ya había una invitación o un partido agendado entre ellos, se
 * reprograma ese mismo (y se libera la cancha anterior).
 * data: { idToken, playerA: {id, nombre, email}, playerB, date, slot,
 *         courtId, genero, temporada, ligaFecha }
 */
function leagueAdminSchedule_(data) {
  if (!isLeagueAdminRequest_(data && data.idToken)) return { ok: false, msg: 'Solo la comisión organizadora puede agendar partidos de otros.' };
  const adminEmail = verifyGoogleIdToken_(data.idToken);
  const ref = function(p) { return { id: text_(p && p.id), nombre: text_(p && p.nombre), email: text_(p && p.email).toLowerCase() }; };
  const A = ref(data.playerA), B = ref(data.playerB);
  if (!A.email || !B.email || isSamePlayerReference_(A, B)) return { ok: false, msg: 'Jugadores no válidos.' };
  const dateStr = text_(data.date), slot = text_(data.slot), courtId = text_(data.courtId) || 'otro';
  const isElsewhere = courtId === 'otro';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{1,2}:\d{2}$/.test(slot) || (!isElsewhere && !CONFIG.CALENDARS[courtId])) {
    return { ok: false, msg: 'Fecha, hora o cancha no válida.' };
  }
  if (makeLocalDate_(dateStr, slot).getTime() <= Date.now()) return { ok: false, msg: 'Ese horario ya pasó.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const bookingId = isElsewhere ? '' : bookingDocumentId_(courtId, dateStr, slot);
    if (!isElsewhere) {
      const free = getAvailableSlots_(dateStr, data.idToken, courtId);
      const busyLabels = (free && free.busyLabels && free.busyLabels[courtId]) || {};
      const isFreeOrClass = free.ok && ((Array.isArray(free.courts[courtId]) && free.courts[courtId].indexOf(slot) >= 0) || busyLabels[slot] === 'Clases UCTenis');
      if (!isFreeOrClass) {
        return { ok: false, msg: 'Ese horario ya no está libre. Elige otro.', slotTaken: true };
      }
      const current = getBookingDocument_(bookingId, data.idToken);
      if (!current.ok) return { ok: false, msg: current.msg || 'No se pudo comprobar la reserva.' };
      if (current.booking && isActiveBookingStatus_(current.booking.status)) {
        return { ok: false, msg: 'Ese horario acaba de ser reservado. Elige otro.', slotTaken: true };
      }
    }

    // Invitación o partido agendado que ya existía entre ambos (planilla y Firestore).
    let sheet = null;
    const sheetRowById = {};
    try {
      sheet = getChallengesSheet_({ readOnly: true });
      if (sheet) {
        const sheetValues = sheet.getDataRange().getValues();
        for (let i = 1; i < sheetValues.length; i++) {
          const rowId = text_(sheetValues[i][0]);
          if (rowId) sheetRowById[rowId] = i + 1;
        }
      }
    } catch (e) {
      console.warn('leagueAdminSchedule_ sheet read skipped:', e.message);
    }
    const allChallenges = loadAllChallengesMerged_();
    let existing = null;
    for (let i = 0; i < allChallenges.length; i++) {
      const c = allChallenges[i];
      if (!c.id || text_(c.tipo) !== 'liga' || ['pendiente', 'aceptado'].indexOf(c.status) < 0) continue;
      const involves = (challengePlayerMatchesRole_(c, 'retador', A) && challengePlayerMatchesRole_(c, 'retado', B)) ||
        (challengePlayerMatchesRole_(c, 'retador', B) && challengePlayerMatchesRole_(c, 'retado', A));
      if (involves) { existing = { rowNumber: sheetRowById[c.id] || 0, challenge: c }; break; }
    }

    const now = new Date().toISOString();
    const courtName = getCourtName_(courtId);
    let booking = null;
    if (!isElsewhere) {
      booking = {
        id: bookingId, courtId: courtId, date: dateStr, slot: slot,
        userId: A.id, email: A.email, emailLower: A.email,
        name: A.nombre + ' vs ' + B.nombre, userType: 'socio', userTypeLabel: 'Liga UCTenis (agendado por la comisión)',
        status: 'pending_calendar', calendarEventId: '', syncAttempts: 0,
        lastSyncAttemptAt: '', lastSuccessfulSyncAt: '', syncAlertedAt: '',
        guestEmails: [A.email, B.email], matchType: 'liga',
        matchTitle: '[' + courtName + '] Partido de liga UCTenis: ' + A.nombre + ' vs ' + B.nombre,
        createdAt: now, updatedAt: now, createdBy: adminEmail
      };
      const reserved = saveBookingDocument_(booking, data.idToken);
      if (!reserved.ok) return { ok: false, msg: 'No se pudo reservar la cancha. ' + reserved.msg };
      try {
        const event = createBookingCalendarEvent_(booking);
        booking.calendarEventId = event.getId();
        booking.status = 'confirmed';
        booking.calendarSyncedAt = new Date().toISOString();
        booking.lastSuccessfulSyncAt = booking.calendarSyncedAt;
      } catch (e) {
        booking.status = 'calendar_retry';
        booking.syncError = e.message;
      }
    }

    let challenge;
    let sheetSaved = false;
    const patch = { fecha: dateStr, slot: slot, courtId: courtId, cancha: courtName, bookingId: bookingId, status: 'aceptado', actualizado: now };
    if (existing) {
      const old = existing.challenge;
      if (old.bookingId && old.bookingId !== bookingId) {
        try { releaseChallengeBooking_(old.bookingId, old.courtId); } catch (e) { console.warn('Liberar cancha anterior del partido de liga:', e.message); }
      }
      if (sheet && existing.rowNumber) {
        try {
          setChallengeRowPatch_(sheet, existing.rowNumber, { status: 'aceptado', actualizado: now });
          sheet.getRange(existing.rowNumber, 9, 1, 2).setValues([[dateStr, courtName]]);
          sheet.getRange(existing.rowNumber, 16, 1, 2).setValues([[slot, courtId]]);
          sheet.getRange(existing.rowNumber, 19).setValue(bookingId);
          sheetSaved = true;
        } catch (sheetErr) {
          console.warn('leagueAdminSchedule_ sheet update skipped:', sheetErr.message);
        }
      }
      challenge = Object.assign({}, old, patch);
    } else {
      challenge = normalizeChallengeCompletion_(Object.assign({
        id: 'chal-' + Date.now(),
        retadorId: A.id, retadorNombre: A.nombre, retadorEmail: A.email,
        retadoId: B.id, retadoNombre: B.nombre, retadoEmail: B.email,
        genero: text_(data.genero), marcador: '', ganadorId: '', creado: now,
        eventId: '', tipo: 'liga', fechaResultado: '', resultadoIngresadoPor: '', resultadoIngresadoPorEmail: '',
        fechaConfirmacion: '', confirmadoPor: '', resultadoReclamado: false, reclamoResultado: '',
        fechaReclamo: '', reclamadoPor: '', rankingAplicado: ''
      }, patch));
      try {
        getChallengesSheet_().appendRow(challengeToRow_(challenge));
        sheetSaved = true;
      } catch (sheetErr) {
        console.warn('leagueAdminSchedule_ sheet append skipped:', sheetErr.message);
      }
    }
    if (booking) {
      booking.challengeId = challenge.id;
      booking.updatedAt = new Date().toISOString();
      saveBookingDocument_(booking, data.idToken);
    } else {
      try {
        createChallengeCalendarInvite_({
          challengeId: challenge.id, retadorNombre: A.nombre, retadorEmail: A.email,
          retadoNombre: B.nombre, retadoEmail: B.email, fecha: dateStr,
          fechaLabel: leagueOptionLabel_({ date: dateStr, slot: slot, courtId: courtId }),
          slot: slot, cancha: courtName, courtId: courtId, bookingId: '', tipo: 'liga'
        });
      } catch (e) { console.warn('Invitación Calendar fuera del club:', e.message); }
    }

    // Las propuestas de horario pendientes entre ambos quedan sin efecto.
    try {
      listPendingLeagueProposals_(A.email).forEach(function(p) {
        if ((p.fromEmail === A.email && p.toEmail === B.email) || (p.fromEmail === B.email && p.toEmail === A.email)) {
          p.status = 'reemplazada';
          p.respondedAt = now;
          saveLeagueProposal_(p);
        }
      });
    } catch (e) { console.warn('No se pudieron cerrar las propuestas pendientes:', e.message); }

    const fechaNum = Number(data.ligaFecha) || 0;
    const savedFs = saveChallengeToFirestore_(challenge, {
      courtLabel: courtName,
      ligaTemporada: text_(data.temporada),
      ligaFecha: fechaNum,
      agendadoPor: adminEmail
    });
    if (!sheetSaved && !savedFs.ok) {
      return { ok: false, msg: 'No se pudo guardar el partido de liga: ' + (savedFs.msg || 'error de almacenamiento') };
    }
    const mirror = savedFs.challenge;

    // Correo de confirmación con la hora a cada jugador (y copia a quien
    // agendó). Si se cambió la hora de un partido ya agendado, se dice cuál
    // era la anterior para que nadie llegue al horario viejo.
    const when = leagueOptionLabel_({ date: dateStr, slot: slot, courtId: courtId });
    const old = existing && existing.challenge;
    const previous = old && old.fecha && old.slot && (old.fecha !== dateStr || old.slot !== slot || old.courtId !== courtId)
      ? leagueOptionLabel_({ date: old.fecha, slot: old.slot, courtId: old.courtId || courtId }) : '';
    const whenBox = '<span style="display:block;padding:14px;border-radius:12px;background:#fef3c7;color:#78350f;font-size:17px;font-weight:bold;text-align:center;">📅 ' + escapeHtmlBday_(when) + '</span>';
    const emails = { sent: [], failed: [] };
    [{ me: A, rival: B }, { me: B, rival: A }].forEach(function(p) {
      const ok = sendLeagueMail_(p.me.email,
        (previous ? '🔁 Liga: cambió la hora de tu partido vs ' : '📅 Liga: partido confirmado vs ') + p.rival.nombre + ' · ' + when,
        leagueEmailHtml_(previous ? 'Cambió la hora de tu partido' : 'Tu partido quedó agendado', 'Hola <strong>' + escapeHtmlBday_(text_(p.me.nombre).split(' ')[0]) + '</strong>,', [
          'La comisión organizadora ' + (previous ? 'reagendó' : 'agendó') + ' tu partido' + (fechaNum ? ' de la <strong>Fecha ' + fechaNum + '</strong>' : '') + ' contra <strong>' + escapeHtmlBday_(p.rival.nombre) + '</strong>. La cancha ya está reservada y el partido queda <strong>confirmado</strong>:',
          whenBox,
          previous ? 'La hora anterior (<s>' + escapeHtmlBday_(previous) + '</s>) quedó liberada.' : '',
          'También te llega la invitación de Google Calendar y un recordatorio el día antes. Si no puedes a esa hora, avísale a la comisión cuanto antes. Al terminar, anoten el resultado en la página de la liga.'
        ].filter(Boolean), leagueButton_(LEAGUE_SITE_URL + 'liga.html', 'Ver mi liga', true)));
      (ok ? emails.sent : emails.failed).push(p.me.email);
    });
    if (adminEmail && adminEmail !== A.email && adminEmail !== B.email) {
      sendLeagueMail_(adminEmail, '✅ Agendaste ' + A.nombre + ' vs ' + B.nombre + ' · ' + when,
        leagueEmailHtml_('Partido agendado', '', [
          'Quedó agendado el partido de liga <strong>' + escapeHtmlBday_(A.nombre) + ' vs ' + escapeHtmlBday_(B.nombre) + '</strong>' + (fechaNum ? ' (Fecha ' + fechaNum + ')' : '') + ':',
          whenBox,
          emails.failed.length
            ? '⚠️ No se pudo enviar el correo a: ' + escapeHtmlBday_(emails.failed.join(', ')) + '. Avísales por otra vía.'
            : 'Ambos jugadores recibieron el correo de confirmación con la hora.'
        ], leagueButton_(LEAGUE_SITE_URL + 'liga.html', 'Ver el fixture', true)));
    }

    return { ok: true, challenge: mirror, calendarPending: Boolean(booking && booking.status !== 'confirmed'), emails: emails, rescheduled: Boolean(previous) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Un administrador cancela cualquier hora tomada (reserva normal, desafío,
 * amistoso o partido de liga). La comisión de la liga puede cancelar solo
 * horas de partidos de liga. Se libera la cancha, se borra la cita de
 * Calendar, el partido asociado (si lo hay) queda sin agendar y se avisa
 * por correo a los jugadores.
 * data: { idToken, bookingId, motivo }
 */
function adminCancelBooking_(data) {
  const adminEmail = verifyGoogleIdToken_(data && data.idToken);
  if (!adminEmail) return { ok: false, msg: 'Tu sesión de Google venció. Vuelve a ingresar.' };
  const bookingId = text_(data.bookingId);
  if (!bookingId) return { ok: false, msg: 'Falta la reserva a cancelar.' };
  const motivo = text_(data.motivo).substring(0, 200);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const stored = getBookingDocument_(bookingId, data.idToken);
    if (!stored.ok) return { ok: false, msg: stored.msg || 'No se pudo leer la reserva.' };
    if (!stored.booking) return { ok: false, msg: 'La reserva ya no existe.' };
    const booking = stored.booking;
    if (!isActiveBookingStatus_(booking.status)) return { ok: false, msg: 'Esa reserva ya estaba cancelada.' };

    // Partido asociado a la reserva (desafío, amistoso o liga).
    let sheet = null;
    const sheetRowById = {};
    try {
      sheet = getChallengesSheet_({ readOnly: true });
      if (sheet) {
        const sheetValues = sheet.getDataRange().getValues();
        for (let i = 1; i < sheetValues.length; i++) {
          const rowId = text_(sheetValues[i][0]);
          if (rowId) sheetRowById[rowId] = i + 1;
        }
      }
    } catch (e) {
      console.warn('adminCancelBooking_ sheet read skipped:', e.message);
    }
    let linked = null;
    try {
      const allChallenges = loadAllChallengesMerged_();
      for (let i = 0; i < allChallenges.length; i++) {
        const c = allChallenges[i];
        if (!c.id) continue;
        if ((booking.challengeId && c.id === text_(booking.challengeId)) || (c.bookingId && c.bookingId === bookingId)) {
          linked = { sheet: sheet, rowNumber: sheetRowById[c.id] || 0, challenge: c };
          if (['pendiente', 'aceptado'].indexOf(c.status) >= 0) break;
        }
      }
    } catch (e) {
      console.warn('adminCancelBooking_ challenge lookup skipped:', e.message);
    }
    const isLeague = text_(booking.matchType) === 'liga' || Boolean(linked && text_(linked.challenge.tipo) === 'liga');
    if (!isAdminRequest_(data) && !(isLeague && isLeagueAdminRequest_(data.idToken))) {
      return { ok: false, msg: 'No tienes permiso para cancelar esta reserva.' };
    }
    if (booking.tournamentId) {
      return { ok: false, msg: 'Es un partido de campeonato: reprográmalo o elimínalo desde el panel de Campeonatos.' };
    }

    const now = new Date().toISOString();
    booking.status = 'cancelled';
    booking.cancelledAt = now;
    booking.cancelledBy = adminEmail;
    booking.cancelReason = motivo;
    booking.updatedAt = now;
    booking.calendarCleanupPending = Boolean(booking.calendarEventId);
    const cancelled = saveBookingDocument_(booking, data.idToken);
    if (!cancelled.ok) return { ok: false, msg: 'No se pudo liberar la reserva. ' + cancelled.msg };
    try {
      const event = findCalendarEventForBooking_(booking);
      if (event) event.deleteEvent();
      booking.calendarCleanupPending = false;
      saveBookingDocument_(booking, data.idToken);
    } catch (e) {
      // Queda calendarCleanupPending: el trigger de sincronización lo borra.
      console.warn('adminCancelBooking: no se pudo borrar la cita de Calendar:', e.message);
    }

    // El partido vuelve a quedar sin agendar: en la liga el cruce aparece
    // otra vez «por agendar» y los jugadores pueden coordinar otra hora.
    let challenge = null;
    if (linked && ['pendiente', 'aceptado'].indexOf(linked.challenge.status) >= 0) {
      challenge = linked.challenge;
      trySetChallengeRowPatch_(linked, { status: 'eliminado', actualizado: now });
      challenge.status = 'eliminado';
      challenge.actualizado = now;
      updateChallengeInFirebase_(challenge.id, { status: 'eliminado', actualizado: now });
    }

    // Aviso a los afectados.
    const when = leagueOptionLabel_({ date: booking.date, slot: booking.slot, courtId: booking.courtId });
    const recipients = [];
    [booking.email].concat(Array.isArray(booking.guestEmails) ? booking.guestEmails : [])
      .concat(challenge ? [challenge.retadorEmail, challenge.retadoEmail] : [])
      .forEach(function(email) {
        const e = text_(email).toLowerCase();
        if (e && /@/.test(e) && recipients.indexOf(e) < 0) recipients.push(e);
      });
    const what = challenge
      ? (isLeague ? 'tu partido de liga ' : 'tu partido ') + escapeHtmlBday_(challenge.retadorNombre) + ' vs ' + escapeHtmlBday_(challenge.retadoNombre)
      : 'tu reserva de cancha';
    recipients.forEach(function(email) {
      sendLeagueMail_(email, '❌ UCTenis: se canceló ' + (challenge ? 'tu partido' : 'tu reserva') + ' del ' + when,
        leagueEmailHtml_('Hora cancelada por la administración', '', [
          'La administración del club canceló ' + what + ':',
          '<span style="display:block;padding:14px;border-radius:12px;background:#fee2e2;color:#7f1d1d;font-size:17px;font-weight:bold;text-align:center;">' + escapeHtmlBday_(when) + '</span>',
          motivo ? 'Motivo: <strong>' + escapeHtmlBday_(motivo) + '</strong>' : '',
          isLeague ? 'Coordinen otra hora dentro del plazo de la fecha.' : 'Puedes reservar otro horario en la página de reservas.'
        ].filter(Boolean), leagueButton_(LEAGUE_SITE_URL + (isLeague ? 'liga.html' : 'reservas.html'), isLeague ? 'Ver la liga' : 'Reservar otra hora', true),
        'Administración · UCTenis Club', isLeague ? '' : 'UCTenis Club'));
    });

    return { ok: true, booking: publicBooking_(booking), challenge: challenge ? publicChallenge_(challenge) : null, notified: recipients.length };
  } finally {
    lock.releaseLock();
  }
}

/** Espejo en Firestore de un partido de liga (lo que leen la página de la
 * liga y la portada). Devuelve el registro público con los correos. */
function mirrorLeagueChallenge_(challenge, extra) {
  return saveChallengeToFirestore_(challenge, extra).challenge;
}

/** Valida los sets de un partido de liga ([{a, b}], games de cada jugador).
 * Sets normales a 6 (7-5 o 7-6 si se alarga); el 3er set puede ser
 * súper tie-break a 10 (bases §10). Devuelve el ganador ('a' o 'b').
 * Con `inconcluso` (se acabó la hora antes de terminar) el último set puede
 * quedar a medias y gana quien lleve más sets; si van igualados, quien
 * lleve más games. Mantener igual a checkResultSets() de liga-page.js. */
function validateLeagueSets_(sets, inconcluso) {
  if (!Array.isArray(sets) || sets.length < (inconcluso ? 1 : 2) || sets.length > 3) {
    return { ok: false, msg: inconcluso ? 'Anota al menos el primer set.' : 'Anota 2 o 3 sets.' };
  }
  let winsA = 0, winsB = 0, gamesA = 0, gamesB = 0;
  for (let i = 0; i < sets.length; i++) {
    const a = Number(sets[i].a), b = Number(sets[i].b);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return { ok: false, msg: 'El set ' + (i + 1) + ' está incompleto.' };
    const hi = Math.max(a, b), lo = Math.min(a, b);
    const regular = (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6));
    const superTiebreak = i === 2 && hi >= 10 && hi - lo >= 2 && (hi === 10 || hi - lo === 2);
    const complete = regular || superTiebreak;
    const partial = inconcluso && i === sets.length - 1 && !complete;
    if (winsA === 2 || winsB === 2) return { ok: false, msg: 'El partido ya estaba definido en 2 sets.' };
    if (partial) {
      if (a + b === 0) return { ok: false, msg: 'Borra el set ' + (i + 1) + ': no alcanzaron a jugar games.' };
      if (hi > (i === 2 ? 20 : 6)) return { ok: false, msg: 'El set ' + (i + 1) + ' (' + a + '-' + b + ') no es un marcador válido.' };
    } else if (!complete) {
      return { ok: false, msg: 'El set ' + (i + 1) + ' (' + a + '-' + b + ') no es un marcador válido.' };
    }
    if (complete) { if (a > b) winsA++; else winsB++; }
    const tiebreak = superTiebreak && !regular;
    gamesA += tiebreak ? (a > b ? 1 : 0) : a;
    gamesB += tiebreak ? (b > a ? 1 : 0) : b;
  }
  if (winsA === 2 || winsB === 2) return { ok: true, winner: winsA > winsB ? 'a' : 'b', inconcluso: false };
  if (!inconcluso) return { ok: false, msg: 'Falta el set que define el partido.' };
  if (winsA !== winsB) return { ok: true, winner: winsA > winsB ? 'a' : 'b', inconcluso: true };
  if (gamesA !== gamesB) return { ok: true, winner: gamesA > gamesB ? 'a' : 'b', inconcluso: true, byGames: true };
  return { ok: false, msg: 'Quedaron empatados en sets y en games: terminen el partido o pidan a la comisión que lo resuelva.' };
}

/**
 * Anota el resultado de un partido de liga aunque no se haya agendado en
 * línea (hay socios a los que la tecnología les cuesta). Si ya había una
 * invitación o un partido agendado entre ambos, se completa ese mismo.
 *  · Lo anota un jugador del partido → queda por confirmar: el rival lo
 *    confirma o reclama desde el Ranking, y a las 24 h se confirma solo.
 *  · Lo anota la comisión → queda confirmado de inmediato.
 * data: { idToken, playerA: {id, nombre, email}, playerB, sets: [{a, b}],
 *         inconcluso, fecha (día jugado), genero, temporada, temporadaInicio, ligaFecha }
 */
function leagueRecordResult_(data) {
  const email = verifyGoogleIdToken_(data && data.idToken);
  if (!email) return { ok: false, msg: 'Tu sesión de Google venció. Vuelve a ingresar.' };
  const ref = function(p) { return { id: text_(p && p.id), nombre: text_(p && p.nombre), email: text_(p && p.email).toLowerCase() }; };
  const A = ref(data.playerA), B = ref(data.playerB);
  if ((!A.id && !A.email) || (!B.id && !B.email) || isSamePlayerReference_(A, B)) return { ok: false, msg: 'Jugadores no válidos.' };
  const isPlayer = email === A.email || email === B.email;
  // Un admin que juega el partido lo anota como cualquier jugador.
  const byCommission = !isPlayer && isLeagueAdminRequest_(data.idToken);
  if (!isPlayer && !byCommission) return { ok: false, msg: 'Solo los jugadores del partido o la comisión pueden anotar este resultado.' };

  const sets = (Array.isArray(data.sets) ? data.sets : []).map(function(set) { return { a: Number(set && set.a), b: Number(set && set.b) }; });
  const check = validateLeagueSets_(sets, data.inconcluso === true || data.inconcluso === 'true');
  if (!check.ok) return check;
  const inconcluso = check.inconcluso === true;
  const fecha = text_(data.fecha);
  const today = Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false, msg: 'Indica el día en que jugaron.' };
  if (fecha > today) return { ok: false, msg: 'El día del partido no puede ser futuro.' };
  const temporadaInicio = text_(data.temporadaInicio);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    let sheet = null;
    const sheetRowById = {};
    try {
      sheet = getChallengesSheet_({ readOnly: true });
      if (sheet) {
        const values = sheet.getDataRange().getValues();
        for (let i = 1; i < values.length; i++) {
          const rowId = text_(values[i][0]);
          if (rowId) sheetRowById[rowId] = i + 1;
        }
      }
    } catch (sheetReadErr) {
      console.warn('leagueRecordResult_ sheet read skipped:', sheetReadErr.message);
    }

    const allChallenges = loadAllChallengesMerged_();
    let existing = null;
    for (let i = 0; i < allChallenges.length; i++) {
      const c = allChallenges[i];
      if (!c.id || text_(c.tipo) !== 'liga') continue;
      if (['eliminado', 'rechazado', 'vencido'].indexOf(c.status) >= 0) continue;
      const involves = (challengePlayerMatchesRole_(c, 'retador', A) && challengePlayerMatchesRole_(c, 'retado', B)) ||
        (challengePlayerMatchesRole_(c, 'retador', B) && challengePlayerMatchesRole_(c, 'retado', A));
      if (!involves) continue;
      if (c.status === 'pendiente' || c.status === 'aceptado') { existing = { rowNumber: sheetRowById[c.id] || 0, challenge: c }; continue; }
      if (c.status === 'resultado_pendiente' || !temporadaInicio || text_(c.fecha || c.fechaResultado) >= temporadaInicio) {
        return { ok: false, msg: 'Este partido ya tiene un resultado anotado. Si no es correcto, reclámalo desde Ranking › Mis desafíos.' };
      }
    }

    // El marcador se guarda desde la óptica del retador.
    const flip = Boolean(existing && challengePlayerMatchesRole_(existing.challenge, 'retador', B));
    const retador = flip ? B : A, retado = flip ? A : B;
    // Un partido inconcluso lo dice en el propio marcador, para que se note
    // en todas partes (Ranking, correos, planilla).
    const marcador = sets.map(function(set) { return flip ? set.b + '-' + set.a : set.a + '-' + set.b; }).join(', ') + (inconcluso ? ' (inconcluso)' : '');
    const winner = check.winner === 'a' ? A : B;
    const now = new Date().toISOString();
    const result = {
      status: byCommission ? 'completado' : 'resultado_pendiente',
      marcador: marcador,
      ganadorId: winner.id || winner.email,
      actualizado: now,
      tipo: 'liga',
      fechaResultado: now,
      resultadoIngresadoPor: email,
      resultadoIngresadoPorEmail: email,
      fechaConfirmacion: byCommission ? now : '',
      confirmadoPor: byCommission ? email : '',
      resultadoReclamado: false,
      reclamoResultado: '',
      fechaReclamo: '',
      reclamadoPor: ''
    };

    let challenge;
    let sheetSaved = false;
    if (existing) {
      if (sheet && existing.rowNumber) {
        try {
          setChallengeRowPatch_(sheet, existing.rowNumber, result);
          sheet.getRange(existing.rowNumber, 9).setValue(fecha);
          sheetSaved = true;
        } catch (sheetWriteErr) {
          console.warn('leagueRecordResult_ sheet update skipped:', sheetWriteErr.message);
        }
      }
      challenge = Object.assign({}, existing.challenge, result, { fecha: fecha });
      // Jugaron antes de la hora reservada: se libera esa cancha.
      if (challenge.bookingId && text_(existing.challenge.fecha) > today) {
        try { releaseChallengeBooking_(challenge.bookingId, challenge.courtId); } catch (e) { console.warn('Liberar cancha del partido de liga:', e.message); }
      }
    } else {
      challenge = Object.assign({
        id: 'chal-' + Date.now(),
        retadorId: retador.id, retadorNombre: retador.nombre, retadorEmail: retador.email,
        retadoId: retado.id, retadoNombre: retado.nombre, retadoEmail: retado.email,
        genero: text_(data.genero), fecha: fecha, cancha: '', creado: now,
        slot: '', courtId: '', eventId: '', bookingId: '', rankingAplicado: ''
      }, result);
      try {
        getChallengesSheet_().appendRow(challengeToRow_(challenge));
        sheetSaved = true;
      } catch (sheetWriteErr) {
        console.warn('leagueRecordResult_ sheet append skipped:', sheetWriteErr.message);
      }
    }

    const savedFs = saveChallengeToFirestore_(challenge, {
      ligaTemporada: text_(data.temporada),
      ligaFecha: Number(data.ligaFecha) || 0,
      inconcluso: inconcluso,
      resultadoIngresadoPorNombre: byCommission ? 'Comisión organizadora' : (email === A.email ? A.nombre : B.nombre)
    });
    if (!sheetSaved && !savedFs.ok) {
      return { ok: false, msg: 'No se pudo guardar el resultado: ' + (savedFs.msg || 'error de permisos en el servidor.') };
    }
    const mirror = savedFs.challenge;

    // Aviso a ambos jugadores, con el marcador desde la óptica del ganador.
    const winnerScore = sets.map(function(set) { return check.winner === 'a' ? set.a + '-' + set.b : set.b + '-' + set.a; }).join(', ');
    const scoreBox = '<span style="display:block;padding:14px;border-radius:12px;background:#fef3c7;color:#78350f;font-size:17px;font-weight:bold;text-align:center;">🏆 ' +
      escapeHtmlBday_(winner.nombre) + ' · ' + escapeHtmlBday_(winnerScore) + (inconcluso ? ' (inconcluso)' : '') + '</span>';
    const unfinishedNote = inconcluso
      ? 'El partido quedó <strong>inconcluso</strong>: gana quien iba adelante ' + (check.byGames ? 'en games (estaban igualados en sets)' : 'en sets') + ' y suma como un partido normal.'
      : '';
    [{ me: A, rival: B }, { me: B, rival: A }].forEach(function(p) {
      if (!p.me.email) return;
      const reportedByMe = p.me.email === email;
      const next = byCommission
        ? 'Lo anotó la comisión organizadora y ya suma en la tabla de la liga.'
        : reportedByMe
          ? escapeHtmlBday_(p.rival.nombre.split(' ')[0]) + ' tiene 24 horas para confirmarlo; si no responde, se confirma solo.'
          : 'Si está bien, no tienes que hacer nada: se confirma solo en 24 horas (o confírmalo ya en Ranking › Mis desafíos). Si <strong>no</strong> es correcto, reclámalo ahí mismo dentro de ese plazo.';
      const toLeague = byCommission || reportedByMe;
      sendLeagueMail_(p.me.email, '🎾 Liga: resultado ' + A.nombre + ' vs ' + B.nombre,
        leagueEmailHtml_(byCommission ? 'Resultado registrado' : 'Resultado anotado', 'Hola <strong>' + escapeHtmlBday_(p.me.nombre.split(' ')[0]) + '</strong>,', [
          'Se anotó el resultado de tu partido de liga contra <strong>' + escapeHtmlBday_(p.rival.nombre) + '</strong>, jugado el ' + escapeHtmlBday_(leagueDateLabel_(fecha)) + ':',
          scoreBox,
          unfinishedNote,
          next
        ].filter(Boolean), leagueButton_(LEAGUE_SITE_URL + (toLeague ? 'liga.html' : 'ranking.html#desafios'), toLeague ? 'Ver la liga' : 'Revisar resultado', true)));
    });

    return { ok: true, challenge: mirror, pending: !byCommission };
  } finally {
    lock.releaseLock();
  }
}

/**
 * La comisión corrió el calendario (lluvia u otra causa): se avisa a todos
 * los inscritos con el nuevo plazo de la fecha postergada. La postergación
 * ya quedó guardada en las fichas (liga-page.js); esto solo manda el correo.
 * data: { idToken, desde (n° de fecha), dias, motivo }
 */
function leagueNotifyPostponement_(data) {
  if (!isLeagueAdminRequest_(data && data.idToken)) return { ok: false, msg: 'Solo la comisión puede avisar una postergación.' };
  const L = typeof UCTennisLeague !== 'undefined' ? UCTennisLeague : null;
  if (!L) return { ok: false, msg: 'Falta liga.js en el backend.' };
  const desde = Number(data.desde), dias = Number(data.dias);
  if (!desde || !dias) return { ok: false, msg: 'Datos de la postergación no válidos.' };
  const season = L.getSeason();
  const players = leagueAllPlayers_();
  const postponed = L.getRoundWindow(season, desde, L.getPostponements(players, season));
  const next = L.getRoundWindow(season, desde + 1, L.getPostponements(players, season));
  const motivo = text_(data.motivo);
  let sent = 0;
  L.getEntrants(players, season).forEach(function(entrant) {
    if (!entrant.email || entrant.retirado || /@uctenis\.local$/.test(entrant.email)) return;
    const ok = sendLeagueMail_(entrant.email, '⛈️ Liga: se corre el calendario desde la Fecha ' + desde,
      leagueEmailHtml_('Cambio de calendario', 'Hola <strong>' + escapeHtmlBday_(text_(entrant.nombre).split(' ')[0]) + '</strong>,', [
        'La comisión organizadora ' + (dias > 0 ? 'postergó' : 'adelantó') + ' <strong>' + Math.abs(dias) + ' días</strong> la <strong>Fecha ' + desde + '</strong> y todas las siguientes' + (motivo ? ' (' + escapeHtmlBday_(motivo) + ')' : '') + '.',
        '<span style="display:block;padding:14px;border-radius:12px;background:#fef3c7;color:#78350f;font-size:16px;font-weight:bold;text-align:center;">📅 Fecha ' + desde + ': del ' + leagueDateLabel_(postponed.start) + ' al ' + leagueDateLabel_(postponed.end) + '<br>Fecha ' + (desde + 1) + ': del ' + leagueDateLabel_(next.start) + ' al ' + leagueDateLabel_(next.end) + '</span>',
        'Los partidos que ya jugaron o ya tienen día y cancha no cambian. Si tu partido estaba pendiente, ahora tienes más tiempo para jugarlo.'
      ], leagueButton_(LEAGUE_SITE_URL + 'liga.html#fixture', 'Ver el calendario', true)));
    if (ok) sent++;
  });
  return { ok: true, sent: sent };
}

// ── Recordatorio para anotar el resultado ────────────────────────────────

const LEAGUE_RESULT_REMINDER_HOURS = 3;

/**
 * Partidos de liga agendados en la página que siguen sin resultado
 * LEAGUE_RESULT_REMINDER_HOURS horas después de la hora reservada: se pide
 * a ambos jugadores que anoten el marcador. Un solo correo por partido, y
 * solo dentro de los 2 días siguientes (no se insiste con partidos viejos).
 * Corre con su propio trigger cada 30 minutos (installLeagueResultReminderTrigger).
 */
function sendLeagueResultReminders() {
  try { syncChallengesToFirestore(); } catch (e) { console.error('syncChallengesToFirestore:', e.message); }
  const nowMs = Date.now();
  const challenges = loadAllChallengesMerged_();
  let sent = 0;
  for (let i = 0; i < challenges.length; i++) {
    const c = challenges[i];
    if (!c.id || text_(c.tipo) !== 'liga' || c.status !== 'aceptado') continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text_(c.fecha)) || !/^\d{1,2}:\d{2}$/.test(text_(c.slot))) continue;
    const dueMs = makeLocalDate_(c.fecha, c.slot).getTime() + LEAGUE_RESULT_REMINDER_HOURS * 3600000;
    if (nowMs < dueMs || nowMs > dueMs + 2 * 86400000) continue;
    if (!leagueOnce_('liga_anotar_' + c.id)) continue;
    [{ email: c.retadorEmail, nombre: c.retadorNombre, rival: c.retadoNombre, rivalEmail: c.retadoEmail },
     { email: c.retadoEmail, nombre: c.retadoNombre, rival: c.retadorNombre, rivalEmail: c.retadorEmail }].forEach(function(p) {
      if (!p.email) return;
      const link = LEAGUE_SITE_URL + 'liga.html?anotar=' + encodeURIComponent(text_(p.rivalEmail).toLowerCase());
      const ok = sendLeagueMail_(p.email, '🎾 ¿Cómo les fue? Anota el resultado vs ' + p.rival,
        leagueEmailHtml_('¿Cómo les fue?', 'Hola <strong>' + escapeHtmlBday_(text_(p.nombre).split(' ')[0]) + '</strong>,', [
          'Tu partido de liga contra <strong>' + escapeHtmlBday_(p.rival) + '</strong> estaba agendado el ' + escapeHtmlBday_(leagueDateLabel_(c.fecha)) + ' a las ' + escapeHtmlBday_(c.slot) + ' y todavía no tiene resultado.',
          'Anótalo con el botón de abajo: escribes los games de cada set y listo. Basta con que lo haga <strong>uno de los dos</strong>; el otro lo confirma.',
          'Si no alcanzaron a jugar, reagenden dentro del plazo de la fecha.'
        ], leagueButton_(link, 'Anotar resultado', true)));
      if (ok) sent++;
    });
  }
  sent += sendLeagueConfirmReminders_(challenges);
  return { ok: true, sent: sent };
}

/** Correo al jugador que debe confirmar un resultado de liga anotado por su
 * rival. `byCommission` cambia el tono (lo pide la comisión a mano). */
function sendLeagueConfirmReminder_(c, byCommission) {
  const reporter = text_(c.resultadoIngresadoPorEmail).toLowerCase();
  const reporterIsRetador = reporter && reporter === text_(c.retadorEmail).toLowerCase();
  const target = reporterIsRetador
    ? { email: c.retadoEmail, nombre: c.retadoNombre, rival: c.retadorNombre }
    : { email: c.retadorEmail, nombre: c.retadorNombre, rival: c.retadoNombre };
  if (!target.email) return { ok: false, msg: 'El jugador que debe confirmar no tiene correo registrado.' };
  const ageH = Math.max(0, Math.floor((Date.now() - new Date(c.fechaResultado || c.actualizado).getTime()) / 3600000));
  const leftH = Math.max(0, CHALLENGE_RESULT_CONFIRM_MS / 3600000 - ageH);
  const winnerName = text_(c.ganadorId) && (text_(c.ganadorId) === text_(c.retadorId) || text_(c.ganadorId).toLowerCase() === text_(c.retadorEmail).toLowerCase()) ? c.retadorNombre : c.retadoNombre;
  const ok = sendLeagueMail_(target.email, '🎾 Liga: confirma el resultado vs ' + target.rival,
    leagueEmailHtml_('Confirma tu resultado', 'Hola <strong>' + escapeHtmlBday_(text_(target.nombre).split(' ')[0]) + '</strong>,', [
      (byCommission ? 'La comisión organizadora te recuerda que ' : '') + '<strong>' + escapeHtmlBday_(target.rival) + '</strong> anotó el resultado de su partido de liga' + (c.fecha ? ' jugado el ' + escapeHtmlBday_(leagueDateLabel_(text_(c.fecha))) : '') + ' y falta tu confirmación:',
      '<span style="display:block;padding:14px;border-radius:12px;background:#fef3c7;color:#78350f;font-size:17px;font-weight:bold;text-align:center;">🏆 ' + escapeHtmlBday_(winnerName) + ' · ' + escapeHtmlBday_(text_(c.marcador)) + '</span>',
      'Si está bien, confírmalo con el botón de abajo (Ranking › Mis desafíos). Si <strong>no</strong> es correcto, reclámalo ahí mismo.' + (leftH > 0 ? ' Si no respondes, se confirma solo en unas ' + leftH + ' horas.' : '')
    ], leagueButton_(LEAGUE_SITE_URL + 'ranking.html#desafios', 'Revisar y confirmar', true)));
  return ok ? { ok: true, to: target.nombre } : { ok: false, msg: 'No se pudo enviar el correo.' };
}

/** Comisión: pide al rival que confirme un resultado de liga pendiente.
 * data: { idToken, id } */
function leagueRemindResult_(data) {
  if (!isLeagueAdminRequest_(data && data.idToken)) return { ok: false, msg: 'Solo la comisión organizadora puede pedir confirmaciones.' };
  const found = findChallengeRecord_(text_(data.id));
  if (!found) return { ok: false, msg: 'Partido no encontrado.' };
  const c = found.challenge;
  if (text_(c.tipo) !== 'liga') return { ok: false, msg: 'No es un partido de liga.' };
  if (c.status !== 'resultado_pendiente') return { ok: false, msg: 'Ese resultado ya no está esperando confirmación.' };
  if (isChallengeResultDisputed_(c)) return { ok: false, msg: 'El resultado está reclamado: resuélvelo desde el panel del Ranking.' };
  return sendLeagueConfirmReminder_(c, true);
}

/** Resultados de liga sin confirmar a las 12 h: un recordatorio automático
 * al rival (corre dentro de sendLeagueResultReminders). */
function sendLeagueConfirmReminders_(items) {
  const nowMs = Date.now();
  let sent = 0;
  for (let i = 0; i < items.length; i++) {
    const c = Array.isArray(items[i]) ? challengeFromRow_(items[i]) : items[i];
    if (!c || !c.id || text_(c.tipo) !== 'liga' || c.status !== 'resultado_pendiente' || isChallengeResultDisputed_(c)) continue;
    const ageMs = nowMs - new Date(c.fechaResultado || c.actualizado).getTime();
    if (!(ageMs >= CHALLENGE_RESULT_CONFIRM_MS / 2 && ageMs < CHALLENGE_RESULT_CONFIRM_MS)) continue;
    if (!leagueOnce_('liga_confirmar_' + c.id)) continue;
    if (sendLeagueConfirmReminder_(c, false).ok) sent++;
  }
  return sent;
}

/** Ejecutar UNA vez desde el editor: instala el trigger de
 * sendLeagueResultReminders cada 30 minutos (no lo duplica si ya existe). */
function installLeagueResultReminderTrigger() {
  const exists = ScriptApp.getProjectTriggers().some(function(t) { return t.getHandlerFunction() === 'sendLeagueResultReminders'; });
  if (exists) return 'El recordatorio de resultados ya estaba instalado.';
  ScriptApp.newTrigger('sendLeagueResultReminders').timeBased().everyMinutes(30).create();
  return 'Listo: recordatorio de resultados instalado (cada 30 minutos).';
}

// ── Avisos automáticos (trigger diario) ───────────────────────────────────

function leagueAllPlayers_() {
  const docs = [];
  let pageToken = '';
  for (let guard = 0; guard < 20; guard++) {
    const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID)
      + '/databases/(default)/documents/ranking_players?pageSize=300&key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY)
      + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const response = UrlFetchApp.fetch(url, bookingFetchOptions_('get'));
    if (response.getResponseCode() !== 200) throw new Error('Firestore ' + response.getResponseCode());
    const body = JSON.parse(response.getContentText());
    (body.documents || []).forEach(function(d) {
      const player = firestoreValueToJs_({ mapValue: { fields: d.fields || {} } }) || {};
      player.id = text_(player.id) || text_(d.name).split('/').pop();
      docs.push(player);
    });
    pageToken = body.nextPageToken || '';
    if (!pageToken) break;
  }
  return docs;
}

function leagueOnce_(key) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(key)) return false;
  props.setProperty(key, new Date().toISOString());
  return true;
}

function leagueDaysBetween_(fromIso, toIso) {
  return Math.round((new Date(toIso + 'T00:00:00Z') - new Date(fromIso + 'T00:00:00Z')) / 86400000);
}

/**
 * Avisos de la liga del día:
 *  · fecha que abre (sus 2 primeros días): a cada jugador, su rival y plazo;
 *  · día 5 de la fecha sin partido agendado: recordatorio a ambos;
 *  · últimas 48 h sin jugar: advertencia de W.O. doble;
 *  · el día 5 y en las últimas 48 h: resumen de pendientes a la comisión.
 * Cada aviso se manda una sola vez (marca en Script Properties).
 */
function sendLeagueNotifications() {
  const L = typeof UCTennisLeague !== 'undefined' ? UCTennisLeague : null;
  if (!L) {
    console.warn('sendLeagueNotifications: falta la copia de liga.js al final del backend (node sync_liga_backend.js).');
    return { ok: false, msg: 'Falta liga.js en el backend' };
  }
  const season = L.getSeason();
  const today = L.todayIso();
  const players = leagueAllPlayers_();
  const challenges = loadAllChallengesMerged_();
  let pending = [];
  try { pending = listPendingLeagueProposals_(); } catch (e) { console.warn(e.message); }
  const byEmail = {};
  players.forEach(function(p) { if (p.email) byEmail[text_(p.email).toLowerCase()] = p; });
  const labels = { M: 'Varones', F: 'Damas' };
  const digest = [];
  let sent = 0;

  ['M', 'F'].forEach(function(gender) {
    const view = L.buildSeasonView(players, challenges, { season: season, gender: gender, today: today });
    view.rounds.forEach(function(round) {
      if (today < round.window.start) return;
      const sinceStart = leagueDaysBetween_(round.window.start, today);
      const tag = 'liga_' + season.id + '_' + gender + '_F' + round.numero + '_';

      round.partidos.forEach(function(p) {
        if (today > p.deadline || p.a.retirado || p.b.retirado) return;
        const unscheduled = p.state === 'por_agendar' || p.state === 'invitado';
        const left = leagueDaysBetween_(today, p.deadline);
        const pairTag = tag + L.pairKey(p.a, p.b) + '_';
        const proposal = pending.find(function(x) {
          return (x.fromEmail === p.a.email && x.toEmail === p.b.email) || (x.fromEmail === p.b.email && x.toEmail === p.a.email);
        });

        let kind = '';
        if (sinceStart <= 2 && today <= round.window.end && ['por_agendar', 'invitado', 'agendado'].indexOf(p.state) >= 0) kind = 'abre';
        else if (unscheduled && sinceStart >= 4 && sinceStart <= 5 && left > 1) kind = 'dia5';
        else if (unscheduled && left <= 1) kind = 'ultimas48';
        if (!kind) return;

        if (kind !== 'abre') digest.push({ gender: gender, round: round.numero, a: p.a.nombre, b: p.b.nombre, deadline: p.deadline, state: p.state, proposal: proposal, kind: kind });
        [[p.a, p.b], [p.b, p.a]].forEach(function(pair) {
          const me = pair[0], rival = pair[1];
          if (!me.email || !leagueOnce_(pairTag + kind + '_' + me.email)) return;
          if (sendLeagueRoundMail_(kind, me, rival, round, p, proposal, byEmail[rival.email])) sent++;
        });
      });

      // Fecha libre: un aviso corto al abrir.
      if (sinceStart <= 2) {
        (round.libres || []).forEach(function(bye) {
          if (!bye.email || bye.retirado || !leagueOnce_(tag + 'libre_' + bye.email)) return;
          sendLeagueMail_(bye.email, '🎾 Liga · Fecha ' + round.numero + ': esta fecha descansas',
            leagueEmailHtml_('Fecha ' + round.numero + ': te toca descansar', 'Hola <strong>' + escapeHtmlBday_(text_(bye.nombre).split(' ')[0]) + '</strong>,',
              ['En la Fecha ' + round.numero + ' (' + leagueDateLabel_(round.window.start) + ' al ' + leagueDateLabel_(round.window.end) + ') quedas libre. Aprovecha de entrenar: la próxima fecha vuelves a la cancha.'],
              leagueButton_(LEAGUE_SITE_URL + 'liga.html#fixture', 'Ver el fixture', true)));
          sent++;
        });
      }
    });
  });

  // Resumen para la comisión organizadora.
  const commission = (CONFIG.ADMINS.emails || []).concat(CONFIG.LEAGUE_ADMIN_EMAILS || [])
    .map(function(e) { return text_(e).toLowerCase(); })
    .filter(function(e, i, all) { return e && all.indexOf(e) === i; });
  ['dia5', 'ultimas48'].forEach(function(kind) {
    const items = digest.filter(function(d) { return d.kind === kind; });
    // Una vez por fecha del campeonato (no por día): el día 5 y las 48 h
    // abarcan dos días seguidos.
    const rounds = items.map(function(d) { return d.gender + d.round; })
      .filter(function(r, i, all) { return all.indexOf(r) === i; }).sort().join('-');
    if (!items.length || !commission.length || !leagueOnce_('liga_resumen_' + season.id + '_' + kind + '_' + rounds)) return;
    const rows = items.map(function(d) {
      const status = d.state === 'invitado' ? 'Invitación sin responder' : (d.proposal ? 'Propuesta enviada por ' + escapeHtmlBday_(d.proposal.fromNombre) : 'Sin agendar');
      return '<tr><td style="padding:7px 10px;border-bottom:1px solid #eee;">' + labels[d.gender] + ' · F' + d.round + '</td>'
        + '<td style="padding:7px 10px;border-bottom:1px solid #eee;font-weight:bold;">' + escapeHtmlBday_(d.a) + ' vs ' + escapeHtmlBday_(d.b) + '</td>'
        + '<td style="padding:7px 10px;border-bottom:1px solid #eee;">' + status + '</td>'
        + '<td style="padding:7px 10px;border-bottom:1px solid #eee;white-space:nowrap;">' + leagueDateLabel_(d.deadline) + '</td></tr>';
    }).join('');
    const html = leagueEmailHtml_(
      (kind === 'dia5' ? 'Partidos aún sin agendar' : '⚠️ Partidos a punto de vencer') + ' (' + items.length + ')',
      '',
      [kind === 'dia5'
        ? 'Estos partidos de la fecha en curso todavía no tienen día. Los jugadores ya recibieron un recordatorio.'
        : 'A estos partidos les quedan 48 horas o menos. Si no se juegan, serán W.O. doble. Puedes extender el plazo desde el panel de la comisión en la página de la liga.',
       '<table style="width:100%;border-collapse:collapse;font-size:13px;color:#33443b;"><tr style="background:#fef3c7;"><th style="padding:7px 10px;text-align:left;">Fecha</th><th style="padding:7px 10px;text-align:left;">Partido</th><th style="padding:7px 10px;text-align:left;">Estado</th><th style="padding:7px 10px;text-align:left;">Plazo</th></tr>' + rows + '</table>'],
      leagueButton_(LEAGUE_SITE_URL + 'liga.html', 'Abrir el panel de la comisión', true));
    sendLeagueMail_(commission.join(','), (kind === 'dia5' ? '📋 Liga: ' : '⚠️ Liga: ') + items.length + (items.length === 1 ? ' partido pendiente' : ' partidos pendientes'), html);
    sent++;
  });

  return { ok: true, sent: sent };
}

function sendLeagueRoundMail_(kind, me, rival, round, p, proposal, rivalDoc) {
  const first = escapeHtmlBday_(text_(me.nombre).split(' ')[0]);
  const rivalName = escapeHtmlBday_(rival.nombre);
  const rivalFirst = text_(rival.nombre).split(' ')[0];
  const phone = rivalDoc ? text_(rivalDoc.telefono) : '';
  const wa = leagueWhatsAppUrl_(phone, 'Hola ' + rivalFirst + ', nos toca jugar la Fecha ' + round.numero + ' de la liga UCTenis 🎾 ¿Qué días te acomodan?');
  const proposeUrl = LEAGUE_SITE_URL + 'liga.html?proponer=' + encodeURIComponent(rival.id || rival.email);
  const plazo = leagueDateLabel_(p.deadline);
  const phoneLine = phone ? 'Teléfono de ' + escapeHtmlBday_(rivalFirst) + ': <strong>' + escapeHtmlBday_(phone) + '</strong>.' : '';
  const theyProposed = proposal && proposal.fromEmail === rival.email;
  const iProposed = proposal && proposal.fromEmail === me.email;

  // Botones según la situación: elegir lo que propuso el rival, esperar la
  // respuesta a lo que propuse yo, o proponer.
  let buttons;
  if (theyProposed) {
    buttons = (proposal.options || []).map(function(o, i) {
      return leagueButton_(LEAGUE_SITE_URL + 'liga.html?propuesta=' + proposal.id + '&opcion=' + (i + 1), '✅ ' + leagueOptionLabel_(o), i === 0);
    }).join('') + leagueButton_(LEAGUE_SITE_URL + 'liga.html?propuesta=' + proposal.id + '&opcion=0', 'Ninguna me sirve · proponer otros', false);
  } else {
    buttons = leagueButton_(proposeUrl, iProposed ? 'Cambiar mi propuesta de horarios' : '📅 Proponer 3 horarios', true);
  }
  buttons += leagueWhatsAppButton_(wa, rivalFirst);

  if (kind === 'abre') {
    const scheduled = p.state === 'agendado' || p.state === 'invitado';
    const body = scheduled && p.date
      ? ['Arranca la <strong>Fecha ' + round.numero + '</strong> y tu partido contra <strong>' + rivalName + '</strong> ya tiene día: <strong>' + leagueDateLabel_(p.date) + (p.slot ? ' a las ' + escapeHtmlBday_(p.slot) : '') + '</strong>' + (p.cancha ? ' en ' + escapeHtmlBday_(p.cancha) : '') + '. ¡Éxito!']
      : ['Arranca la <strong>Fecha ' + round.numero + '</strong> y tu rival es <strong>' + rivalName + '</strong>. Tienen hasta el <strong>' + plazo + '</strong> para jugar.',
         theyProposed ? escapeHtmlBday_(rivalFirst) + ' ya te propuso horarios: elige uno y queda listo.' : 'Lo más rápido: propón 3 horarios con cancha libre y ' + escapeHtmlBday_(rivalFirst) + ' elige uno con un clic. Se reserva la cancha sola.',
         phoneLine].filter(Boolean);
    return sendLeagueMail_(me.email, '🎾 Liga · Fecha ' + round.numero + ': juegas contra ' + rival.nombre,
      leagueEmailHtml_('Fecha ' + round.numero + ': te toca ' + rivalName, 'Hola <strong>' + first + '</strong>,', body,
        scheduled && p.date ? leagueButton_(LEAGUE_SITE_URL + 'liga.html', 'Ver mi liga', true) : buttons));
  }
  if (kind === 'dia5') {
    return sendLeagueMail_(me.email, '⏰ Liga · Fecha ' + round.numero + ': tu partido con ' + rival.nombre + ' aún no tiene día',
      leagueEmailHtml_('Tu partido aún no tiene día', 'Hola <strong>' + first + '</strong>,', [
        'Vamos en la mitad de la <strong>Fecha ' + round.numero + '</strong> y tu partido contra <strong>' + rivalName + '</strong> todavía no está agendado. El plazo vence el <strong>' + plazo + '</strong>.',
        theyProposed ? escapeHtmlBday_(rivalFirst) + ' te propuso horarios: elige uno.' : iProposed ? 'Le propusiste horarios y aún no responde. Escríbele para apurarlo o cambia tu propuesta.' : 'Propón 3 horarios y ' + escapeHtmlBday_(rivalFirst) + ' elige uno con un clic.',
        phoneLine].filter(Boolean), buttons));
  }
  return sendLeagueMail_(me.email, '⚠️ Liga · Fecha ' + round.numero + ': quedan 48 horas para jugar con ' + rival.nombre,
    leagueEmailHtml_('⚠️ Quedan 48 horas', 'Hola <strong>' + first + '</strong>,', [
      'Tu partido de la <strong>Fecha ' + round.numero + '</strong> contra <strong>' + rivalName + '</strong> vence el <strong>' + plazo + '</strong>. Si no se juega a tiempo es <strong>W.O. doble: ninguno de los dos suma puntos</strong>.',
      'Si tienen un problema de fuerza mayor, avísenle a la comisión antes de que venza.',
      phoneLine].filter(Boolean), buttons));
}

// ==== liga.js (copia automática: no editar aquí, correr node sync_liga_backend.js) ====
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.UCTennisLeague = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const COMPLETED_STATUSES = new Set(['completado', 'wo_retador', 'wo_retado']);
  const DEAD_STATUSES = new Set(['eliminado', 'rechazado', 'vencido']);

  // ════════════════════════════════════════════════════════════════════════
  // Campeonato de Liga por temporadas (bases oficiales 2026)
  // ════════════════════════════════════════════════════════════════════════
  //
  // Todos contra todos por "fechas": cada fecha empareja a todos los
  // inscritos de una categoría con un rival y dura una ventana de ~10 días.
  // El fixture se deriva del orden de inscripción (o del número sorteado por
  // la comisión), así que no necesita guardarse aparte: la inscripción vive
  // en la ficha de cada jugador (campo `season.field`) y los partidos son
  // desafíos tipo "liga" entre la pareja, que en un todos contra todos se
  // enfrenta una sola vez.

  const SEASONS = Object.freeze([
    Object.freeze({
      id: '2026',
      nombre: 'Campeonato de Liga UCTenis 2026',
      field: 'liga2026',
      inicio: '2026-11-01',
      // Bases §3: la inscripción se cierra cuando parte la liga.
      cierreInscripcion: '2026-10-31',
      // Bases, "Fechas y su franja de calendario". Si hay más inscritos que
      // fechas oficiales, getRoundWindow() continúa el mismo patrón.
      ventanas: Object.freeze([
        ['2026-11-01', '2026-11-10'],
        ['2026-11-10', '2026-11-20'],
        ['2026-11-20', '2026-11-30'],
        ['2026-12-01', '2026-12-10'],
        ['2026-12-10', '2026-12-20'],
        ['2026-12-20', '2026-12-31'],
        ['2027-01-01', '2027-01-10'],
        ['2027-01-10', '2027-01-20'],
        ['2027-01-20', '2027-01-30']
      ]),
      // Bases §5: 3 ganador, 1 perdedor, 0 no presentación.
      puntos: Object.freeze({ victoria: 3, derrota: 1, noPresentacion: 0 }),
      formato: 'Tres sets normales, el tercero a Tie Break'
    })
  ]);

  // Estados de cada partido del fixture.
  const PAIRING_STATES = Object.freeze({
    proximo: 'Próxima fecha',
    por_agendar: 'Por agendar',
    invitado: 'Invitación enviada',
    agendado: 'Agendado',
    por_confirmar: 'Resultado por confirmar',
    jugado: 'Jugado',
    wo: 'W.O.',
    wo_doble: 'W.O. doble',
    libre: 'Fecha libre'
  });

  function getSeason(id) {
    if (id) return SEASONS.find(season => season.id === String(id)) || null;
    return SEASONS[SEASONS.length - 1];
  }

  // Fecha "de hoy" en Chile, que es la que manda para abrir y cerrar fechas.
  function todayIso(now = new Date()) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    } catch (e) {
      return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    }
  }

  function addDays(iso, days) {
    const date = parseIsoDate(iso);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function daysBetween(fromIso, toIso) {
    return Math.round((parseIsoDate(toIso) - parseIsoDate(fromIso)) / 86400000);
  }

  function lastDayOfMonth(iso) {
    const date = parseIsoDate(iso);
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  }

  // Postergaciones del calendario que decidió la comisión (p. ej. por
  // lluvia): [{ id, desde (n° de fecha), dias, en (día en que se decidió),
  // motivo }]. Se guardan iguales en la inscripción de cada inscrito, así
  // viajan con las fichas que ya leen todas las páginas; manda la copia
  // guardada más recientemente (así también se puede deshacer).
  function getPostponements(players, season = getSeason()) {
    let latest = null;
    (Array.isArray(players) ? players : []).forEach(player => {
      const enrollment = player && player[season.field];
      if (!enrollment || !Array.isArray(enrollment.postergaciones)) return;
      const at = String(enrollment.postergacionesAt || '');
      if (!latest || at > latest.at) latest = { at, list: enrollment.postergaciones };
    });
    return (latest ? latest.list : [])
      .map(item => ({
        id: String(item && item.id || ''),
        desde: Number(item && item.desde),
        dias: Number(item && item.dias),
        en: isoDate(item && item.en),
        motivo: String(item && item.motivo || '')
      }))
      .filter(item => Number.isInteger(item.desde) && item.desde > 0 && Number.isInteger(item.dias) && item.dias !== 0)
      .sort((a, b) => a.en.localeCompare(b.en) || a.desde - b.desde);
  }

  // Ventana de la fecha `round` (1-indexada) con las postergaciones
  // aplicadas: la fecha postergada y todas las siguientes se corren los
  // mismos días. Si la fecha postergada ya había empezado cuando se decidió,
  // conserva su inicio y solo se alarga su plazo.
  function getRoundWindow(season, round, postponements = []) {
    return (postponements || []).reduce((window, item) => {
      if (round > item.desde) return { start: addDays(window.start, item.dias), end: addDays(window.end, item.dias) };
      if (round < item.desde) return window;
      const started = item.en && window.start <= item.en;
      return { start: started ? window.start : addDays(window.start, item.dias), end: addDays(window.end, item.dias) };
    }, baseRoundWindow(season, round));
  }

  // Ventana original de las bases. Más allá de las oficiales sigue el
  // patrón: 1–10, 10–20 y 20–fin de mes.
  function baseRoundWindow(season, round) {
    const official = season.ventanas[round - 1];
    if (official) return { start: official[0], end: official[1] };
    let [, end] = season.ventanas[season.ventanas.length - 1];
    let window = null;
    for (let index = season.ventanas.length; index < round; index++) {
      const day = Number(end.slice(8, 10));
      if (day === 10) window = { start: end, end: `${end.slice(0, 8)}20` };
      else if (day === 20) window = { start: end, end: lastDayOfMonth(end) };
      else {
        const start = addDays(lastDayOfMonth(end), 1);
        window = { start, end: `${start.slice(0, 8)}10` };
      }
      end = window.end;
    }
    return window;
  }

  function normalizeText(value) {
    return String(value || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
  }

  function normalizeGender(value) {
    const raw = normalizeText(value);
    if (['f', 'femenino', 'female', 'mujer', 'mujeres', 'damas', 'dama'].includes(raw)) return 'F';
    if (['m', 'masculino', 'male', 'hombre', 'hombres', 'varones', 'varon'].includes(raw)) return 'M';
    return '';
  }

  function playerKey(player) {
    return String(player?.id || normalizeText(player?.email) || normalizeText(player?.nombre) || '');
  }

  function pairKey(a, b) {
    return [playerKey(a), playerKey(b)].sort().join('__');
  }

  function getEnrollment(player, season = getSeason()) {
    const raw = player && player[season.field];
    if (!raw || typeof raw !== 'object') return null;
    if (raw.inscrito !== true && raw.inscrito !== 'true' && raw.retirado !== true) return null;
    return raw;
  }

  function isEnrolled(player, season = getSeason()) {
    const enrollment = getEnrollment(player, season);
    return Boolean(enrollment && enrollment.retirado !== true);
  }

  // Categoría en que compite: la elegida al inscribirse (`rama`) o, si no
  // la hay, el género de la ficha.
  function entrantGender(player, enrollment) {
    return normalizeGender(enrollment && enrollment.rama) || normalizeGender(player.genero || player.gender);
  }

  // Grupo asignado por la comisión (1, 2, …); 0 = sin grupo.
  function entrantGroup(enrollment) {
    const group = Number(enrollment && enrollment.grupo);
    return Number.isInteger(group) && group > 0 ? group : 0;
  }

  // Inscritos de una categoría en el orden que fija su número en el
  // fixture: primero el número sorteado, luego el orden de inscripción.
  // Quien se retira con la liga en curso conserva su número para no
  // reordenar los cruces de todos los demás. Con `group` se numera dentro
  // de ese grupo.
  function getEntrants(players, season = getSeason(), gender, group) {
    return (Array.isArray(players) ? players : [])
      .filter(player => player && getEnrollment(player, season))
      .map(player => ({ player, enrollment: getEnrollment(player, season) }))
      .filter(({ player, enrollment }) => !gender || entrantGender(player, enrollment) === gender)
      .filter(({ enrollment }) => group === undefined || entrantGroup(enrollment) === group)
      .sort((a, b) => {
        const numA = Number(a.enrollment.numero) || Infinity;
        const numB = Number(b.enrollment.numero) || Infinity;
        return numA - numB ||
          String(a.enrollment.inscritoEn || '').localeCompare(String(b.enrollment.inscritoEn || '')) ||
          String(a.player.nombre || '').localeCompare(String(b.player.nombre || ''), 'es');
      })
      .map(({ player, enrollment }, index) => ({
        key: playerKey(player),
        id: player.id || '',
        nombre: player.nombre || 'Jugador',
        email: String(player.email || '').toLowerCase(),
        foto: player.foto || '',
        categoria: player.categoria || '',
        genero: entrantGender(player, enrollment),
        grupo: entrantGroup(enrollment),
        ranking: rankingPosition(player),
        numero: index + 1,
        sorteado: Boolean(Number(enrollment.numero)),
        retirado: enrollment.retirado === true,
        retiradoEn: isoDate(enrollment.retiradoEn),
        excepciones: enrollment.excepciones && typeof enrollment.excepciones === 'object' ? enrollment.excepciones : {},
        player
      }));
  }

  // Posición en la escalerilla (ranking.html); 0 si no está en ella.
  function rankingPosition(player) {
    const pos = Number(player && (player.posicion ?? player.pos));
    return player && player.activo !== false && Number.isFinite(pos) && pos > 0 ? pos : 0;
  }

  // Inscritos ordenados para repartirlos en grupos: primero por su lugar en
  // el ranking; los que no están en la escalerilla van al final, en el
  // orden en que llegan (el de getEntrants).
  function seedOrder(entrants) {
    return entrants
      .map((entrant, index) => ({ entrant, index }))
      .sort((a, b) => (a.entrant.ranking || Infinity) - (b.entrant.ranking || Infinity) || a.index - b.index)
      .map(item => item.entrant);
  }

  /**
   * Reparte los inscritos en `count` grupos según el ranking. "alternado"
   * reparte 1→G1, 2→G2, 3→G1, 4→G2…; "serpentina" va y vuelve (1→G1, 2→G2,
   * 3→G2, 4→G1…), que equilibra mejor la fuerza de los grupos. Devuelve un
   * Map clave del inscrito → número de grupo.
   */
  function assignGroups(entrants, count, mode = 'alternado') {
    const groups = new Map();
    const total = Math.max(1, Math.floor(Number(count) || 1));
    seedOrder(entrants).forEach((entrant, index) => {
      const lap = Math.floor(index / total);
      const offset = index % total;
      const group = mode === 'serpentina' && lap % 2 ? total - offset : offset + 1;
      groups.set(entrant.key, group);
    });
    return groups;
  }

  // Todos contra todos por el método del círculo: con N inscritos son N-1
  // fechas (N si es impar, y cada fecha alguien queda libre).
  function buildRoundRobin(entrants) {
    const seats = entrants.slice();
    if (seats.length < 2) return [];
    if (seats.length % 2) seats.push(null);
    const total = seats.length;
    const rounds = [];
    let ring = seats.slice();
    for (let round = 0; round < total - 1; round++) {
      const pairs = [];
      let bye = null;
      for (let i = 0; i < total / 2; i++) {
        let a = ring[i];
        let b = ring[total - 1 - i];
        if (i === 0 && round % 2) [a, b] = [b, a];
        if (!a || !b) bye = a || b;
        else pairs.push([a, b]);
      }
      rounds.push({ pairs, bye });
      ring = [ring[0], ring[total - 1], ...ring.slice(1, total - 1)];
    }
    return rounds;
  }

  // El id guardado en un desafío puede ser el id local de la sesión y no
  // el de la ficha, así que el correo manda cuando ambos lo tienen.
  function sideMatches(entrant, match, side) {
    if (!entrant || !match) return false;
    const player = entrant.player || entrant;
    const email = String(match[`${side}Email`] || '').trim().toLowerCase();
    if (email && entrant.email) return email === entrant.email;
    const id = String(match[`${side}Id`] || '');
    if (id && (id === String(player.id || '') || id === String(player.localId || ''))) return true;
    const name = normalizeText(match[`${side}Nombre`]);
    return Boolean(name && name === normalizeText(entrant.nombre));
  }

  function matchInvolves(match, a, b) {
    return (sideMatches(a, match, 'retador') && sideMatches(b, match, 'retado')) ||
      (sideMatches(b, match, 'retador') && sideMatches(a, match, 'retado'));
  }

  function matchPlayDate(match) {
    return isoDate(match?.fecha || match?.fechaResultado || match?.actualizado);
  }

  // Partido de liga que corresponde a esta temporada: marcado con la
  // temporada al agendarlo o, si es anterior a esa marca, jugado desde el
  // inicio de la liga.
  function isSeasonMatch(match, season) {
    if (!match || match.tipo !== 'liga' || match.status === 'eliminado') return false;
    if (match.ligaTemporada) return String(match.ligaTemporada) === season.id;
    return matchPlayDate(match) >= season.inicio;
  }

  const STATUS_PRIORITY = { completado: 0, wo_retador: 0, wo_retado: 0, resultado_pendiente: 1, aceptado: 2, pendiente: 3 };

  function parseScore(score) {
    return String(score || '').split(',').map(part => part.trim()).filter(Boolean).map(set => {
      const found = set.match(/^(\d+)\s*[-/]\s*(\d+)/);
      return found ? [Number(found[1]), Number(found[2])] : null;
    }).filter(Boolean);
  }

  // Set terminado: a 6 (7-5 o 7-6 si se alarga) o súper tie-break en el 3º.
  function isCompleteSet(a, b, index) {
    const hi = Math.max(a, b), lo = Math.min(a, b);
    return (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6)) || (index === 2 && hi >= 10 && hi - lo >= 2);
  }

  // Partido que no alcanzó a terminar (p. ej. se acabó la hora de la
  // cancha): se anota hasta donde llegó y gana quien iba adelante.
  function isUnfinishedMatch(match) {
    return match?.inconcluso === true || match?.inconcluso === 'true' || /inconclus/i.test(String(match?.marcador || ''));
  }

  // Sets y games desde la óptica del retador. El tercer set se juega a Tie
  // Break (bases §10): cuenta como set, pero solo como un game para no
  // inflar la diferencia con los puntos del desempate. En un partido
  // inconcluso el set que quedó a medias suma games, pero no como set.
  function scoreStats(score, unfinished) {
    return parseScore(score).reduce((stats, [a, b], index) => {
      const countsAsSet = !unfinished || isCompleteSet(a, b, index);
      if (countsAsSet && a > b) stats.setsA++;
      if (countsAsSet && b > a) stats.setsB++;
      const isMatchTiebreak = index === 2 && Math.max(a, b) >= 10;
      stats.gamesA += isMatchTiebreak ? (a > b ? 1 : 0) : a;
      stats.gamesB += isMatchTiebreak ? (b > a ? 1 : 0) : b;
      return stats;
    }, { setsA: 0, setsB: 0, gamesA: 0, gamesB: 0 });
  }

  function winnerSideOf(match) {
    const winner = String(match?.ganadorId || '');
    if (match?.status === 'wo_retador') return 'retado';
    if (match?.status === 'wo_retado') return 'retador';
    if (!winner) return '';
    if (winner === String(match.retadorId || '') || winner.toLowerCase() === String(match.retadorEmail || '').toLowerCase()) return 'retador';
    if (winner === String(match.retadoId || '') || winner.toLowerCase() === String(match.retadoEmail || '').toLowerCase()) return 'retado';
    if (normalizeText(winner) === normalizeText(match.retadorNombre)) return 'retador';
    if (normalizeText(winner) === normalizeText(match.retadoNombre)) return 'retado';
    return '';
  }

  function exceptionFor(a, b) {
    const key = pairKey(a, b);
    const dates = [a.excepciones?.[key], b.excepciones?.[key]].map(isoDate).filter(Boolean).sort();
    return dates.length ? dates[dates.length - 1] : '';
  }

  // Resultado anotado que espera confirmación del rival: marcador propuesto,
  // quién lo anotó y cuándo (para mostrarlo y que la comisión lo siga).
  function pendingResult(match, sides) {
    const sets = parseScore(match.marcador);
    const winnerSide = winnerSideOf(match);
    const reporterEmail = String(match.resultadoIngresadoPorEmail || '').trim().toLowerCase();
    const reportedBy = !reporterEmail ? null
      : sides.retador.email === reporterEmail ? sides.retador
        : sides.retado.email === reporterEmail ? sides.retado : null;
    return {
      setsBy: { [sides.retador.key]: sets.map(set => set[0]), [sides.retado.key]: sets.map(set => set[1]) },
      winner: winnerSide ? sides[winnerSide] : null,
      reportedBy,
      reportedAt: String(match.fechaResultado || match.actualizado || ''),
      disputed: match.resultadoReclamado === true || match.resultadoReclamado === 'true'
    };
  }

  // Determina en qué quedó un cruce del fixture.
  function resolvePairing(a, b, window, seasonMatches, today) {
    const exception = exceptionFor(a, b);
    const deadline = exception && exception > window.end ? exception : window.end;
    const related = seasonMatches
      .filter(match => matchInvolves(match, a, b) && !DEAD_STATUSES.has(match.status))
      .sort((x, y) => (STATUS_PRIORITY[x.status] ?? 9) - (STATUS_PRIORITY[y.status] ?? 9) ||
        String(y.actualizado || '').localeCompare(String(x.actualizado || '')));
    const match = related[0] || null;
    const base = { a, b, window, deadline, exception, match, home: null, away: null };
    const sides = match ? (sideMatches(a, match, 'retador') ? { retador: a, retado: b } : { retador: b, retado: a }) : null;

    if (match && COMPLETED_STATUSES.has(match.status)) {
      const played = matchPlayDate(match);
      const winnerSide = winnerSideOf(match);
      if (!winnerSide) return { ...base, state: 'por_confirmar' };
      const loserSide = winnerSide === 'retador' ? 'retado' : 'retador';
      const isWo = match.status === 'wo_retador' || match.status === 'wo_retado';
      const inconcluso = isUnfinishedMatch(match);
      const stats = scoreStats(match.marcador, inconcluso);
      const flip = winnerSide === 'retado';
      const sets = parseScore(match.marcador);
      return {
        ...base,
        state: isWo ? 'wo' : 'jugado',
        winner: sides[winnerSide],
        loser: sides[loserSide],
        score: match.marcador || '',
        // Marcador desde la óptica del ganador, para mostrarlo.
        winnerScore: isWo ? 'W.O.' : sets.map(([x, y]) => flip ? `${y}-${x}` : `${x}-${y}`).join(', '),
        // Games de cada set por jugador, para pintar el marcador por fila.
        setsBy: isWo ? {} : { [sides.retador.key]: sets.map(set => set[0]), [sides.retado.key]: sets.map(set => set[1]) },
        sets: isWo ? null : { winner: flip ? stats.setsB : stats.setsA, loser: flip ? stats.setsA : stats.setsB },
        games: isWo ? null : { winner: flip ? stats.gamesB : stats.gamesA, loser: flip ? stats.gamesA : stats.gamesB },
        inconcluso: !isWo && inconcluso,
        fueraDePlazo: Boolean(played && played > deadline && match.ligaExcepcion !== true),
        date: played
      };
    }

    // Un retiro con la liga en curso entrega los cruces pendientes por W.O.
    const aOut = a.retirado && (!a.retiradoEn || a.retiradoEn <= deadline);
    const bOut = b.retirado && (!b.retiradoEn || b.retiradoEn <= deadline);
    if (aOut || bOut) {
      if (aOut && bOut) return { ...base, state: 'wo_doble', retiro: true };
      return { ...base, state: 'wo', retiro: true, winner: aOut ? b : a, loser: aOut ? a : b, winnerScore: 'W.O.' };
    }

    if (match && match.status === 'resultado_pendiente') {
      return { ...base, state: 'por_confirmar', date: matchPlayDate(match), ...pendingResult(match, sides) };
    }
    if (match && match.status === 'aceptado') return { ...base, state: 'agendado', date: matchPlayDate(match), slot: match.slot || '', cancha: match.cancha || '' };
    if (match && match.status === 'pendiente') return { ...base, state: 'invitado', date: matchPlayDate(match), slot: match.slot || '', cancha: match.cancha || '', invitedBy: sides.retador };
    if (today > deadline) {
      // Bases §8: si no se juega dentro del plazo, W.O. para ambos (hasta que
      // lo jueguen y anoten el resultado).
      return { ...base, state: 'wo_doble' };
    }
    return { ...base, state: today < window.start ? 'proximo' : 'por_agendar' };
  }

  function emptyRow(entrant) {
    return {
      key: entrant.key, id: entrant.id, nombre: entrant.nombre, foto: entrant.foto, categoria: entrant.categoria,
      numero: entrant.numero, grupo: entrant.grupo, retirado: entrant.retirado,
      pts: 0, pj: 0, pg: 0, pp: 0, woGanados: 0, woPerdidos: 0, woDobles: 0,
      setsFor: 0, setsAgainst: 0, gamesFor: 0, gamesAgainst: 0, forma: [], pendientes: 0
    };
  }

  // Bases §6: 4, 6 u 8 clasificados al Torneo de Maestros según inscritos.
  function mastersSize(count) {
    const size = count >= 12 ? 8 : count >= 8 ? 6 : 4;
    return Math.min(size, count);
  }

  // Con grupos, los cupos al Maestros se reparten parejo entre ellos (los
  // primeros grupos se quedan con el sobrante), sin pasar del tamaño de
  // cada grupo.
  function mastersByGroup(total, sizes) {
    const slots = mastersSize(total);
    const base = Math.floor(slots / sizes.length);
    const extra = slots % sizes.length;
    return sizes.map((size, index) => Math.min(size, base + (index < extra ? 1 : 0)));
  }

  function compareSecondary(a, b) {
    return b.pg - a.pg ||
      (b.setsFor - b.setsAgainst) - (a.setsFor - a.setsAgainst) ||
      (b.gamesFor - b.gamesAgainst) - (a.gamesFor - a.gamesAgainst) ||
      a.woPerdidos - b.woPerdidos ||
      a.nombre.localeCompare(b.nombre, 'es');
  }

  // Desempate: puntos; si empatan exactamente dos, manda el partido entre
  // ellos; después partidos ganados, diferencia de sets y de games.
  function sortStandings(rows, headToHead) {
    const sorted = rows.slice().sort((a, b) => b.pts - a.pts || compareSecondary(a, b));
    for (let i = 0; i < sorted.length; i++) {
      let j = i;
      while (j + 1 < sorted.length && sorted[j + 1].pts === sorted[i].pts) j++;
      if (j === i + 1) {
        const winner = headToHead.get([sorted[i].key, sorted[j].key].sort().join('__'));
        if (winner === sorted[j].key) [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
        if (winner) sorted[i].desempate = sorted[j].desempate = 'Enfrentamiento directo';
      }
      i = j;
    }
    return sorted.map((row, index) => ({ ...row, pos: index + 1 }));
  }

  function getPhase(season, rounds, today) {
    if (today < season.inicio) return 'inscripcion';
    const last = rounds.length ? rounds[rounds.length - 1].window.end : season.ventanas[season.ventanas.length - 1][1];
    return today > last ? 'maestros' : 'en_juego';
  }

  // Fixture y tabla de un grupo (o de toda la categoría si no hay grupos).
  function playGroup(entrants, season, seasonMatches, today, postponements) {
    const points = season.puntos;
    const rows = new Map(entrants.map(entrant => [entrant.key, emptyRow(entrant)]));
    const headToHead = new Map();

    const rounds = buildRoundRobin(entrants).map((round, index) => {
      const number = index + 1;
      const window = getRoundWindow(season, number, postponements);
      const partidos = round.pairs.map(([a, b]) => ({ ...resolvePairing(a, b, window, seasonMatches, today), grupo: a.grupo }));
      partidos.forEach(partido => {
        const rowA = rows.get(partido.a.key);
        const rowB = rows.get(partido.b.key);
        if (partido.state === 'jugado' || partido.state === 'wo') {
          const winner = rows.get(partido.winner.key);
          const loser = rows.get(partido.loser.key);
          const isWo = partido.state === 'wo';
          winner.pts += points.victoria;
          loser.pts += isWo ? points.noPresentacion : points.derrota;
          winner.pj++; loser.pj++;
          winner.pg++; loser.pp++;
          if (isWo) { winner.woGanados++; loser.woPerdidos++; }
          if (partido.sets) {
            winner.setsFor += partido.sets.winner; winner.setsAgainst += partido.sets.loser;
            loser.setsFor += partido.sets.loser; loser.setsAgainst += partido.sets.winner;
            winner.gamesFor += partido.games.winner; winner.gamesAgainst += partido.games.loser;
            loser.gamesFor += partido.games.loser; loser.gamesAgainst += partido.games.winner;
          }
          winner.forma.push({ r: isWo ? 'WG' : 'G', fecha: number });
          loser.forma.push({ r: isWo ? 'WP' : 'P', fecha: number });
          headToHead.set([partido.a.key, partido.b.key].sort().join('__'), partido.winner.key);
        } else if (partido.state === 'wo_doble') {
          rowA.woDobles++; rowB.woDobles++;
          rowA.forma.push({ r: 'WD', fecha: number });
          rowB.forma.push({ r: 'WD', fecha: number });
        } else if (window.start <= today) {
          rowA.pendientes++; rowB.pendientes++;
        }
      });
      return { partidos, libre: round.bye };
    });

    const standings = sortStandings(Array.from(rows.values()), headToHead).map(row => ({
      ...row,
      forma: row.forma.slice(-5),
      diffSets: row.setsFor - row.setsAgainst,
      diffGames: row.gamesFor - row.gamesAgainst
    }));
    return { rounds, standings };
  }

  /**
   * Vista completa de una categoría: fixture con el estado de cada cruce,
   * tabla de posiciones y zona de clasificación al Torneo de Maestros.
   * Si la comisión dividió la categoría en grupos, cada grupo juega su
   * propio todos contra todos en las mismas ventanas de fechas y tiene su
   * tabla; `rounds` junta los partidos de todos los grupos por fecha.
   */
  function buildSeasonView(players, matches, options = {}) {
    const season = options.season || getSeason();
    const gender = options.gender || 'M';
    const today = options.today || todayIso();
    const entrants = getEntrants(players, season, gender);
    const seasonMatches = (Array.isArray(matches) ? matches : []).filter(match => isSeasonMatch(match, season));
    const postergaciones = getPostponements(players, season);

    // Con grupos, quien no tiene grupo asignado (p. ej. inscrito después de
    // armarlos) queda fuera del fixture hasta que la comisión lo ubique.
    const groupIds = Array.from(new Set(entrants.map(entrant => entrant.grupo).filter(Boolean))).sort((a, b) => a - b);
    const grouped = groupIds.length > 0;
    const members = grouped
      ? groupIds.map(id => getEntrants(players, season, gender, id))
      : [entrants];
    const quotas = grouped ? mastersByGroup(entrants.length, members.map(list => list.length)) : [mastersSize(entrants.length)];
    const groups = members.map((list, index) => {
      const played = playGroup(list, season, seasonMatches, today, postergaciones);
      played.standings.forEach(row => { row.maestros = row.pos <= quotas[index]; });
      return { numero: grouped ? groupIds[index] : 0, entrants: list, maestros: quotas[index], ...played };
    });
    // Numeración final (dentro del grupo si los hay) para listados y fichas.
    const numbered = new Map(members.flat().map(entrant => [entrant.key, entrant]));
    const allEntrants = grouped
      ? [...members.flat(), ...entrants.filter(entrant => !numbered.has(entrant.key))]
      : entrants;

    const totalRounds = Math.max(0, ...groups.map(group => group.rounds.length));
    const rounds = Array.from({ length: totalRounds }, (_, index) => {
      const number = index + 1;
      const window = getRoundWindow(season, number, postergaciones);
      const parts = groups.map(group => group.rounds[index]).filter(Boolean);
      const partidos = parts.flatMap(part => part.partidos);
      const libres = parts.map(part => part.libre).filter(Boolean);
      const open = window.start <= today && today <= window.end;
      const closed = today > window.end;
      const done = partidos.length > 0 && partidos.every(p => ['jugado', 'wo', 'wo_doble'].includes(p.state));
      return { numero: number, window, partidos, libres, libre: libres[0] || null, open, closed, done };
    });

    const standings = groups.flatMap(group => group.standings);
    const mastersCount = groups.reduce((sum, group) => sum + group.maestros, 0);

    const openRounds = rounds.filter(round => round.open);
    const currentRound = openRounds[0] || rounds.find(round => today < round.window.start) || rounds[rounds.length - 1] || null;
    const totalPartidos = rounds.reduce((sum, round) => sum + round.partidos.length, 0);
    const resueltos = rounds.reduce((sum, round) => sum + round.partidos.filter(p => ['jugado', 'wo', 'wo_doble'].includes(p.state)).length, 0);

    return {
      season, gender, today,
      phase: getPhase(season, rounds, today),
      entrants: allEntrants, rounds, standings,
      groups, grouped,
      sinGrupo: grouped ? allEntrants.filter(entrant => !entrant.grupo) : [],
      maestros: mastersCount,
      currentRound, openRounds, postergaciones,
      progress: { total: totalPartidos, resueltos, pct: totalPartidos ? Math.round((resueltos / totalPartidos) * 100) : 0 },
      drawDone: allEntrants.length > 0 && allEntrants.every(entrant => entrant.sorteado)
    };
  }

  // Grupo de un inscrito dentro de la vista (el único si no hay grupos).
  function groupOf(view, entrant) {
    if (!view || !entrant) return null;
    return view.groups.find(group => group.entrants.some(member => member.key === entrant.key)) || null;
  }

  function findEntrant(view, ref) {
    if (!view || !ref) return null;
    const id = String(ref.id || '');
    const email = String(ref.email || '').trim().toLowerCase();
    return view.entrants.find(entrant =>
      (id && (entrant.id === id || String(entrant.player.localId || '') === id)) ||
      (email && entrant.email === email)
    ) || null;
  }

  // Cruces de un jugador, fecha por fecha.
  function getPlayerFixture(view, entrant) {
    if (!view || !entrant) return [];
    return view.rounds.map(round => {
      const partido = round.partidos.find(p => p.a.key === entrant.key || p.b.key === entrant.key) || null;
      const rival = partido ? (partido.a.key === entrant.key ? partido.b : partido.a) : null;
      return { round, partido, rival, libre: !partido && round.libres.some(bye => bye.key === entrant.key) };
    });
  }

  // Cruces que el jugador puede agendar ahora: fechas en curso, pasadas o
  // próximas sin resultado (por clima se pueden jugar fuera de plazo).
  function getSchedulablePairings(view, entrant) {
    return getPlayerFixture(view, entrant)
      .filter(item => item.partido && ['por_agendar', 'proximo', 'wo_doble'].includes(item.partido.state) && !item.partido.retiro)
      .filter(item => !item.rival.retirado);
  }

  // ════════════════════════════════════════════════════════════════════════
  // Liga semanal (ciclos de 6 semanas, sep–nov 2026). Se mantiene para el
  // historial de ese ciclo y lo que todavía lo muestra.
  // ════════════════════════════════════════════════════════════════════════
  const DEFAULT_RULES = Object.freeze({
    win: 3,
    loss: 1,
    played: 2,
    weeklyBonus: 1,
    weeks: 6,
    // Jugadores poco motivados no siempre llegan a jugar las 6 semanas del
    // ciclo; exigir el 100% para el bono descartaba a casi todos. Con 4 de
    // 6 alcanza para seguir premiando la constancia sin ser todo-o-nada.
    weeklyBonusMinWeeks: 4
  });

  function mergeRules(rules) {
    return { ...DEFAULT_RULES, ...(rules || {}) };
  }

  function isoDate(value) {
    const match = String(value || '').match(/\d{4}-\d{2}-\d{2}/);
    return match ? match[0] : '';
  }

  function parseIsoDate(value) {
    const date = isoDate(value);
    if (!date) return null;
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function getCycleStart(value, weeks = DEFAULT_RULES.weeks) {
    const date = parseIsoDate(value) || new Date();
    const day = date.getUTCDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + mondayOffset));
    // Ancla de lanzamiento: lunes 21 de septiembre de 2026, arranque oficial
    // de la Liga UCTenis (Semana 1 del primer ciclo). Es lunes, así que
    // todos los ciclos futuros caen en múltiplos exactos de "weeks" semanas
    // contados desde esta fecha. Fechas anteriores al lanzamiento se anclan
    // al primer ciclo: no existen "ciclos fantasma" antes de que la liga
    // exista.
    const epoch = Date.UTC(2026, 8, 21);
    if (monday.getTime() < epoch) return new Date(epoch).toISOString().slice(0, 10);
    const cycleDays = weeks * 7;
    const daysSinceEpoch = Math.floor((monday.getTime() - epoch) / 86400000);
    const cycleOffset = Math.floor(daysSinceEpoch / cycleDays) * cycleDays;
    return new Date(epoch + cycleOffset * 86400000).toISOString().slice(0, 10);
  }

  function getCycle(value, rules) {
    const resolved = mergeRules(rules);
    const start = getCycleStart(value, resolved.weeks);
    const startDate = parseIsoDate(start);
    const endDate = new Date(startDate.getTime() + (resolved.weeks * 7 - 1) * 86400000);
    return {
      id: `liga-${start}`,
      start,
      end: endDate.toISOString().slice(0, 10),
      weeks: resolved.weeks
    };
  }

  function getPlayerId(match, side) {
    return match?.[`${side}Id`] || match?.[`${side}Email`] || match?.[`${side}Nombre`] || '';
  }

  function getWinnerSide(match) {
    const winner = String(match?.ganadorId || '');
    if (!winner) return '';
    if (winner === String(getPlayerId(match, 'retador'))) return 'retador';
    if (winner === String(getPlayerId(match, 'retado'))) return 'retado';
    return '';
  }

  function getSetStats(score) {
    const stats = scoreStats(score);
    return { a: stats.setsA, b: stats.setsB };
  }

  function isLeagueMatch(match, cycle) {
    if (!match || !COMPLETED_STATUSES.has(match.status)) return false;
    if (match.tipo !== 'liga') return false;
    const date = isoDate(match.fechaResultado || match.fecha || match.actualizado);
    return Boolean(date && date >= cycle.start && date <= cycle.end);
  }

  function calculateStandings(players, matches, cycle, rules) {
    const resolved = mergeRules(rules);
    const rows = new Map();
    (Array.isArray(players) ? players : []).filter(Boolean).forEach(player => {
      const id = player.id || player.email || player.nombre;
      if (!id) return;
      rows.set(String(id), {
        id: String(id),
        nombre: player.nombre || 'Jugador',
        genero: player.genero || player.gender || '',
        categoria: player.categoria || '',
        pts: 0,
        pj: 0,
        pg: 0,
        pp: 0,
        setsFor: 0,
        setsAgainst: 0,
        weeks: new Set()
      });
    });

    const leagueMatches = (Array.isArray(matches) ? matches : [])
      .filter(match => isLeagueMatch(match, cycle))
      .sort((a, b) => isoDate(a.fechaResultado || a.fecha || a.actualizado).localeCompare(isoDate(b.fechaResultado || b.fecha || b.actualizado)));

    // Un jugador puede revanchar al mismo rival varias veces en el ciclo,
    // pero solo el primer resultado entre ese par suma puntaje/estadisticas:
    // evita que alguien farmee puntos jugando siempre contra el mismo rival
    // mas debil. Las revanchas igual cuentan para el bono de constancia
    // semanal (jugar es jugar), solo no duplican pts/pj/pg/sets.
    const scoredPairs = new Set();

    leagueMatches.forEach(match => {
      const winnerSide = getWinnerSide(match);
      if (!winnerSide) return;
      const loserSide = winnerSide === 'retador' ? 'retado' : 'retador';
      const winnerId = String(getPlayerId(match, winnerSide));
      const loserId = String(getPlayerId(match, loserSide));
      if (!rows.has(winnerId)) rows.set(winnerId, { id: winnerId, nombre: match[`${winnerSide}Nombre`] || 'Jugador', genero: match.genero || '', categoria: '', pts: 0, pj: 0, pg: 0, pp: 0, setsFor: 0, setsAgainst: 0, weeks: new Set() });
      if (!rows.has(loserId)) rows.set(loserId, { id: loserId, nombre: match[`${loserSide}Nombre`] || 'Jugador', genero: match.genero || '', categoria: '', pts: 0, pj: 0, pg: 0, pp: 0, setsFor: 0, setsAgainst: 0, weeks: new Set() });

      const winner = rows.get(winnerId);
      const loser = rows.get(loserId);
      const date = parseIsoDate(match.fechaResultado || match.fecha || match.actualizado);
      const week = date ? Math.floor((date - parseIsoDate(cycle.start)) / 86400000 / 7) : 0;
      winner.weeks.add(week); loser.weeks.add(week);

      const pairKey = [winnerId, loserId].sort().join('__');
      if (scoredPairs.has(pairKey)) return;
      scoredPairs.add(pairKey);

      const stats = getSetStats(match.marcador);
      const winnerSets = winnerSide === 'retador' ? stats.a : stats.b;
      const loserSets = winnerSide === 'retador' ? stats.b : stats.a;

      winner.pj++; winner.pg++; winner.pts += resolved.played + resolved.win;
      loser.pj++; loser.pp++; loser.pts += resolved.played + resolved.loss;
      winner.setsFor += winnerSets; winner.setsAgainst += loserSets;
      loser.setsFor += loserSets; loser.setsAgainst += winnerSets;
    });

    rows.forEach(row => {
      if (row.weeks.size >= resolved.weeklyBonusMinWeeks) row.pts += resolved.weeklyBonus;
      row.semanas = row.weeks.size;
      delete row.weeks;
      row.diffSets = row.setsFor - row.setsAgainst;
    });

    return Array.from(rows.values()).sort((a, b) =>
      b.pts - a.pts || b.pg - a.pg || b.diffSets - a.diffSets || b.pj - a.pj || a.nombre.localeCompare(b.nombre, 'es')
    ).map((row, index) => ({ ...row, pos: index + 1 }));
  }

  return {
    // Temporadas
    SEASONS, PAIRING_STATES,
    getSeason, todayIso, addDays, daysBetween, getRoundWindow, getPostponements, normalizeGender,
    playerKey, pairKey, getEnrollment, isEnrolled, entrantGender, getEntrants, buildRoundRobin,
    rankingPosition, assignGroups, mastersByGroup, groupOf,
    isSeasonMatch, scoreStats, isUnfinishedMatch, mastersSize, buildSeasonView, findEntrant,
    getPlayerFixture, getSchedulablePairings,
    // Liga semanal (ciclo anterior)
    DEFAULT_RULES, getCycle, isLeagueMatch, calculateStandings
  };
});
// ==== fin de liga.js ====
