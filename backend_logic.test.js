const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const sentEmails = [];
const scriptProperties = new Map();
const context = {
  console,
  Date,
  Math,
  JSON,
  String,
  Number,
  Boolean,
  Array,
  Object,
  RegExp,
  Error,
  encodeURIComponent,
  setTimeout,
  MailApp: { sendEmail(message) { sentEmails.push(message); } },
  PropertiesService: {
    getScriptProperties() {
      return {
        getProperty(key) { return scriptProperties.get(key) || null; },
        setProperty(key, value) { scriptProperties.set(key, value); }
      };
    }
  },
  Utilities: {
    formatDate(date) { return date.toISOString().slice(0, 10); },
    getUuid() { return 'test-uuid'; },
    sleep() {}
  },
  Session: { getActiveUser() { return { getEmail() { return 'uctenisclub@gmail.com'; } }; } },
  ScriptApp: { getOAuthToken() { return 'server-token'; } },
  LockService: { getScriptLock() { return { waitLock() {}, tryLock() { return true; }, releaseLock() {} }; } },
  ContentService: {
    MimeType: { JSON: 'json' },
    createTextOutput(value) { return { value, setMimeType() { return this; } }; }
  }
};
vm.createContext(context);
vm.runInContext(fs.readFileSync('apps_script_backend.js', 'utf8'), context);

function testSharedCalendarInvitation() {
  sentEmails.length = 0;
  const addedGuests = [];
  const savedBookings = [];
  const event = {
    addGuest(email) { addedGuests.push(email); },
    setTitle(value) { this.title = value; },
    setDescription(value) { this.description = value; },
    getId() { return 'calendar-event-1'; }
  };
  const booking = {
    id: 'cec1_2026-08-20_1800', courtId: 'cec1', date: '2026-08-20', slot: '18:00',
    email: 'retador@uct.cl', status: 'confirmed', calendarEventId: 'calendar-event-1'
  };
  context.getBookingDocument_ = () => ({ ok: true, booking: { ...booking } });
  context.saveBookingDocument_ = value => { savedBookings.push({ ...value }); return { ok: true, booking: value }; };
  context.CalendarApp = {
    getCalendarById() { return { getEventById() { return event; } }; },
    getDefaultCalendar() { throw new Error('No debe crear un segundo evento'); }
  };

  const result = context.notifyChallenge_({
    id: 'chal-1', bookingId: booking.id, courtId: 'cec1', tipo: 'amistoso',
    retadorNombre: 'Ana', retadorEmail: 'ana@uct.cl',
    retadoNombre: 'Beatriz', retadoEmail: 'bea@uct.cl',
    fecha: '2026-08-20', fechaLabel: '20 de agosto', slot: '18:00', cancha: 'CEC 1'
  });

  assert.equal(result.ok, true);
  assert.equal(result.calendar.reusedBooking, true);
  assert.deepEqual(Array.from(addedGuests).sort(), ['ana@uct.cl', 'bea@uct.cl']);
  assert.equal(sentEmails.length, 2, 'se envía un correo personalizado a cada jugador');
  assert.match(sentEmails[0].subject, /Invitación amistoso/);
  assert.match(sentEmails[1].subject, /amistoso enviado/i);
  assert.match(event.title, /Partido amistoso UCTenis/);
  assert.deepEqual(Array.from(savedBookings[0].guestEmails), ['ana@uct.cl', 'bea@uct.cl']);
}

function testPendingCalendarCarriesBothGuests() {
  sentEmails.length = 0;
  let saved;
  context.getBookingDocument_ = () => ({
    ok: true,
    booking: { id: 'cjp1_2026-08-21_1930', courtId: 'cjp1', status: 'calendar_retry', calendarEventId: '' }
  });
  context.saveBookingDocument_ = value => { saved = { ...value }; return { ok: true, booking: value }; };
  context.CalendarApp = { getCalendarById() { return null; }, getDefaultCalendar() { throw new Error('No debe crear evento paralelo'); } };
  const result = context.notifyChallenge_({
    id: 'chal-2', bookingId: 'cjp1_2026-08-21_1930', courtId: 'cjp1', tipo: 'ranking',
    retadorNombre: 'Carlos', retadorEmail: 'carlos@uct.cl',
    retadoNombre: 'Diego', retadoEmail: 'diego@uct.cl',
    fecha: '2026-08-21', slot: '19:30', cancha: 'CJP 1'
  });
  assert.equal(result.ok, true);
  assert.equal(result.calendar.pending, true);
  assert.deepEqual(Array.from(saved.guestEmails), ['carlos@uct.cl', 'diego@uct.cl']);
  assert.equal(sentEmails.length, 2);
}

function testRetryCounterAndAdminAlert() {
  sentEmails.length = 0;
  const booking = {
    id: 'cec2_2026-08-22_1800', courtId: 'cec2', date: '2026-08-22', slot: '18:00',
    name: 'Jugador', email: 'jugador@uct.cl', status: 'calendar_retry', syncAttempts: 4
  };
  const saved = [];
  const origCreateBookingCalendarEvent = context.createBookingCalendarEvent_;
  context.queryBookingDocuments_ = () => ({ ok: true, bookings: [booking] });
  context.getBookingDocument_ = () => ({ ok: true, booking: { ...booking } });
  context.findCalendarEventForBooking_ = () => null;
  context.createBookingCalendarEvent_ = () => { throw new Error('Calendar temporalmente no disponible'); };
  context.saveBookingDocument_ = value => { saved.push({ ...value }); return { ok: true, booking: value }; };

  try {
    const result = context.retryPendingBookingSync_();
    assert.equal(result.failed, 1);
    assert.equal(saved[0].syncAttempts, 5);
    assert.match(saved[0].syncError, /Calendar temporalmente/);
    assert.ok(saved[0].syncAlertedAt, 'registra cuándo notificó al administrador');
    assert.equal(sentEmails.length, 1, 'alerta al alcanzar cinco intentos');
    assert.ok(result.runStatus.lastRunAt);
  } finally {
    context.createBookingCalendarEvent_ = origCreateBookingCalendarEvent;
  }
}

function testChallengeRequestAuthentication() {
  context.verifyGoogleIdToken_ = () => 'otra-persona@uct.cl';
  const denied = context.notifyChallengeRequest_({ retadorEmail: 'retador@uct.cl' });
  assert.equal(denied.ok, false);
  assert.match(denied.msg, /permiso/i);
}

function testResultNotifiesBothPlayers() {
  sentEmails.length = 0;
  const result = context.notifyResult_({
    ganadorNombre: 'Ana', ganadorEmail: 'ana@uct.cl',
    perdedorNombre: 'Beatriz', perdedorEmail: 'bea@uct.cl',
    marcador: '6-4, 6-3', fecha: '2026-08-20', cancha: 'CEC 1'
  });
  assert.equal(result.ok, true);
  assert.equal(sentEmails.length, 2);
  assert.equal(result.emails.ganador.ok, true);
  assert.equal(result.emails.perdedor.ok, true);
}

function testRejectedChallengeReleasesCourtAndNotifiesChallenger() {
  let released = false;
  let responseNotification = '';
  const challenge = {
    id: 'chal-reject', status: 'pendiente', tipo: 'amistoso',
    bookingId: 'cec1_2026-08-23_1800', courtId: 'cec1', eventId: '',
    retadorEmail: 'ana@uct.cl', retadorNombre: 'Ana',
    retadoEmail: 'bea@uct.cl', retadoNombre: 'Beatriz'
  };
  context.verifyGoogleIdToken_ = () => 'bea@uct.cl';
  context.getChallengeFromFirestore_ = () => ({ ...challenge });
  context.updateChallengeInFirebase_ = () => true;
  context.releaseChallengeBooking_ = () => { released = true; return true; };
  context.notifyChallengeResponse_ = (_challenge, status) => { responseNotification = status; };

  const result = context.respondChallenge_({ id: challenge.id, accept: false, idToken: 'valid-token' });
  assert.equal(result.ok, true);
  assert.equal(released, true, 'el rechazo libera la reserva de cancha');
  assert.equal(responseNotification, 'rechazado', 'se informa al retador del rechazo');
}

function testSingleCalendarTaggingAndDetection() {
  assert.equal(context.getCourtName_('cec1'), 'CEC Cancha 1');
  assert.equal(context.getCourtName_('cec2'), 'CEC Cancha 2');
  assert.equal(context.getCourtName_('cjp1'), 'CJP Cancha 1');
  assert.equal(context.getCourtName_('cjp2'), 'CJP Cancha 2');

  const ev1 = { getTitle() { return '[CEC Cancha 2] Reserva UCTenis - Carlos'; }, getDescription() { return ''; }, getLocation() { return 'CEC Cancha 2'; } };
  assert.equal(context.detectCourtFromEvent_(ev1), 'cec2');

  const ev2 = { getTitle() { return 'Reserva UCTenis - Pedro'; }, getDescription() { return 'Cancha: CJP Cancha 1 (cjp1)\nUsuario: Pedro'; }, getLocation() { return ''; } };
  assert.equal(context.detectCourtFromEvent_(ev2), 'cjp1');

  const ev3 = { getTitle() { return '[CJP Cancha 2] Desafío UCTenis: Ana vs Bea'; }, getDescription() { return ''; }, getLocation() { return 'CJP Cancha 2'; } };
  assert.equal(context.detectCourtFromEvent_(ev3), 'cjp2');
}

function testCreateBookingCalendarEventFormat() {
  let createdTitle = '';
  let createdOptions = {};
  const mockCalendar = {
    createEvent(title, start, end, options) {
      createdTitle = title;
      createdOptions = options;
      return { getId() { return 'new-event-123'; } };
    }
  };
  context.CalendarApp = {
    getCalendarById(id) {
      assert.equal(id, 'e500541f01f115243cc82fdd8cb8af53885461cb6d91e8f6e2c22ed07557c23c@group.calendar.google.com');
      return mockCalendar;
    }
  };

  const booking = {
    id: 'cec1_2026-08-25_1800',
    courtId: 'cec1',
    date: '2026-08-25',
    slot: '18:00',
    name: 'David Silva',
    email: 'dsilva@uct.cl',
    rut: '12.345.678-9',
    userTypeLabel: 'Socio UCTenis'
  };

  const event = context.createBookingCalendarEvent_(booking);
  assert.equal(event.getId(), 'new-event-123');
  assert.equal(createdTitle, '[CEC Cancha 1] Reserva UCTenis - David Silva');
  assert.equal(createdOptions.location, 'CEC Cancha 1');
  assert.match(createdOptions.description, /Reserva-ID: cec1_2026-08-25_1800/);
  assert.match(createdOptions.description, /RUT: 12\.345\.678-9/);
  assert.match(createdOptions.description, /Cancha: CEC Cancha 1 \(cec1\)/);
  assert.match(createdOptions.description, /Tipo: Socio UCTenis/);
}

function testCourtDigestTableAndSecurityFormat() {
  const sampleBookings = [
    {
      slot: '18:00',
      courtName: 'CEC Cancha 1',
      nombre: 'David Silva',
      rut: '12.345.678-9',
      userTypeLabel: 'Socio UCTenis'
    },
    {
      slot: '19:30',
      courtName: 'CJP Cancha 2',
      nombre: 'María González',
      rut: '18.765.432-1',
      userTypeLabel: 'Funcionario UCT'
    }
  ];

  const htmlTable = context.buildCourtDigestTable_(sampleBookings);
  assert.match(htmlTable, /Hora/);
  assert.match(htmlTable, /Cancha/);
  assert.match(htmlTable, /Reservado por \/ Acceso/);
  assert.match(htmlTable, /18:00/);
  assert.match(htmlTable, /CEC Cancha 1/);
  assert.match(htmlTable, /David Silva/);
  assert.match(htmlTable, /RUT: 12\.345\.678-9/);
  assert.match(htmlTable, /Socio UCTenis/);
  assert.match(htmlTable, /CJP Cancha 2/);
  assert.match(htmlTable, /María González/);
  assert.match(htmlTable, /Funcionario UCT/);
}

function testConfirmResultBlocksSelfConfirmationButAllowsRival() {
  const baseChallenge = {
    id: 'chal-self', status: 'resultado_pendiente', tipo: 'ranking',
    retadorEmail: 'ana@uct.cl', retadorNombre: 'Ana', retadorId: 'p1',
    retadoEmail: 'bea@uct.cl', retadoNombre: 'Beatriz', retadoId: 'p2',
    marcador: '6-4,6-3', ganadorId: 'p1',
    resultadoIngresadoPorEmail: 'ana@uct.cl',
    fechaResultado: new Date().toISOString(),
    actualizado: new Date().toISOString(),
    rankingAplicado: ''
  };
  context.getChallengeFromFirestore_ = () => ({ ...baseChallenge });
  context.updateChallengeInFirebase_ = () => true;
  context.isAdminRequest_ = () => false;
  let rankingApplied = false;
  context.finalizeChallengeResult_ = () => { rankingApplied = true; return { ok: true, moved: true }; };

  context.verifyGoogleIdToken_ = () => 'ana@uct.cl'; // quien reportó el marcador
  const selfResult = context.confirmChallengeResult_({ id: 'chal-self', idToken: 'tok' });
  assert.equal(selfResult.ok, false);
  assert.match(selfResult.msg, /rival/i);
  assert.equal(rankingApplied, false, 'no debe aplicar ranking si se auto-confirma');

  context.verifyGoogleIdToken_ = () => 'bea@uct.cl'; // el rival
  const rivalResult = context.confirmChallengeResult_({ id: 'chal-self', idToken: 'tok' });
  assert.equal(rivalResult.ok, true);
  assert.equal(rankingApplied, true, 'el rival sí puede confirmar y mover el ranking');
}

function testWalkoverBlockedBeforeMatchTimeUnlessAdmin() {
  const futureDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
  const fecha = futureDate.toISOString().slice(0, 10);
  const challenge = {
    id: 'chal-wo', status: 'aceptado', tipo: 'ranking',
    retadorEmail: 'ana@uct.cl', retadorNombre: 'Ana', retadorId: 'p1',
    retadoEmail: 'bea@uct.cl', retadoNombre: 'Beatriz', retadoId: 'p2',
    fecha: fecha, slot: '18:00'
  };
  context.getChallengeFromFirestore_ = () => ({ ...challenge });
  context.updateChallengeInFirebase_ = () => true;
  context.verifyGoogleIdToken_ = () => 'ana@uct.cl';
  let rankingApplied = false;
  context.finalizeChallengeResult_ = () => { rankingApplied = true; return { ok: true }; };

  context.isAdminRequest_ = () => false;
  const denied = context.setChallengeWalkover_({ id: 'chal-wo', status: 'wo_retado', idToken: 'tok' });
  assert.equal(denied.ok, false);
  assert.match(denied.msg, /hora agendada/i);
  assert.equal(rankingApplied, false);

  context.isAdminRequest_ = () => true;
  const allowed = context.setChallengeWalkover_({ id: 'chal-wo', status: 'wo_retado', idToken: 'tok' });
  assert.equal(allowed.ok, true);
  assert.equal(rankingApplied, true, 'un admin sí puede declarar W.O. antes de la hora agendada');
}

function testSubmitResultBlocksResubmissionWhileDisputed() {
  const challenge = {
    id: 'chal-disputed', status: 'resultado_pendiente', tipo: 'ranking',
    retadorEmail: 'ana@uct.cl', retadorNombre: 'Ana', retadorId: 'p1',
    retadoEmail: 'bea@uct.cl', retadoNombre: 'Beatriz', retadoId: 'p2',
    fecha: '2026-01-01', slot: '18:00',
    resultadoReclamado: true, reclamoResultado: 'Marcador incorrecto.'
  };
  context.getChallengeFromFirestore_ = () => ({ ...challenge });
  context.updateChallengeInFirebase_ = () => true;
  context.verifyGoogleIdToken_ = () => 'ana@uct.cl';
  context.isAdminRequest_ = () => false;

  const result = context.submitChallengeResult_({ id: 'chal-disputed', marcador: '6-0,6-0', ganadorId: 'p1', idToken: 'tok' });
  assert.equal(result.ok, false);
  assert.match(result.msg, /reclamado/i);
}

function testAdminResolveChallengeDisputeAppliesRanking() {
  const challenge = {
    id: 'chal-resolve', status: 'resultado_pendiente', tipo: 'ranking',
    retadorEmail: 'ana@uct.cl', retadorNombre: 'Ana', retadorId: 'p1',
    retadoEmail: 'bea@uct.cl', retadoNombre: 'Beatriz', retadoId: 'p2',
    marcador: '6-4,6-3', ganadorId: 'p1',
    resultadoReclamado: true, reclamoResultado: 'Marcador incorrecto.',
    rankingAplicado: ''
  };
  context.getChallengeFromFirestore_ = () => ({ ...challenge });
  context.updateChallengeInFirebase_ = () => true;
  context.verifyGoogleIdToken_ = () => 'uctenisclub@gmail.com';
  let rankingApplied = false;
  context.finalizeChallengeResult_ = () => { rankingApplied = true; return { ok: true }; };

  context.isAdminRequest_ = () => false;
  const denied = context.adminResolveChallengeDispute_({ id: 'chal-resolve', ganadorId: 'p2', idToken: 'tok' });
  assert.equal(denied.ok, false, 'no admin no puede resolver disputas');

  context.isAdminRequest_ = () => true;
  const resolved = context.adminResolveChallengeDispute_({ id: 'chal-resolve', ganadorId: 'p2', idToken: 'tok' });
  assert.equal(resolved.ok, true);
  assert.equal(rankingApplied, true, 'resolver la disputa debe mover el ranking con el ganador definido por el admin');
}

function testExpiredChallengeReleasesCourtBooking() {
  const challenge = {
    id: 'chal-vencido', status: 'vencido', tipo: 'ranking',
    bookingId: 'cec1_2026-01-05_1800', courtId: 'cec1', eventId: '',
    retadorEmail: 'ana@uct.cl', retadorNombre: 'Ana',
    retadoEmail: 'bea@uct.cl', retadoNombre: 'Beatriz',
    actualizado: new Date().toISOString()
  };
  context.verifyGoogleIdToken_ = () => 'bea@uct.cl';
  context.getChallengeFromFirestore_ = () => ({ ...challenge });
  context.updateChallengeInFirebase_ = () => true;
  let released = false;
  context.releaseChallengeBooking_ = () => { released = true; return true; };

  const result = context.respondChallenge_({ id: challenge.id, accept: true, idToken: 'valid-token' });
  assert.equal(result.ok, false);
  assert.match(result.msg, /venció/i);
  assert.equal(released, true, 'un desafío vencido debe liberar la cancha reservada');
}

function testDailyBookingLimitFailsClosedOnFirestoreError() {
  context.getDatabaseBookingsForDate_ = () => ({ ok: false, msg: 'Firestore no disponible' });
  const result = context.getUserBookingsForDate_('jugador@uct.cl', '2026-08-20', 'tok');
  assert.equal(result.ok, false, 'un error de Firestore debe propagarse, no interpretarse como 0 reservas');
}

function testValidateChallengeCreationRejectsSelfChallenge() {
  const result = context.validateChallengeCreation_({
    tipo: 'amistoso',
    status: 'pendiente',
    retadorId: 'p1', retadorNombre: 'Ana', retadorEmail: 'ana@uct.cl',
    retadoId: 'p1', retadoNombre: 'Ana', retadoEmail: 'ana@uct.cl'
  });
  assert.equal(result.ok, false);
  assert.match(result.msg, /a ti mismo/i);
}

function testValidateLeagueRejectsPureAdmin() {
  const result = context.validateChallengeCreation_({
    tipo: 'liga',
    status: 'pendiente',
    retadorId: 'admin', retadorNombre: 'UCTenis Club', retadorEmail: 'uctenisclub@gmail.com',
    retadoId: 'p2', retadoNombre: 'Beatriz', retadoEmail: 'bea@uct.cl'
  });
  assert.equal(result.ok, false);
  assert.match(result.msg, /administradora.*participa/i);
}

function testValidateChallengeCreationBlocksDuplicateFriendlyInvite() {
  const existing = {
    id: 'chal-existing', status: 'pendiente', tipo: 'amistoso',
    retadorId: 'p1', retadorNombre: 'Ana', retadorEmail: 'ana@uct.cl',
    retadoId: 'p2', retadoNombre: 'Beatriz', retadoEmail: 'bea@uct.cl',
    genero: 'F', fecha: '2026-08-25', cancha: 'CEC 1', marcador: '', ganadorId: '',
    creado: new Date().toISOString(), actualizado: new Date().toISOString()
  };
  context.listChallengesFromFirestore_ = () => [existing];

  const result = context.validateChallengeCreation_({
    id: 'chal-new', tipo: 'amistoso', status: 'pendiente',
    retadorId: 'p1', retadorNombre: 'Ana', retadorEmail: 'ana@uct.cl',
    retadoId: 'p2', retadoNombre: 'Beatriz', retadoEmail: 'bea@uct.cl'
  });
  assert.equal(result.ok, false);
  assert.match(result.msg, /invitación sin resolver/i);
}

function testDetectCourtFromEventStrictModeFailsClosed() {
  const ambiguousEvent = { getTitle() { return 'Mantenimiento de cancha'; }, getDescription() { return ''; }, getLocation() { return ''; } };
  assert.equal(context.detectCourtFromEvent_(ambiguousEvent), 'cjp1', 'modo no-estricto nunca debe asumir una cancha CEC bloqueada; cae a cjp1');
  assert.equal(context.detectCourtFromEvent_(ambiguousEvent, true), null, 'modo estricto no debe adivinar la cancha para no liberar otras 3 por error');
}

function testRankingCommitUpdatesPositionsAndResultTogether() {
  const challenge = {
    id: 'chal-rank', genero: 'F', tipo: 'ranking', status: 'completado',
    retadorId: 'p2', retadoId: 'p1', ganadorId: 'p2'
  };
  const fresh = { ...context };
  vm.createContext(fresh);
  vm.runInContext(fs.readFileSync('apps_script_backend.js', 'utf8'), fresh);
  fresh.listAllFirebasePlayerDocs_ = () => [
    { id: 'p1', nombre: 'Ana', genero: 'F', posicion: 1 },
    { id: 'p2', nombre: 'Bea', genero: 'F', posicion: 2 }
  ];
  let commit;
  fresh.UrlFetchApp = { fetch(url, options) {
    assert.match(url, /documents:commit$/);
    commit = JSON.parse(options.payload);
    return { getResponseCode() { return 200; } };
  } };
  const result = fresh.finalizeChallengeResult_(challenge, { status: 'completado' });
  assert.equal(result.ok, true);
  assert.equal(result.moved, true);
  assert.equal(commit.writes.length, 3);
  assert.match(commit.writes[0].update.name, /ranking_players\/p2$/);
  assert.equal(Number(commit.writes[0].update.fields.posicion.integerValue), 1);
  assert.match(commit.writes[2].update.name, /ranking_challenges\/chal-rank$/);
  assert.ok(commit.writes[2].update.fields.rankingAplicado.stringValue);
}

function testLeagueRecordAndConfirmUseOnlyFirestore() {
  sentEmails.length = 0;
  const freshCtx = {
    console, Date, Math, JSON, String, Number, Boolean, Array, Object, RegExp, Error, encodeURIComponent, setTimeout,
    MailApp: { sendEmail(message) { sentEmails.push(message); } },
    PropertiesService: context.PropertiesService,
    Utilities: context.Utilities,
    Session: context.Session,
    ScriptApp: context.ScriptApp,
    LockService: context.LockService,
    ContentService: context.ContentService
  };
  vm.createContext(freshCtx);
  vm.runInContext(fs.readFileSync('apps_script_backend.js', 'utf8'), freshCtx);

  const fsStore = new Map();
  const scheduled = {
    id: 'chal-league-ro',
    retadorId: 'm001', retadorNombre: 'Ana Perez', retadorEmail: 'ana@uct.cl',
    retadoId: 'm002', retadoNombre: 'Bea Soto', retadoEmail: 'bea@uct.cl',
    genero: 'F', fecha: '2026-12-10', cancha: 'CJP Cancha 1', status: 'aceptado',
    marcador: '', ganadorId: '', creado: '2026-12-09T10:00:00.000Z', actualizado: '2026-12-09T10:00:00.000Z',
    slot: '18:00', courtId: 'cjp1', eventId: '', bookingId: '', tipo: 'liga',
    fechaResultado: '', resultadoIngresadoPor: '', resultadoIngresadoPorEmail: '',
    fechaConfirmacion: '', confirmadoPor: '', resultadoReclamado: false,
    reclamoResultado: '', fechaReclamo: '', reclamadoPor: '', rankingAplicado: ''
  };
  fsStore.set(scheduled.id, { ...scheduled });

  Object.defineProperty(freshCtx, 'SpreadsheetApp', {
    get() { assert.fail('El backend no debe consultar Google Sheets'); }
  });
  freshCtx.listChallengesFromFirestore_ = () => Array.from(fsStore.values()).map(d => freshCtx.challengeFromFirestore_(d, d.id));
  freshCtx.getChallengeFromFirestore_ = id => fsStore.has(id) ? freshCtx.challengeFromFirestore_(fsStore.get(id), id) : null;
  freshCtx.saveChallengeToFirestore_ = (ch, extra) => {
    const saved = Object.assign({}, freshCtx.publicChallenge_(ch), { retadorEmail: ch.retadorEmail, retadoEmail: ch.retadoEmail }, extra || {});
    fsStore.set(ch.id, saved);
    return { ok: true, challenge: saved };
  };
  freshCtx.updateChallengeInFirebase_ = (id, fields) => {
    if (!fsStore.has(id)) return false;
    fsStore.set(id, Object.assign({}, fsStore.get(id), fields));
    return true;
  };
  freshCtx.isAdminRequest_ = () => false;
  freshCtx.isLeagueAdminRequest_ = () => false;

  // 1. Jugador anota resultado en Firestore.
  freshCtx.verifyGoogleIdToken_ = () => 'ana@uct.cl';
  const rec = freshCtx.leagueRecordResult_({
    idToken: 'tok',
    playerA: { id: 'm001', nombre: 'Ana Perez', email: 'ana@uct.cl' },
    playerB: { id: 'm002', nombre: 'Bea Soto', email: 'bea@uct.cl' },
    sets: [{ a: 6, b: 3 }, { a: 6, b: 4 }],
    fecha: '2026-12-10',
    genero: 'F',
    temporada: '2026',
    temporadaInicio: '2026-09-01',
    ligaFecha: 1
  });
  assert.equal(rec.ok, true, 'anotar resultado de liga debe funcionar desde Firestore');
  assert.equal(rec.pending, true);
  assert.equal(fsStore.get(scheduled.id).status, 'resultado_pendiente');
  assert.equal(fsStore.get(scheduled.id).marcador, '6-3, 6-4');
  assert.equal(sentEmails.length, 2);

  // 2. Un segundo intento duplicado debe detectar el resultado guardado en Firestore.
  const dup = freshCtx.leagueRecordResult_({
    idToken: 'tok',
    playerA: { id: 'm001', nombre: 'Ana Perez', email: 'ana@uct.cl' },
    playerB: { id: 'm002', nombre: 'Bea Soto', email: 'bea@uct.cl' },
    sets: [{ a: 6, b: 0 }, { a: 6, b: 0 }],
    fecha: '2026-12-10',
    genero: 'F',
    temporada: '2026',
    temporadaInicio: '2026-09-01',
    ligaFecha: 1
  });
  assert.equal(dup.ok, false);
  assert.match(dup.msg, /ya tiene un resultado/i);

  // 3. El rival confirma el resultado guardado. Ana (3ª) le gana a Bea (2ª):
  //    el partido de liga también mueve la escalerilla y Ana toma el 2º lugar.
  freshCtx.listAllFirebasePlayerDocs_ = () => [
    { id: 'm000', nombre: 'Caro Diaz', genero: 'F', posicion: 1 },
    { id: 'm002', nombre: 'Bea Soto', genero: 'F', posicion: 2 },
    { id: 'm001', nombre: 'Ana Perez', genero: 'F', posicion: 3 }
  ];
  let commit;
  freshCtx.UrlFetchApp = { fetch(url, options) {
    assert.match(url, /documents:commit$/);
    commit = JSON.parse(options.payload);
    commit.writes.filter(w => /ranking_challenges\//.test(w.update.name)).forEach(w => {
      const id = w.update.name.split('/').pop();
      const fields = {};
      Object.keys(w.update.fields).forEach(k => { fields[k] = w.update.fields[k].stringValue; });
      fsStore.set(id, Object.assign({}, fsStore.get(id), fields));
    });
    return { getResponseCode() { return 200; } };
  } };
  freshCtx.verifyGoogleIdToken_ = () => 'bea@uct.cl';
  const conf = freshCtx.confirmChallengeResult_({ id: scheduled.id, idToken: 'tok', confirmadoPor: 'bea@uct.cl' });
  assert.equal(conf.ok, true, 'confirmar resultado debe leer el estado más reciente desde Firestore');
  assert.equal(conf.challenge.status, 'completado');
  assert.equal(fsStore.get(scheduled.id).status, 'completado');
  assert.ok(commit, 'la liga debe mover la escalerilla');
  const positions = {};
  commit.writes.filter(w => /ranking_players\//.test(w.update.name)).forEach(w => {
    positions[w.update.name.split('/').pop()] = Number(w.update.fields.posicion.integerValue);
  });
  assert.deepEqual(positions, { m001: 2, m002: 3 }, 'Ana sube al 2º y Bea baja al 3º');
}

function testWhichMatchesMoveTheLadder() {
  const moves = context.challengeMovesLadder_;
  assert.equal(moves({ tipo: 'ranking', status: 'completado' }), true);
  assert.equal(moves({ tipo: 'ranking', status: 'wo_retado' }), true);
  assert.equal(moves({ tipo: 'ranking', status: 'wo_retador' }), false);
  assert.equal(moves({ tipo: 'liga', status: 'completado' }), true);
  assert.equal(moves({ tipo: 'liga', status: 'wo_retado' }), true);
  assert.equal(moves({ tipo: 'liga', status: 'wo_retador' }), true, 'en liga cuenta el W.O. de cualquiera');
  assert.equal(moves({ tipo: 'liga', status: 'resultado_pendiente' }), false);
  assert.equal(moves({ tipo: 'amistoso', status: 'completado' }), false);
  assert.equal(moves({ tipo: 'campeonato', status: 'completado' }), false);
}

assert.equal(context.bookingDocumentId_('CEC1', '2026-08-20', '18:00'), 'cec1_2026-08-20_1800');
testSharedCalendarInvitation();
testPendingCalendarCarriesBothGuests();
testRetryCounterAndAdminAlert();
testChallengeRequestAuthentication();
testResultNotifiesBothPlayers();
testRejectedChallengeReleasesCourtAndNotifiesChallenger();
testSingleCalendarTaggingAndDetection();
testCreateBookingCalendarEventFormat();
testCourtDigestTableAndSecurityFormat();
testConfirmResultBlocksSelfConfirmationButAllowsRival();
testWalkoverBlockedBeforeMatchTimeUnlessAdmin();
testSubmitResultBlocksResubmissionWhileDisputed();
testAdminResolveChallengeDisputeAppliesRanking();
testExpiredChallengeReleasesCourtBooking();
testDailyBookingLimitFailsClosedOnFirestoreError();
testValidateChallengeCreationRejectsSelfChallenge();
testValidateLeagueRejectsPureAdmin();
testValidateChallengeCreationBlocksDuplicateFriendlyInvite();
testDetectCourtFromEventStrictModeFailsClosed();
testRankingCommitUpdatesPositionsAndResultTogether();
testLeagueRecordAndConfirmUseOnlyFirestore();
testWhichMatchesMoveTheLadder();
console.log('backend_logic.test.js: OK');
