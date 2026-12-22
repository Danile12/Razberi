'use strict';

// Each side exposes the same small set of operations. Only revisions cross
// the wire on an idle sync; file bytes travel in bounded, ordered chunks.
function validateRecord(e) {
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  function check(condition) {
    if (!condition) throw new Error('Некорректные данные синхронизации');
  }
  function validate(e) {
    check(e && uuid.test(e.id) && Number.isSafeInteger(e.updated || e.created));
    check(!e.rev || uuid.test(e.rev));
    if (e.deleted) {
      check(e.deleted === true);
      return {id:e.id, updated:e.updated, rev:e.rev, deleted:true};
    }
    check(Number.isSafeInteger(e.created) && typeof e.text === 'string' && typeof e.pinned === 'boolean');
    check(e.tags===undefined || Array.isArray(e.tags) && e.tags.every(t=>typeof t==='string'));
    for (const key of ['collection','previewTitle','previewText','ocr','cover']) check(e[key]===undefined || typeof e[key]==='string');
    check(e.due===undefined || Number.isSafeInteger(e.due));
    check(['inbox','trash','archive'].includes(e.folder));
    check(['note','command','link','image','file'].includes(e.kind));
    if (['image','file'].includes(e.kind)) {
      check(typeof e.name === 'string' && e.name.length && !/[/\\\0]/.test(e.name));
      check(Number.isSafeInteger(e.size) && e.size >= 0);
    } else check(e.name === undefined && e.size === undefined);
    return e;
  }
  return validate(e);
}
function syncPeer(store, onChange) {
  const chunkSize=192*1024;
  const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  let upload;
  function check(condition) {if(!condition)throw new Error('Некорректные данные синхронизации');}
  async function commit(entry, blob) {
    if (await store.merge(entry, blob)) await onChange(entry);
    return true;
  }
  return async request => {
    const {op, id, offset} = request;
    if (op === 'index') {
      upload = null;
      return (await store.snapshot()).map(({id, updated, created, rev, deleted}) =>
        ({id, updated:updated || created, rev, deleted}));
    }
    if (op === 'write') {
      const e = validateRecord(request.entry);
      upload = null;
      if (!e.name) return commit(e);
      const type = e.voice ? 'audio/webm' : /^image\/(png|jpe?g|gif|webp|bmp|avif)$/i.test(request.type) ?
        request.type : 'application/octet-stream';
      upload = {entry:e, parts:[], type, bytes:0};
      return true;
    }
    check(uuid.test(id));
    if (op === 'read') {
      const entry = await store.get(id);
      if (!entry) return null;
      const blob = entry.name && await store.file(id);
      check(!entry.name || blob?.size === entry.size);
      return {entry, type:blob?.type};
    }
    if (op === 'chunk') {
      const blob = await store.file(id);
      check(blob && Number.isSafeInteger(offset) && offset >= 0 && offset < blob.size);
      const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
      let raw = '';
      for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(raw);
    }
    check(upload && upload.entry.id === id);
    if (op === 'append') {
      check(offset === upload.bytes && typeof request.data === 'string' && request.data.length <= chunkSize * 4 / 3);
      const raw = atob(request.data);
      check(raw.length === Math.min(chunkSize, upload.entry.size - offset));
      const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
      upload.parts.push(new Blob([bytes]));
      upload.bytes += bytes.length;
      return true;
    }
    check(op === 'finish' && upload.bytes === upload.entry.size);
    const {entry, parts, type} = upload;
    upload = null;
    return commit(entry, new Blob(parts, {type}));
  };
}
async function exchange(local, remote, progress = () => {}) {
  const here = await local({op:'index'}), there = await remote({op:'index'});
  const a = new Map(here.map(e => [e.id, e])), b = new Map(there.map(e => [e.id, e]));
  const queue = [];
  for (const e of here) if (storage.compare(e, b.get(e.id)) > 0) queue.push([e, local, remote]);
  for (const e of there) if (storage.compare(e, a.get(e.id)) > 0) queue.push([e, remote, local]);
  let done = 0;
  for (const [info, source, target] of queue) {
    progress(++done, queue.length);
    const id = info.id;
    const item = info.deleted ? {entry:info} : await source({op:'read', id});
    if (!item) continue;
    if (item.entry.id !== id) throw new Error('Запись недоступна');
    await target({op:'write', entry:item.entry, type:item.type});
    if (!item.entry.name) continue;
    for (let offset = 0; offset < item.entry.size; offset += 192 * 1024) {
      const data = await source({op:'chunk', id, offset});
      await target({op:'append', id, offset, data});
    }
    await target({op:'finish', id});
  }
  return done;
}

const syncCalls = new Map();
let syncSeq = 0, syncState = {}, syncing = false, syncTimer, syncMessage = '';
const isPhone = !!window.Pocket;
function nativeSync(action, data = {}) {
  return new Promise((resolve, reject) => {
    const id = ++syncSeq;
    const timer = setTimeout(() => {
      syncCalls.delete(id);
      reject(new Error('Устройство не отвечает'));
    }, 35000);
    syncCalls.set(id, {resolve, reject, timer});
    if (isPhone) Pocket.sync(id, action, JSON.stringify(data));
    else chrome.webview.postMessage(`sync:${id}:${action}`);
  });
}
function syncReply(id, json) {
  const call = syncCalls.get(id);
  if (!call) return;
  syncCalls.delete(id);
  clearTimeout(call.timer);
  try {
    const result = JSON.parse(json);
    if (result?.error) throw new Error(result.error);
    call.resolve(result);
  } catch (error) { call.reject(error); }
}
async function refreshEntry(e) {
  const i = entries.findIndex(item => item.id === e.id);
  if (e.deleted) {
    if (i !== -1) entries.splice(i, 1);
  } else if (i < 0) entries.push(e);
  else entries[i] = e;
  render();
}
const localPeer = syncPeer(storage, refreshEntry);
async function desktopMessage({data}) {
  if (typeof data !== 'string') return;
  const match = /^(reply|request):(\d+):/.exec(data);
  if (!match) return;
  const id = Number(match[2]), payload = data.slice(match[0].length);
  if (match[1] === 'reply') return syncReply(id, payload);
  let result;
  try { result = await localPeer(JSON.parse(payload)); }
  catch { result = {error:'Не удалось обработать запись на ПК'}; }
  chrome.webview.postMessage(`response:${id}:${JSON.stringify(result)}`);
}
function syncStatus(message) {
  if (message !== undefined) syncMessage = message;
  $('#sync').dataset.state = syncing ? 'busy' : syncState.paired ? 'ok' : '';
  const status = $('#syncStatus');
  if (!status) return;
  const last = syncState.last || Number(localStorage.lastSync || 0);
  status.textContent = syncState.problem || syncMessage || (syncState.paired ?
    last ? 'Последний обмен: ' + new Date(last).toLocaleString('ru') : 'Ожидаем первый обмен…' : '');
}
function syncChanged() {
  if (!isPhone || !syncState.paired) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync(), 600);
}
async function runSync(pairing) {
  if (syncing || (!pairing && !syncState.paired)) return;
  syncing = true;
  syncStatus('Подключение к ПК…');
  try {
    syncState = await nativeSync('open', pairing);
    if (pairing && detail.open && detail.classList.contains('sync')) showSync();
    const count = await exchange(localPeer, data => nativeSync('rpc', data), (n, all) =>
      syncStatus(`Обмен: ${n} из ${all}`));
    await nativeSync('done');
    localStorage.lastSync = Date.now();
    syncStatus('');
    if (count && !detail.open) toast(`Синхронизировано: ${count}`);
  } catch (error) {
    syncStatus(error.message);
  } finally {
    await nativeSync('end').catch(() => {});
    syncing = false;
    syncStatus();
  }
}
function showSync() {
  sidebar(false);
  dialog('Синхронизация', 'sync');
  const bottom = el('div', 'bottom');
  const add = (tag, cls, text) => {
    const node = el(tag, cls, text);
    detail.append(node);
    return node;
  };
  const action = (name, fn, cls = 'primary') => bottom.append(button(null, name, async event => {
    const b = event.currentTarget;
    b.disabled = true;
    try { await fn(); } catch (error) { syncStatus(error.message); }
    finally { b.disabled = false; }
  }, cls));
  async function reset() {
    if (syncing) return syncStatus('Дождитесь окончания обмена');
    syncState = await nativeSync('forget');
    delete localStorage.lastSync;
    syncMessage = '';
    showSync();
  }
  if (syncState.paired) {
    add('h3', '', isPhone ? 'Компьютер подключён' : 'Телефон подключён');
    add('p', 'address', syncState.host || 'Нет локального адреса');
    add('p', 'muted', isPhone ? 'Обмен идёт автоматически, пока приложение открыто и ПК доступен в той же сети.' :
      'Откройте приложение на телефоне. На ПК обмен работает и в трее.');
    add('p', 'muted', 'Отключение сохранит местные копии. Для смены адреса подключитесь заново.');
    action('Отключить', reset, 'danger');
    if (isPhone) action('Синхронизировать', () => runSync());
    else action('Готово', () => detail.close());
  } else if (!isPhone && syncState.code) {
    add('p', '', 'В «Синхронизации» на телефоне отсканируйте QR-код или введите адрес вручную.');
    pairingQr(syncState,add('div','qr-wrap'));
    add('div', 'address', syncState.host);
    add('p', 'muted', 'Сверьте отпечаток на обоих экранах:');
    add('div', 'address', syncState.fingerprint);
    add('p', 'muted', 'Если он совпадает, введите на телефоне одноразовый код (действует 5 минут):');
    add('div', 'pair-code', syncState.code);
    action('Отменить', reset, 'soft');
  } else {
    add('p', '', 'Подключите телефон и компьютер к одной домашней сети. Интернет и аккаунт не нужны.');
    add('p', 'muted', 'Библиотеки объединятся, включая файлы, архив и корзину. Удаление навсегда действует на обоих устройствах.');
    if (isPhone) {
      add('p', 'muted', 'На ПК нажмите «Синхронизация» → «Подключить телефон».');
      detail.append(button('camera','Сканировать QR-код',scanPairing,'soft'));
      const label = add('label', '', 'Адрес ПК');
      const host = el('input');
      host.placeholder = '192.168.1.10';
      host.autocomplete = 'off';
      label.append(host);
      action('Проверить адрес', async () => {
        const address = host.value.trim();
        syncStatus('Проверяем адрес…');
        const probe = await nativeSync('probe', {host:address});
        if (!host.isConnected || !detail.open) return;
        host.disabled = true;
        bottom.replaceChildren();
        const code = el('input');
        code.inputMode = 'numeric';
        code.maxLength = 6;
        code.placeholder = 'Код из 6 цифр';
        code.setAttribute('aria-label', code.placeholder);
        bottom.before(el('div', 'address', probe.fingerprint),
          el('p', 'muted', 'Только если отпечаток совпадает с указанным на ПК, введите код с его экрана.'), code);
        syncStatus('');
        action('Назад', showSync, 'soft');
        action('Подключить', () => runSync({host:address, code:code.value.trim(), pin:probe.pin}));
        code.focus();
      });
    } else {
      add('p', 'muted', 'Если появится запрос брандмауэра Windows, разрешите соединение только в частных сетях.');
      action('Подключить телефон', async () => {
        syncState = await nativeSync('pair');
        syncMessage = '';
        if (detail.open && detail.classList.contains('sync')) showSync();
      });
    }
  }
  add('p', 'status').id = 'syncStatus';
  detail.append(bottom);
  syncStatus();
}
function initSync() {
  if (!isPhone && !window.chrome?.webview) return;
  if (!isPhone) chrome.webview.addEventListener('message', desktopMessage);
  $('#sync').hidden = false;
  $('#sync').onclick = showSync;
  async function status() {
    try {
      const next = await nativeSync('status');
      const changed = syncState.paired !== next.paired || syncState.code !== next.code || syncState.host !== next.host;
      syncState = next;
      if (changed && detail.open && detail.classList.contains('sync')) showSync();
      syncStatus();
    } catch (error) { syncStatus(error.message); }
  }
  status().then(() => { if (isPhone) runSync(); });
  if (isPhone) {
    setInterval(() => { if (!document.hidden) runSync(); }, 20000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) runSync(); });
  } else {
    setInterval(() => { if (detail.open && detail.classList.contains('sync')) status(); }, 1500);
  }
}
