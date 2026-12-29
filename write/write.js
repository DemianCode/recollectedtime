/* The writing page for Recollections.
   Drafts live in a private repo. Only published memories are copied to the public one.
   Everything is saved on this device first, then synced, so it works with no reception. */
{
/* ---------- 1. Settings you can change ---------- */
const OWNER = 'DemianCode';
const SITE = 'recollectedtime';                  // public repo, the website
const DRAFTS = 'recollectedtime-drafts';         // private repo, everything you write
const FILE = 'memories.json';                    // same file name in both
const SITE_URL = 'https://demiancode.github.io/recollectedtime/';
const LIMIT = 140;

const FEELINGS = /\b(sad\w*|happ(?:y|ily|ier|iest|iness)|ang(?:ry|er|rily)|lonel\w*|afraid|scared|fear\w*|anxi\w*|nervous\w*|love[ds]?|loving|hate[ds]?|miss(?:ed|ing)?|regret\w*|guilt\w*|asham\w*|proud\w*|jealous\w*|heartbr\w*|joy\w*|excit\w*|nostalgi\w*|grie[fv]\w*|hopeful\w*|hopeless\w*|upset|feel(?:s|ing|ings)?|felt)\b/gi;
const DATES = /\b(?:19|20)\d\d\b|\b\d{1,2}[\/.]\d{1,2}(?:[\/.]\d{2,4})?\b|\b(?:January|February|March|April|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Christmas)\b|\bMay \d+|\b\d+(?:st|nd|rd|th)? (?:of )?May\b/g;
const ADDRESS = /\b\d+[a-z]? (?:\p{Lu}[\p{L}'’]+ )+(?:St|Street|Rd|Road|Ave|Avenue|Crt|Court|Dr|Drive|Pl|Place|Lane|Ln|Pde|Parade)\b/gu;
const FIRST = /\b(?:I|me|my|mine|myself|we|us|our|ours)\b/i;
const SECOND = /\b(?:you|your|yours|yourself)\b/i;

const PROMPTS = [
  'A sound from a house you no longer live in.',
  'Something you were holding when the news came.',
  'What was on the table?',
  'An animal, and what it did next.',
  'A car ride where nobody spoke.',
  "A song playing in someone else's room.",
  'Something you lent and never got back.',
  'The last thing you saw before the door closed.',
  "Someone's hands, doing something ordinary.",
  'A meal you ate standing up.'
];

/* ---------- 2. Small helpers ---------- */
const $ = id => document.getElementById(id);
const STATES = ['draft', 'published', 'retired'];
const label = s => s[0].toUpperCase() + s.slice(1);
const day = iso => new Date(iso).toLocaleDateString('en-AU', {weekday: 'short', day: 'numeric', month: 'short'});
const now = () => new Date().toISOString();
const newId = () => [...crypto.getRandomValues(new Uint8Array(4))].map(n => n.toString(16).padStart(2, '0')).join('');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Makes an element. Text goes in as text, never as HTML.
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function button(text, onClick, cls) {
  const b = el('button', text, cls);
  b.onclick = onClick;
  return b;
}
// This device's own storage
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem('rec-' + key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('rec-' + key, JSON.stringify(value)); return true; } catch { return false; } },
  remove(key) { try { localStorage.removeItem('rec-' + key); } catch {} }
};

/* ---------- 3. The rule checker ---------- */
// Finds capitalised words that are not simply starting a sentence.
function findNames(text) {
  const found = [];
  for (const m of text.matchAll(/\p{Lu}[\p{L}'’]*(?: \p{Lu}[\p{L}'’]*)*/gu)) {
    let words = m[0].split(' ');
    const before = text.slice(0, m.index);
    if (!before.trim() || /[.!?:"“‘]\s*$/.test(before) || /\n\s*$/.test(before)) words = words.slice(1);
    const name = words.filter(w => !/^I(['’].*)?$/.test(w)).join(' ');
    if (name && !name.match(DATES)) found.push(name);
  }
  return found;
}
function check(text) {
  const flags = [], list = words => [...new Set(words)].join(', ');
  const over = [...text].length - LIMIT;
  if (over > 0) flags.push(['Long', `${over} over the limit.`]);
  const feelings = text.match(FEELINGS);
  if (feelings) flags.push(['Feeling', `${list(feelings)}. Could an object or action say it instead?`]);
  const dates = text.match(DATES);
  if (dates) flags.push(['Date', `${list(dates)}. Could it be vaguer?`]);
  const places = text.match(ADDRESS);
  if (places) flags.push(['Address', `${list(places)}. Better left out.`]);
  const names = findNames(text);
  if (names.length) flags.push(['Name', `${list(names)}. Fine if it can't point to a real person.`]);
  if (FIRST.test(text) && SECOND.test(text)) flags.push(['Viewpoint', 'Both "I" or "we" and "you" are in here. Did it slip?']);
  return flags;
}

/* ---------- 4. State ---------- */
// One memory: {id, text, things, status, created, updated}. A deleted one keeps only its id,
// so that another device learns it is gone.
let memories = store.get('memories', []);
let key = store.get('key', '');
let siteDue = store.get('siteDue', false);        // a change is waiting to reach the website
let placeholders = 0, onSite = null;
let things = new Set(), editing = null, asking = null, tab = 'all', removed = null, toastTimer;
const alive = () => memories.filter(m => !m.deleted).sort((a, b) => b.created.localeCompare(a.created));

/* ---------- 5. Talking to GitHub ---------- */
class Trouble extends Error { constructor(message, code) { super(message); this.code = code; } }

async function github(path, options = {}) {
  let r;
  try {
    r = await fetch('https://api.github.com/repos/' + OWNER + '/' + path, {
      ...options, cache: 'no-store',
      headers: {Authorization: 'Bearer ' + key, Accept: 'application/vnd.github+json'}
    });
  } catch { throw new Trouble('No connection right now.', 'offline'); }
  if (r.ok) return r.json();
  if (r.status === 401) throw new Trouble('GitHub did not accept the key. It may have expired.', 'key');
  if (r.status === 404) throw new Trouble('Not found.', 'missing');
  if (r.status === 409 || r.status === 422) throw new Trouble('Someone else saved first.', 'conflict');
  if (r.status === 403) throw new Trouble('The key is not allowed to do that. Check that it covers both repos, with Contents set to read and write.', 'key');
  throw new Trouble(`GitHub had a problem (${r.status}).`, 'other');
}
const decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
const encode = text => { let s = ''; for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s); };
const toFile = list => '[\n' + list.map(m => JSON.stringify(m)).join(',\n') + '\n]\n';   // one memory per line

async function readFile(repo) {
  try {
    const f = await github(`${repo}/contents/${FILE}`);
    const list = JSON.parse(decode(f.content));
    if (!Array.isArray(list)) throw new Trouble(`${FILE} in ${repo} is not a list of memories.`, 'other');
    return {list, sha: f.sha};
  } catch (e) {
    if (e.code === 'missing') return {list: [], sha: undefined};     // no file yet
    throw e;
  }
}
// Reads the file, lets change() work out the new list, and writes it back if it is different.
// If another device saved in between, it reads again and has another go.
async function updateFile(repo, message, change) {
  for (let attempt = 1; ; attempt++) {
    const {list, sha} = await readFile(repo);
    const next = change(list);
    if (toFile(next) === toFile(list)) return next;
    try {
      await github(`${repo}/contents/${FILE}`, {method: 'PUT', body: JSON.stringify({message, content: encode(toFile(next)), sha})});
      return next;
    } catch (e) {
      if (e.code === 'missing') throw new Trouble(`The key can't write to ${repo}. Check that it covers that repo.`, 'key');
      if (e.code !== 'conflict' || attempt === 3) throw e;
    }
  }
}
// Two copies of the list become one. For each memory, the most recently changed copy wins.
function merge(a, b) {
  const byId = new Map(a.map(m => [m.id, m]));
  for (const m of b) { const old = byId.get(m.id); if (!old || m.updated > old.updated) byId.set(m.id, m); }
  return [...byId.values()].sort((x, y) => x.id.localeCompare(y.id));
}

/* ---------- 6. Syncing ---------- */
let queue = Promise.resolve();
const sync = () => (queue = queue.then(syncNow));          // one at a time, never overlapping

async function syncNow() {
  if (!key) return showSync('Saved on this device only.', 'Connect');
  showSync('Syncing...');
  try {
    const all = await updateFile(DRAFTS, 'Save memories', remote => merge(remote, memories));
    memories = merge(all, memories);                      // you may have typed while it was busy
    store.set('memories', memories);
    draw();
    const site = siteDue ? await updateSite() : (await readFile(SITE)).list;
    placeholders = site.filter(m => m.placeholder).length;
    onSite = site.length;
    showSync('Saved and synced.');
  } catch (e) {
    const waiting = siteDue ? ' The site will update after the next sync.' : '';
    showSync(e.code === 'offline' ? 'Saved on this device. It will sync when you are back online.' + waiting : e.message + ' Your words are safe on this device.' + waiting,
      e.code === 'key' ? 'Fix the key' : 'Try again');
  }
  drawSite();
}
// Only the id, the words and the glowing words are ever copied to the public repo.
async function updateSite(dropPlaceholders = false) {
  const known = new Set(memories.map(m => m.id));
  const published = alive().filter(m => m.status === 'published').map(m => ({id: m.id, text: m.text, things: m.things}));
  const list = await updateFile(SITE, 'Update memories', old =>
    [...old.filter(m => !known.has(m.id) && !(dropPlaceholders && m.placeholder)), ...published]);
  siteDue = false;
  store.set('siteDue', false);
  return list;
}
function showSync(text, action = 'Sync') { $('syncText').textContent = text; $('syncBtn').textContent = action; }

function changed(m, touchesSite) {
  memories = merge(memories, [m]);
  if (touchesSite) { siteDue = true; store.set('siteDue', true); }
  if (!store.set('memories', memories)) say('This device would not store that. Download a backup before closing the page.');
  draw();
  sync();
}

/* ---------- 7. The writing box ---------- */
const say = t => { $('msg').textContent = t; };
const wordsIn = text => new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []));
const othersWith = thing => alive().filter(m => m.id !== editing && m.things.includes(thing));

function refreshBox() {
  const text = $('text').value, n = [...text].length, present = wordsIn(text);
  $('count').textContent = `${n} of ${LIMIT}`;
  $('bar').firstElementChild.style.width = Math.min(100, n / LIMIT * 100) + '%';
  $('bar').classList.toggle('over', n > LIMIT);
  $('flags').replaceChildren(...check(text).map(([name, why]) => {
    const li = el('li');
    li.append(el('b', name + ': '), why);
    return li;
  }));
  const old = memories.find(m => m.id === editing);
  $('heading').textContent = editing ? 'Edit this memory' : 'Write a memory';
  $('save').textContent = !editing ? 'Save draft' : old?.status === 'published' ? 'Save and update the site' : 'Save changes';
  $('save').disabled = !text.trim();
  $('cancel').hidden = !editing;
  drawGlow(text, present);
  store.set('unsaved', {text, editing, things: [...things]});
}
// The memory again, with every word tappable. A dotted line marks words that other memories already glow with.
function drawGlow(text, present) {
  $('glow').hidden = !text.trim();
  const known = new Set(alive().filter(m => m.id !== editing).flatMap(m => m.things));
  $('words').replaceChildren(...text.split(/([\p{L}\p{N}]+)/u).map((part, i) => {
    if (i % 2 === 0) return part;                      // spaces and punctuation
    const w = part.toLowerCase();
    const b = button(part, () => { things.has(w) ? things.delete(w) : things.add(w); refreshBox(); }, known.has(w) ? 'maybe' : '');
    b.setAttribute('aria-pressed', things.has(w));
    return b;
  }));
  const chosen = [...things].filter(t => present.has(t));
  $('links').textContent = chosen.length
    ? chosen.map(t => { const n = othersWith(t).length; return n ? `"${t}" leads to ${plural(n, 'other')}.` : `"${t}" is waiting for another memory to share it.`; }).join(' ')
    : known.size ? 'Dotted words already glow in another memory.' : '';
}
function clearBox() {
  $('text').value = '';
  things = new Set();
  editing = null;
  refreshBox();
}
function saveBox() {
  const text = $('text').value.trim(), present = wordsIn(text), time = now();
  const old = memories.find(m => m.id === editing);
  if (old?.status === 'published' && asking !== 'box') { asking = 'box'; return drawAsk(); }
  asking = null;
  drawAsk();
  const m = {...(old || {id: newId(), status: 'draft', created: time}), text, things: [...things].filter(t => present.has(t)), updated: time};
  clearBox();
  say(old ? 'Changes saved.' : 'Saved as a draft.');
  changed(m, m.status === 'published');
}
// The question that comes before anything goes public
function askBox(yes, no, yesText) {
  const box = el('div', '', 'ask'), row = el('div', '', 'row');
  row.append(button(yesText, yes, 'main'), button('Not yet', no));
  box.append(el('p', 'Would anyone recognise themselves in this? If so, are you comfortable with that? Once it is public, the old version stays in the history.'), row);
  return box;
}
function drawAsk() {
  $('write').querySelector('.ask')?.remove();
  if (asking === 'box') $('msg').after(askBox(saveBox, () => { asking = null; drawAsk(); }, 'Yes, update the site'));
}

/* ---------- 8. The list ---------- */
function move(m, status) {
  asking = null;
  changed({...m, status, updated: now()}, status === 'published' || m.status === 'published');
}
function remove(m) {
  if (editing === m.id) clearBox();
  removed = m;
  changed({id: m.id, deleted: true, updated: now()}, false);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 8000);
}
function edit(m) {
  if ($('text').value.trim() && editing !== m.id) { say('Save or clear what is in the box first.'); $('text').focus(); return; }
  editing = m.id;
  asking = null;
  things = new Set(m.things);
  $('text').value = m.text;
  say('');
  drawAsk();
  refreshBox();
  $('write').scrollIntoView();
  $('text').focus();
}
function drawRow(m) {
  const li = el('li', '', m.status), t = el('p', '', 't'), row = el('div', '', 'row');
  t.append(...m.text.split(/([\p{L}\p{N}]+)/u).map((part, i) => i % 2 && m.things.includes(part.toLowerCase()) ? el('span', part, 'g') : part));
  li.append(t, el('p', `${label(m.status)}. Written ${day(m.created)}.`, 'soft'), row);
  row.append(button('Edit', () => edit(m)));
  if (m.status === 'draft') row.append(button('Publish', () => { asking = m.id; draw(); }));
  if (m.status === 'published') row.append(button('Retire', () => move(m, 'retired')));
  if (m.status === 'retired') row.append(button('Back to draft', () => move(m, 'draft')));
  if (m.status !== 'published') row.append(button('Delete', () => remove(m)));
  if (asking === m.id) li.append(askBox(() => move(m, 'published'), () => { asking = null; draw(); }, 'Yes, publish'));
  return li;
}
function draw() {
  const all = alive(), q = $('search').value.trim().toLowerCase();
  $('tabs').replaceChildren(...['all', ...STATES].map(s => {
    const b = button(`${label(s)} ${s === 'all' ? all.length : all.filter(m => m.status === s).length}`, () => { tab = s; draw(); });
    b.setAttribute('aria-pressed', tab === s);
    return b;
  }));
  const shown = all.filter(m => (tab === 'all' || m.status === tab) && m.text.toLowerCase().includes(q));
  $('list').replaceChildren(...shown.map(drawRow));
  $('empty').hidden = shown.length > 0;
  $('empty').textContent = all.length ? 'Nothing here.' : 'No memories yet. Write the first one above.';
  $('backup').disabled = !all.length;
}
function drawSite() {
  const mine = alive().filter(m => m.status === 'published').length;
  $('siteText').textContent = onSite === null ? 'Connect and sync to see what is on the site.'
    : `${plural(onSite, 'memory').replace('memorys', 'memories')} on the site${placeholders ? `, including ${plural(placeholders, 'placeholder')}` : ''}. Changes take a few minutes to show.`;
  $('clearPlaceholders').hidden = !placeholders;
  $('clearPlaceholders').disabled = mine < 3;
  $('clearPlaceholders').textContent = mine < 3 ? 'Remove the placeholders (publish three first)' : 'Remove the placeholders';
}

/* ---------- 9. Connecting ---------- */
function showSetup(on) {
  $('setup').hidden = !on;
  if (on) $('setup').scrollIntoView();
}
async function connect() {
  const before = key;
  key = $('key').value.trim();
  if (!key) return;
  const tell = t => { $('setupMsg').textContent = t; };
  tell('Checking...');
  try {
    const drafts = await github(DRAFTS).catch(e => { throw e.code === 'missing' ? new Trouble(`The key works, but it can't see ${DRAFTS}. Check that the repo exists and that the key covers it.`) : e; });
    if (!drafts.private) throw new Trouble(`${DRAFTS} is public, so your drafts would be too. Make it private first.`);
    await github(SITE);
  } catch (e) { key = before; return tell(e.message); }
  store.set('key', key);
  $('key').value = '';
  tell('');
  showSetup(false);
  sync();
}

/* ---------- 10. Backup and bringing in a file ---------- */
function backup() {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([toFile(alive())], {type: 'application/json'}));
  a.download = 'recollections-backup.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function bringIn(file) {
  let list;
  try { list = JSON.parse(await file.text()); } catch {}
  if (!Array.isArray(list)) return say('That file is not a list of memories.');
  const have = new Set(alive().map(m => m.text));
  const fresh = list.filter(m => typeof m?.text === 'string' && m.text.trim() && !m.placeholder && !have.has(m.text));
  const time = now();
  // They always arrive as drafts, so nothing goes public without the question being asked
  memories = merge(memories, fresh.map(m => ({
    id: newId(), text: m.text, things: Array.isArray(m.things) ? m.things.filter(t => typeof t === 'string') : [],
    status: 'draft', created: isNaN(Date.parse(m.created)) ? time : m.created, updated: time
  })));
  store.set('memories', memories);
  draw();
  refreshBox();
  say(fresh.length ? `Brought in ${fresh.length} as ${fresh.length === 1 ? 'a draft' : 'drafts'}.` : 'Nothing new in that file.');
  $('write').scrollIntoView();
  sync();
}

/* ---------- 11. Start ---------- */
$('draftsName').textContent = DRAFTS;
$('bothNames').textContent = `${SITE} and ${DRAFTS}`;
$('newRepo').href = `https://github.com/new?owner=${OWNER}&name=${DRAFTS}&visibility=private`;
$('newKey').href = 'https://github.com/settings/personal-access-tokens/new?name=Recollections+writing+page&description=Saves+drafts+and+publishes+memories&expires_in=365&contents=write';
$('siteLink').href = SITE_URL;

$('text').oninput = () => { say(''); if (asking === 'box') { asking = null; drawAsk(); } refreshBox(); };
$('save').onclick = saveBox;
$('cancel').onclick = () => { asking = null; drawAsk(); clearBox(); };
let p = Math.floor(Math.random() * PROMPTS.length);
$('prompt').onclick = () => { say(PROMPTS[p++ % PROMPTS.length]); $('text').focus(); };
$('search').oninput = draw;
$('undo').onclick = () => { $('toast').hidden = true; changed({...removed, updated: now()}, false); };
$('syncBtn').onclick = () => { if (!key || $('syncBtn').textContent === 'Fix the key') showSetup(true); else sync(); };
$('connect').onclick = connect;
$('later').onclick = () => { store.set('skipped', true); showSetup(false); };
$('reconnect').onclick = () => showSetup(true);
$('forget').onclick = () => { key = ''; store.remove('key'); showSync('Key removed. Your memories are still on this device.', 'Connect'); $('write').scrollIntoView(); };
$('backup').onclick = backup;
$('import').onchange = e => { if (e.target.files[0]) bringIn(e.target.files[0]); e.target.value = ''; };
$('clearPlaceholders').onclick = () => {
  $('clearPlaceholders').disabled = true;
  queue = queue.then(async () => {
    try { onSite = (await updateSite(true)).length; placeholders = 0; showSync('Placeholders removed.'); }
    catch (e) { showSync(e.message, 'Try again'); }
    drawSite();
  });
};
addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if (!document.hidden && key) sync(); });

const unsaved = store.get('unsaved', null);           // words left in the box last time
if (unsaved?.text) {
  $('text').value = unsaved.text;
  things = new Set(unsaved.things);
  editing = memories.some(m => m.id === unsaved.editing && !m.deleted) ? unsaved.editing : null;
}
draw();
refreshBox();
drawSite();
showSetup(!key && !store.get('skipped', false));
sync();
navigator.serviceWorker?.register('sw.js').catch(() => {});
}
