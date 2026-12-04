/* QVet_HCVC: la base y la contraseña permanecen en el servidor privado. */
const $ = selector => document.querySelector(selector);
const state = { index: [], byNHC: new Map(), selected: null, patient: null, limit: 80, visitLimit: 80, matches: [], requestId: 0, token: null, clinicalHits: null, clinicalStatus: '', clinicalLimited: false, clinicalRequestId: 0, clinicalAbort: null };
const API_BASE = '/qvet_hcvc/api';
const value = item => String(item ?? '').trim();
const fold = item => value(item).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
const escapeRawHTML = item => String(item ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const escapeHTML = item => escapeRawHTML(value(item));
const number = item => { const match = value(item).replace(',', '.').match(/\d+(?:\.\d+)?/); return match ? Number(match[0]) : null; };
const dateKey = item => value(item).replace(' ', 'T');
const formatDate = (item, withTime = false) => { const raw = dateKey(item); if (!raw) return 'Sin fecha'; const d = new Date(raw); return Number.isNaN(d.getTime()) ? value(item) : new Intl.DateTimeFormat('es-ES', {dateStyle:'medium', ...(withTime && raw.includes('T') ? {timeStyle:'short'} : {})}).format(d); };
const petBadge = species => { const kind = fold(species); if (kind.startsWith('can') || kind.includes('perro')) return '<span class="pet-badge" aria-label="Perro">🐕 Perro</span>'; if (kind.startsWith('fel') || kind.includes('gato')) return '<span class="pet-badge" aria-label="Gato">🐈 Gato</span>'; return ''; };
function highlightedSnippet(snippet) {
  let highlighted = false;
  return String(snippet ?? '').split(/([\x01\x02])/).map(part => { if (part === '\x01') { highlighted = true; return ''; } if (part === '\x02') { highlighted = false; return ''; } return highlighted ? `<mark>${escapeRawHTML(part)}</mark>` : escapeRawHTML(part); }).join('');
}
let toastTimer;
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3200); }

async function apiFetch(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {cache:'no-store',...options,headers:{...(options.body ? {'Content-Type':'application/json'} : {}),Authorization:`Bearer ${state.token}`,...options.headers}});
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { showLogin('La sesión ha caducado. Vuelve a entrar.'); throw new Error('Sesión caducada'); }
  if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
  return data;
}
function metadata(patient) {
  const visits = patient.visitas || [];
  return {nhc:value(patient.NHC),nombre:value(patient.PACIENTE),propietario:value(patient.CLIENTE),especie:value(patient.ESPECIE),raza:value(patient.RAZA),sexo:value(patient.SEXO),edad:value(patient.EDAD),nacimiento:value(patient.FECHANACIMIENTO),ultima:value(visits.at(-1)?.FechaVisita),visitas:visits.length};
}
function updateIndex(patient) {
  const old = state.byNHC.get(value(patient.NHC));
  const next = metadata(patient);
  if (old) Object.assign(old, next); else {state.index.push(next); state.byNHC.set(next.nhc, next);}
}
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('qvet-theme', theme);
  const dark = theme === 'dark';
  $('#themeButton').textContent = dark ? '☀' : '☾';
  $('#themeButton').setAttribute('aria-label', dark ? 'Activar modo claro' : 'Activar modo oscuro');
}

function filters() {
  return {q:fold($('#searchInput').value),species:$('#speciesFilter').value,sex:$('#sexFilter').value,breed:$('#breedFilter').value,min:$('#ageMin').value === '' ? null : Number($('#ageMin').value),max:$('#ageMax').value === '' ? null : Number($('#ageMax').value)};
}
function matchesPatient(p, f, omit = '') {
  if (f.q && ![p.nombre,p.nhc,p.propietario].some(x => fold(x).includes(f.q))) return false;
  if (omit !== 'species' && f.species && p.especie !== f.species) return false;
  if (omit !== 'sex' && f.sex && p.sexo !== f.sex) return false;
  if (omit !== 'breed' && f.breed && p.raza !== f.breed) return false;
  const age = number(p.edad);
  if (f.min !== null && (age === null || age < f.min)) return false;
  if (f.max !== null && (age === null || age > f.max)) return false;
  return true;
}
function updateFacet(id, key, omit, allLabel, f) {
  const select = $(id), old = select.value;
  const values = [...new Set(state.index.filter(p => matchesPatient(p, f, omit)).map(p => p[key]).filter(Boolean))].sort((a,b) => a.localeCompare(b,'es',{numeric:true}));
  select.replaceChildren(new Option(allLabel,''), ...values.map(v => new Option(v,v)));
  select.value = values.includes(old) ? old : '';
}
function renderFilters() {
  const f = filters();
  updateFacet('#speciesFilter','especie','species','Todas',f);
  updateFacet('#sexFilter','sexo','sex','Todos',f);
  updateFacet('#breedFilter','raza','breed','Todas',f);
  const n = [$('#speciesFilter').value,$('#sexFilter').value,$('#breedFilter').value,$('#ageMin').value,$('#ageMax').value].filter(Boolean).length;
  $('#activeFilterCount').hidden = !n; $('#activeFilterCount').textContent = n;
}
function renderList() {
  const f = filters(), sort = $('#sortSelect').value, clinicalQuery = value($('#clinicalSearchInput').value);
  const hits = clinicalQuery ? state.clinicalHits : null;
  state.matches = state.index.filter(p => matchesPatient(p,f) && (!clinicalQuery || (hits && hits.has(p.nhc))));
  state.matches.sort((a,b) => sort === 'relevance' && hits ? hits.get(a.nhc).rank - hits.get(b.nhc).rank : sort === 'name' ? a.nombre.localeCompare(b.nombre,'es',{numeric:true}) : sort === 'nhc' ? a.nhc.localeCompare(b.nhc,'es',{numeric:true}) : b.ultima.localeCompare(a.ultima) || a.nombre.localeCompare(b.nombre,'es'));
  $('#patientCount').textContent = state.index.length.toLocaleString('es-ES');
  $('#resultsCount').textContent = state.clinicalStatus === 'loading' ? 'Buscando en historias…' : `${state.matches.length.toLocaleString('es-ES')}${clinicalQuery && state.clinicalLimited ? '+' : ''} resultados`;
  const visible = state.matches.slice(0,state.limit);
  $('#patientList').innerHTML = visible.length ? visible.map(p => { const hit = hits?.get(p.nhc); return `<button class="patient-item ${p.nhc === state.selected ? 'active' : ''}" type="button" data-nhc="${escapeHTML(p.nhc)}"><span class="patient-row"><span class="patient-title">${petBadge(p.especie)}<span class="patient-name">${escapeHTML(p.nombre || 'Sin nombre')}</span></span><span class="patient-nhc">NHC ${escapeHTML(p.nhc)}</span></span><span class="patient-owner">${escapeHTML(p.propietario || 'Propietario sin registrar')}</span><span class="patient-sub">${escapeHTML([p.especie,p.raza,p.sexo].filter(Boolean).join(' · ') || 'Datos sin registrar')} · ${p.visitas} ${p.visitas === 1 ? 'visita' : 'visitas'}</span>${hit ? `<span class="clinical-preview"><span class="clinical-preview-label">Visita · ${escapeHTML(formatDate(hit.fecha,true))}</span>${highlightedSnippet(hit.fragmento)}</span>` : ''}</button>`; }).join('') : `<p class="no-results">${state.clinicalStatus === 'loading' ? 'Buscando en las historias clínicas…' : clinicalQuery ? 'No hay historias que coincidan. Prueba otras palabras o filtros.' : 'No hay pacientes con estos criterios.'}</p>`;
  $('#moreResults').hidden = state.matches.length <= state.limit;
}
function rerenderSearch() { renderFilters(); renderList(); }
let searchTimer;
function scheduleSearch() { clearTimeout(searchTimer); searchTimer = setTimeout(() => {state.limit = 80; rerenderSearch();},90); }
let clinicalTimer;
async function searchClinical() {
  const query = value($('#clinicalSearchInput').value);
  const id = ++state.clinicalRequestId;
  state.clinicalAbort?.abort(); state.clinicalAbort = null;
  state.clinicalHits = null; state.clinicalLimited = false; state.limit = 80;
  if (!query) { state.clinicalStatus = ''; $('#clinicalSearchHint').textContent = 'Busca palabras dentro de las visitas, no en nombres ni propietarios.'; rerenderSearch(); return; }
  if (!/[\p{L}\p{N}]{2,}/u.test(query)) { state.clinicalStatus = 'short'; $('#clinicalSearchHint').textContent = 'Escribe al menos dos letras o números.'; rerenderSearch(); return; }
  state.clinicalStatus = 'loading'; $('#clinicalSearchHint').textContent = 'Buscando solo en diagnóstico, anamnesis y tratamiento…'; rerenderSearch();
  const controller = new AbortController(); state.clinicalAbort = controller;
  try {
    const data = await apiFetch(`/buscar?q=${encodeURIComponent(query)}`, {signal:controller.signal});
    if (id !== state.clinicalRequestId) return;
    state.clinicalHits = new Map(data.resultados.map((hit, rank) => [hit.nhc, {...hit, rank}]));
    state.clinicalLimited = !!data.limitado;
    state.clinicalStatus = '';
    $('#clinicalSearchHint').textContent = data.limitado ? 'Hay más coincidencias: añade otra palabra para afinar la búsqueda.' : 'Coincidencias encontradas dentro del texto de las visitas.';
  } catch (error) {
    if (id !== state.clinicalRequestId || error.name === 'AbortError') return;
    state.clinicalStatus = 'error';
    $('#clinicalSearchHint').textContent = `No se pudo buscar: ${error.message}`;
  } finally { if (id === state.clinicalRequestId) { state.clinicalAbort = null; rerenderSearch(); } }
}
function scheduleClinicalSearch() {
  clearTimeout(clinicalTimer);
  if (!value($('#clinicalSearchInput').value)) { searchClinical(); return; }
  state.clinicalAbort?.abort(); state.clinicalAbort = null;
  state.clinicalHits = null; state.clinicalStatus = 'loading'; state.clinicalLimited = false;
  state.limit = 80;
  if (value($('#clinicalSearchInput').value)) $('#sortSelect').value = 'relevance';
  rerenderSearch();
  clinicalTimer = setTimeout(searchClinical, 350);
}

async function loadPatient(nhc) {
  const id = ++state.requestId;
  state.selected = nhc; state.patient = null; state.visitLimit = 80;
  $('#emptyState').hidden = false; $('#emptyState').querySelector('h2').textContent = 'Cargando historia…'; $('#patientDetail').hidden = true;
  renderList();
  try {
    const patient = await apiFetch(`/paciente/${encodeURIComponent(nhc)}`);
    if (!patient) throw new Error('No se encontró la historia en el servidor');
    if (id !== state.requestId) return;
    state.patient = patient;
    $('#visitSearch').value = '';
    renderDetail();
    renderList();
    if (window.innerWidth < 740) $('#patientDetail').scrollIntoView({behavior:'smooth',block:'start'});
  } catch (error) { if (id !== state.requestId) return; $('#emptyState').querySelector('h2').textContent = 'No se pudo cargar la historia'; toast(error.message); }
}
function info(label, content) { return value(content) ? `<div class="info-item"><div class="label">${escapeHTML(label)}</div><div class="value">${escapeHTML(content)}</div></div>` : ''; }
function renderDetail() {
  const p = state.patient;
  $('#emptyState').hidden = !!p; $('#patientDetail').hidden = !p;
  if (!p) return;
  const visits = p.visitas || [], latest = visits.at(-1);
  $('#detailNHC').textContent = `NHC ${value(p.NHC)}`;
  $('#detailSpecies').textContent = [p.ESPECIE,p.RAZA].filter(Boolean).join(' · ') || 'Paciente veterinario';
  $('#detailName').textContent = value(p.PACIENTE) || 'Sin nombre';
  $('#detailMeta').textContent = [p.SEXO, p.EDAD ? `${p.EDAD} años` : '', p.CLIENTE ? `Propietario: ${p.CLIENTE}` : ''].filter(Boolean).join(' · ');
  $('#summaryCards').innerHTML = `<div class="card"><div class="label">Última visita</div><div class="value">${escapeHTML(formatDate(latest?.FechaVisita))}</div></div><div class="card"><div class="label">Visitas</div><div class="value">${visits.length.toLocaleString('es-ES')}</div></div><div class="card"><div class="label">Microchip</div><div class="value">${escapeHTML(p.chip || 'Sin registrar')}</div></div>`;
  $('#patientGrid').innerHTML = [info('Nombre',p.PACIENTE),info('NHC',p.NHC),info('Especie',p.ESPECIE),info('Raza',p.RAZA),info('Sexo',p.SEXO),info('Edad',p.EDAD),info('Fecha de nacimiento',p.FECHANACIMIENTO),info('Microchip',p.chip),info('Clínica',p.CLINICA)].join('') || '<p class="subtle">Sin datos de reseña.</p>';
  $('#ownerGrid').innerHTML = [info('Propietario',p.CLIENTE),info('NIF',p.NIF),info('Teléfono',p.TELEFONO1),info('Otro teléfono',p.TELEFONO2),info('SMS',p.telsms),info('Correo',p.EMAIL),info('Dirección',p.direccion1),info('Código postal',p.cp),info('Población',p.clientepoblacion),info('Provincia',p.clienteprovincia)].join('') || '<p class="subtle">Sin datos de contacto.</p>';
  $('#visitCount').textContent = visits.length.toLocaleString('es-ES');
  renderVisits();
}
function renderVisits() {
  const p = state.patient; if (!p) return;
  const query = fold($('#visitSearch').value);
  const found = (p.visitas || []).filter(v => !query || Object.values(v).some(x => fold(x).includes(query)));
  const ordered = [...found].sort((a,b) => dateKey(a.FechaVisita).localeCompare(dateKey(b.FechaVisita)) * ($('#visitSort').value === 'oldest' ? 1 : -1));
  $('#visitMatches').textContent = query ? `${found.length} de ${p.visitas.length}` : '';
  $('#visitTimeline').innerHTML = ordered.slice(0,state.visitLimit).map(v => {
    const blocks = [['Diagnóstico',v.Diagnostico],['Anamnesis',v.Anamnesis],['Tratamiento',v.tratamiento]];
    const extras = Object.entries(v).filter(([k,val]) => !['FechaVisita','TipoVisita','Responsable','Diagnostico','Anamnesis','tratamiento'].includes(k) && value(val));
    return `<article class="visit"><div class="visit-top"><div><h4>${escapeHTML(v.TipoVisita || 'Visita clínica')}</h4><div class="visit-info">${v.Responsable ? `<span class="tag">${escapeHTML(v.Responsable)}</span>` : ''}</div></div><time class="visit-date">${escapeHTML(formatDate(v.FechaVisita,true))}</time></div>${blocks.filter(([,val]) => value(val)).map(([label,val]) => `<div class="visit-block"><strong>${label}</strong><p>${escapeHTML(val)}</p></div>`).join('')}${extras.map(([key,val]) => `<div class="visit-block"><strong>${escapeHTML(key)}</strong><p>${escapeHTML(val)}</p></div>`).join('')}</article>`;
  }).join('') || '<p class="no-results">No hay visitas que coincidan con esa búsqueda.</p>';
  $('#moreVisits').hidden = ordered.length <= state.visitLimit;
}
function copyText(patient) {
  const p = patient, visits = [...(p.visitas || [])].sort((a,b) => dateKey(a.FechaVisita).localeCompare(dateKey(b.FechaVisita)));
  const fields = [['Paciente',p.PACIENTE],['NHC',p.NHC],['Especie',p.ESPECIE],['Raza',p.RAZA],['Sexo',p.SEXO],['Edad',p.EDAD],['Fecha de nacimiento',p.FECHANACIMIENTO],['Microchip',p.chip],['Propietario',p.CLIENTE],['NIF',p.NIF],['Teléfono',p.TELEFONO1],['Otro teléfono',p.TELEFONO2],['Email',p.EMAIL],['Dirección',p.direccion1],['Código postal',p.cp],['Población',p.clientepoblacion],['Provincia',p.clienteprovincia],['Clínica',p.CLINICA]];
  const heading = `QVet_HCVC · Historia clínica\n${fields.filter(([,v]) => value(v)).map(([k,v]) => `${k}: ${value(v)}`).join('\n')}`;
  const body = visits.map((v,i) => `\n\nVISITA ${i+1} · ${formatDate(v.FechaVisita,true)}\n${Object.entries(v).filter(([key,val]) => key !== 'FechaVisita' && value(val)).map(([key,val]) => `${key}: ${value(val)}`).join('\n')}`).join('');
  return `${heading}\n\n${visits.length} visitas${body}`;
}
async function copyHistory() {
  if (!state.patient) return;
  const text = copyText(state.patient);
  try { await navigator.clipboard.writeText(text); toast('Historial completo copiado'); }
  catch { const el = document.createElement('textarea'); el.value = text; document.body.append(el); el.select(); const ok = document.execCommand('copy'); el.remove(); toast(ok ? 'Historial completo copiado' : 'El navegador no permitió copiar'); }
}
function openPatientForm() {
  if (!state.patient) return;
  const form = $('#patientForm'); form.reset();
  for (const input of form.querySelectorAll('[name]')) input.value = value(state.patient[input.name]);
  $('#patientDialog').showModal();
}
function openVisitForm() {
  const form = $('#visitForm'); form.reset();
  const now = new Date(Date.now() - new Date().getTimezoneOffset()*60000);
  form.elements.FechaVisita.value = now.toISOString().slice(0,16);
  $('#visitDialog').showModal();
}
async function persistPatient(next) {
  try { await apiFetch(`/paciente/${encodeURIComponent(next.NHC)}`,{method:'PUT',body:JSON.stringify(next)}); state.patient = next; updateIndex(next); $('#dataStatus').textContent = 'Cambios guardados en Contabo'; rerenderSearch(); renderDetail(); if (value($('#clinicalSearchInput').value)) searchClinical(); toast('Cambios guardados en el servidor'); return true; }
  catch (error) { toast(`No se pudo guardar: ${error.message}`); return false; }
}
function showLogin(message = '') {
  clearTimeout(clinicalTimer); state.clinicalAbort?.abort(); state.clinicalAbort = null; state.clinicalRequestId++;
  state.token = null; state.index = []; state.byNHC = new Map(); state.patient = null; state.selected = null;
  state.clinicalHits = null; state.clinicalStatus = ''; state.clinicalLimited = false;
  $('#searchInput').value = ''; $('#clinicalSearchInput').value = '';
  $('#clinicalSearchHint').textContent = 'Busca palabras dentro de las visitas, no en nombres ni propietarios.';
  $('#appShell').hidden = true; $('#loginScreen').hidden = false;
  $('#loginError').textContent = message; $('#loginError').hidden = !message;
  $('#passwordInput').value = '';
  $('#passwordInput').focus();
}
async function loadIndex() {
  const data = await apiFetch('/index');
  state.index = data.pacientes;
  state.byNHC = new Map(state.index.map(p => [p.nhc,p]));
  $('#dataStatus').textContent = `${state.index.length.toLocaleString('es-ES')} historias disponibles`;
  rerenderSearch();
}
async function login(event) {
  event.preventDefault();
  $('#loginError').hidden = true; $('#loginButton').disabled = true; $('#loginButton').textContent = 'Entrando…';
  try {
    const response = await fetch(`${API_BASE}/login`,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('#passwordInput').value})});
    const data = await response.json();
    $('#passwordInput').value = '';
    if (!response.ok) throw new Error(data.error || 'No se pudo acceder');
    state.token = data.token;
    await loadIndex();
    $('#loginScreen').hidden = true; $('#appShell').hidden = false;
  } catch (error) { state.token = null; $('#loginError').textContent = error.message; $('#loginError').hidden = false; }
  finally { $('#loginButton').disabled = false; $('#loginButton').textContent = 'Entrar'; }
}
async function logout() {
  try { await apiFetch('/logout',{method:'POST'}); } catch { /* Se cierra localmente igualmente. */ }
  showLogin();
}
function bindEvents() {
  $('#loginForm').addEventListener('submit',login);
  $('#logoutButton').addEventListener('click',logout);
  $('#themeButton').addEventListener('click',() => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  for (const id of ['searchInput','speciesFilter','sexFilter','breedFilter','ageMin','ageMax']) for (const event of ['input','change']) $( `#${id}` ).addEventListener(event,scheduleSearch);
  $('#clinicalSearchInput').addEventListener('input',scheduleClinicalSearch);
  $('#sortSelect').addEventListener('change',renderList);
  $('#clearFilters').addEventListener('click',() => { for (const id of ['speciesFilter','sexFilter','breedFilter','ageMin','ageMax']) $(`#${id}`).value = ''; scheduleSearch(); });
  $('#patientList').addEventListener('click',event => { const button = event.target.closest('[data-nhc]'); if (button) loadPatient(button.dataset.nhc); });
  $('#moreResults').addEventListener('click',() => {state.limit += 80; renderList();});
  $('#visitSearch').addEventListener('input',() => {state.visitLimit = 80; renderVisits();});
  $('#visitSort').addEventListener('change',() => {localStorage.setItem('qvet-visit-sort',$('#visitSort').value);renderVisits();});
  $('#moreVisits').addEventListener('click',() => {state.visitLimit += 80; renderVisits();});
  $('#copyHistoryButton').addEventListener('click',copyHistory);
  $('#editPatientButton').addEventListener('click',openPatientForm);
  $('#newVisitButton').addEventListener('click',openVisitForm);
  document.querySelectorAll('.dialog-close').forEach(button => button.addEventListener('click',() => button.closest('dialog').close()));
  $('#patientForm').addEventListener('submit',async event => { event.preventDefault(); if (!state.patient) return; const next = {...state.patient,...Object.fromEntries(new FormData(event.currentTarget))}; next.NHC = state.patient.NHC; if (await persistPatient(next)) $('#patientDialog').close(); });
  $('#visitForm').addEventListener('submit',async event => { event.preventDefault(); if (!state.patient) return; const visit = Object.fromEntries(new FormData(event.currentTarget)); const next = {...state.patient,visitas:[...(state.patient.visitas || []),visit].sort((a,b) => dateKey(a.FechaVisita).localeCompare(dateKey(b.FechaVisita)))}; if (await persistPatient(next)) $('#visitDialog').close(); });
}
async function init() {
  setTheme(localStorage.getItem('qvet-theme') === 'dark' ? 'dark' : 'light');
  $('#visitSort').value = localStorage.getItem('qvet-visit-sort') === 'oldest' ? 'oldest' : 'newest';
  bindEvents();
  showLogin();
}
init();
