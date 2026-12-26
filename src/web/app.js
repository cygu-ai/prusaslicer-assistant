'use strict';
const $ = (id) => document.getElementById(id);
function readAddress() {
  const given = new URLSearchParams(location.hash.slice(1));
  for (const k of ['token', 'theme']) if (given.get(k)) sessionStorage.setItem(k, given.get(k));
  history.replaceState(null, '', '/');
}
readAddress();
const token = sessionStorage.getItem('token') ?? '';
document.documentElement.dataset.theme = sessionStorage.getItem('theme') ?? 'dark';
// The panel gave a new address after a restart of the service: only the fragment differs.
addEventListener('hashchange', () => { readAddress(); location.reload(); });
// Present only inside PrusaSlicer.
const panel = (message) => window.assistant?.postMessage(message);

const items = new Map(); // id -> { item, node }
let ws, state = null, retry = 500, failures = 0;

const el = (tag, props = {}, ...children) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children);
  return n;
};
const send = (m) => { if (ws?.readyState === 1) { ws.send(JSON.stringify(m)); return true; } return false; };

// ---- Markdown, built as DOM nodes so that no text can become HTML ----------------------------

function inline(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(/`([^`]+)`|\*\*(.+?)\*\*/g)) {
    out.push(text.slice(at, m.index), m[1] !== undefined ? el('code', { textContent: m[1] }) : el('strong', {}, ...inline(m[2])));
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}

function markdown(src) {
  const out = [];
  const lines = src.split('\n');
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (l.startsWith('```')) {
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      i++;
      out.push(el('pre', { textContent: code.join('\n') }));
    } else if (/^\s*\|/.test(l) && /^[\s|:-]+$/.test(lines[i + 1] ?? '')) {
      const table = el('table', {}, el('tr', {}, ...cells(l).map((c) => el('th', {}, ...inline(c)))));
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
        table.append(el('tr', {}, ...cells(lines[i]).map((c) => el('td', {}, ...inline(c)))));
      }
      out.push(el('div', { className: 'scroll' }, table));
    } else if (/^#{1,6} /.test(l)) {
      out.push(el('h3', {}, ...inline(l.replace(/^#+ /, ''))));
      i++;
    } else if (/^\s*([-*]|\d+\.) /.test(l)) {
      const ordered = /^\s*\d/.test(l);
      const list = el(ordered ? 'ol' : 'ul');
      for (; i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i]) && /^\s*\d/.test(lines[i]) === ordered; i++) {
        list.append(el('li', {}, ...inline(lines[i].replace(/^\s*([-*]|\d+\.) /, ''))));
      }
      out.push(list);
    } else if (!l.trim()) i++;
    else {
      const p = [];
      do p.push(lines[i++]); while (i < lines.length && lines[i].trim() && !/^(```|#{1,6} |\s*([-*]|\d+\.) |\s*\|)/.test(lines[i]));
      out.push(el('p', {}, ...inline(p.join(' '))));
    }
  }
  return out;
}

// ---- Conversation ----------------------------------------------------------------------------

const STATUS = { pending: 'en cours', in_progress: 'en cours', completed: 'fait', failed: 'échec' };

function fill(entry) {
  const { item, node } = entry;
  if (item.role === 'user') node.textContent = item.text;
  else if (item.role === 'assistant') node.replaceChildren(...markdown(item.text));
  else if (item.role === 'thought') node.lastChild.textContent = item.text;
  else if (item.role === 'notice') { node.textContent = item.text; node.classList.toggle('error', Boolean(item.error)); }
  else {
    const open = node.querySelector('details')?.open;
    const d = el('details', { open: Boolean(open) }, el('summary', {}, item.title,
      el('span', { className: `state ${item.status}`, textContent: STATUS[item.status] ?? item.status })));
    if (item.args) d.append(el('pre', { textContent: JSON.stringify(item.args, null, 2) }));
    if (item.result) d.append(el('pre', { textContent: item.result }));
    node.replaceChildren(d, ...(item.images ?? []).map((src) => el('img', { src, alt: 'Vue de PrusaSlicer' })));
  }
}

function show(item) {
  let entry = items.get(item.id);
  if (!entry) {
    const node = item.role === 'thought'
      ? el('details', {}, el('summary', { textContent: 'Réflexion' }), el('div'))
      : el('div');
    node.classList.add(item.role);
    entry = { node };
    items.set(item.id, entry);
    $('log').append(node);
  }
  entry.item = item;
  fill(entry);
  $('empty').hidden = true;
}

function keepBottom(change) {
  const log = $('log');
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  change();
  if (near) log.scrollTop = log.scrollHeight;
}

function clear() {
  for (const { node } of items.values()) node.remove();
  items.clear();
  $('permissions').replaceChildren();
  $('empty').hidden = false;
}

function card(c) {
  const answer = (allow) => send({ type: 'permission', id: c.id, allow });
  const node = el('section', { className: 'card' }, el('h2', { textContent: `Autoriser : ${c.title} ?` }));
  node.dataset.id = c.id;
  if (Object.keys(c.args ?? {}).length) node.append(el('pre', { textContent: JSON.stringify(c.args, null, 2) }));
  node.append(el('div', { className: 'row' },
    el('button', { className: 'primary', textContent: 'Autoriser', onclick: () => answer(true) }),
    el('button', { textContent: 'Refuser', onclick: () => answer(false) })));
  $('permissions').append(node);
}

// ---- State -----------------------------------------------------------------------------------

function render() {
  const { prusa, agent, busy } = state;
  $('status').textContent = agent.state === 'starting' ? "Démarrage de l'agent…"
    : prusa.state === 'online' ? [`PrusaSlicer ${prusa.version}`, prusa.printer].filter(Boolean).join(' · ')
      : prusa.state === 'unauthorized' ? 'Clé API à renseigner' : 'PrusaSlicer non connecté';
  $('status').title = $('status').textContent;
  const banner = prusa.state === 'unauthorized' ? 'PrusaSlicer refuse la clé API. Ouvrez Réglages pour la coller.'
    : prusa.state !== 'online' ? 'Ouvrez PrusaSlicer 3 et activez son serveur MCP. Réglages explique comment.'
      : agent.state === 'error' ? agent.message
        : prusa.dialog && prusa.dialog !== 'LoadingProgress' ? 'Une fenêtre est ouverte dans PrusaSlicer. Fermez-la pour permettre les modifications.' : '';
  $('banner').textContent = banner;
  $('banner').hidden = !banner;
  $('undo').disabled = prusa.state !== 'online' || !prusa.canUndo || busy;
  $('send').hidden = busy;
  $('stop').hidden = !busy;
  $('mode').value = state.mode;
  $('options').replaceChildren(...state.options.filter((o) => ['model', 'thought_level'].includes(o.category)).map((o) => {
    const s = el('select', { title: o.name, disabled: busy, onchange: () => send({ type: 'option', id: o.id, value: s.value }) },
      ...o.options.map((x) => el('option', { value: x.value, textContent: x.name })));
    s.setAttribute('aria-label', o.name);
    s.value = o.value;
    return s;
  }));
}

function connect() {
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => { retry = 500; failures = 0; send({ type: 'auth', token }); };
  ws.onclose = (e) => {
    state = null;
    $('status').textContent = 'Service arrêté';
    if (e.code === 4001) {
      $('banner').textContent = "Accès refusé. Rouvrez l'assistant depuis PrusaSlicer ou son raccourci.";
      $('banner').hidden = false;
      panel('restart');
      return;
    }
    if (++failures === 3) panel('restart');
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 8000);
  };
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.type === 'state') { state = m; render(); }
    else if (m.type === 'history') { clear(); keepBottom(() => m.items.forEach(show)); m.permissions.forEach(card); }
    else if (m.type === 'item') keepBottom(() => show(m.item));
    else if (m.type === 'append') {
      const e = items.get(m.id);
      if (e) keepBottom(() => { e.item.text += m.text; fill(e); });
    } else if (m.type === 'clear') clear();
    else if (m.type === 'permission') keepBottom(() => card(m.card));
    else if (m.type === 'permission-done') document.querySelector(`.card[data-id="${CSS.escape(m.id)}"]`)?.remove();
    else if (m.type === 'error') {
      if ($('settings').open) $('settings-error').textContent = m.message;
      else { $('banner').textContent = m.message; $('banner').hidden = false; }
    }
    if (m.type === 'state' && $('settings').open && $('settings').dataset.waiting) {
      if (m.prusa.state === 'online') { delete $('settings').dataset.waiting; $('settings').close(); }
      else $('settings-error').textContent = m.prusa.message ?? '';
    }
  };
}

$('composer').onsubmit = (e) => {
  e.preventDefault();
  const text = $('input').value.trim();
  if (text && state && !state.busy && send({ type: 'prompt', text })) $('input').value = '';
};
$('input').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
};
$('stop').onclick = () => send({ type: 'stop' });
$('new').onclick = () => { if (!items.size || confirm('Effacer cette conversation ?')) send({ type: 'new' }); };
$('undo').onclick = () => send({ type: 'undo' });
$('mode').onchange = () => {
  const all = $('mode').value === 'all';
  if (all && !confirm('Claude pourra supprimer des objets et écraser des fichiers sans demander. Continuer ?')) $('mode').value = state.mode;
  else send({ type: 'mode', mode: $('mode').value });
};
document.querySelectorAll('.ideas button').forEach((b) => { b.onclick = () => { $('input').value = b.textContent; $('input').focus(); }; });
$('settings-open').onclick = () => {
  $('url').value = state?.mcpUrl ?? '';
  $('key').value = '';
  $('key').placeholder = state?.hasKey ? 'Déjà enregistrée' : '';
  $('settings-error').textContent = '';
  $('settings').showModal();
};
$('settings-close').onclick = () => { delete $('settings').dataset.waiting; $('settings').close(); };
$('settings-form').onsubmit = (e) => {
  e.preventDefault();
  $('settings').dataset.waiting = '1';
  $('settings-error').textContent = 'Connexion…';
  send({ type: 'connect', url: $('url').value, key: $('key').value });
  $('key').value = '';
};
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.code === 'KeyA') { e.preventDefault(); panel('toggle'); }
});
connect();
