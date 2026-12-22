'use strict';

const $ = selector => document.querySelector(selector);
const draft = $('#draft'), query = $('#query'), feed = $('#feed');
const detail = $('#detail'), popup = $('#popup'), notice = $('#notice');
const folders = {inbox:'Входящие', pin:'Закреплённые', archive:'Архив', trash:'Корзина'};
const kinds = {note:'Заметки', link:'Ссылки', command:'Команды', image:'Изображения', file:'Файлы'};
const labels = {auto:'Авто', note:'Заметка', link:'Ссылка', command:'Команда', image:'Изображение', file:'Файл'};
const orders = {new:'Сначала новые', old:'Сначала старые'};
let entries = [], visible = [], section = 'inbox', mode = 'auto';
let order = localStorage.order === 'old' ? 'old' : 'new';
let rows = localStorage.layout === 'list', ready = false;
let toastTimer, menuTarget;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('razberi') : null;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function symbol(name) {
  const node = el('i', 'symbol');
  node.innerHTML = icon(name);
  return node;
}
function button(name, text, action, cls = '', compact = false) {
  const b = el('button', cls);
  if (name) b.append(symbol(name));
  if (compact) {
    b.title = text;
    b.setAttribute('aria-label', text);
  } else b.append(text);
  b.onclick = event => {
    event.stopPropagation();
    action(event);
  };
  return b;
}
function toast(message, undo) {
  clearTimeout(toastTimer);
  (detail.open ? detail : document.body).append(notice);
  notice.replaceChildren(message);
  if (undo) notice.append(button(null, 'Отменить', () => {
    notice.hidden = true;
    undo();
  }));
  notice.hidden = false;
  toastTimer = setTimeout(() => notice.hidden = true, undo ? 5500 : 3000);
}
function problem(error) {
  console.error(error);
  toast(error.name === 'QuotaExceededError' ? 'Недостаточно места на устройстве' :
    'Не удалось сохранить изменения. Проверьте доступ к хранилищу.');
}
function webURL(text) {
  const match = text.match(/^(?:https?:\/\/|www\.)[^\s]+$/i);
  if (!match) return null;
  try {
    const url = new URL(/^www\./i.test(text) ? 'https://' + text : text);
    if (['https:', 'http:'].includes(url.protocol)) return url;
  } catch {}
  return null;
}
function detect(text) {
  if (webURL(text)) return 'link';
  return /^(?:[$>]\s+|(?:git|npm|npx|pnpm|yarn|bun|node|python3?|pip3?|docker|kubectl|curl|wget|ssh|sudo|cd|ls|mkdir|echo|cargo|go|adb|winget|powershell|opencode)(?:\s|$)|(?:Get|Set|New|Remove|Start|Stop|Invoke)-\w+)/i.test(text) ? 'command' : 'note';
}
function resizeDraft() {
  draft.style.height = 'auto';
  draft.style.height = draft.scrollHeight + 'px';
  localStorage.draft = draft.value;
  const type = mode === 'auto' && draft.value.trim() ? detect(draft.value.trim()) : mode;
  draft.classList.toggle('code', type === 'command');
  $('#mode').className = type === 'auto' ? '' : `active ${type}`;
  $('#mode').replaceChildren(symbol(type), el('span', '', labels[type]), symbol('down'));
  $('#mode').title = mode === 'auto' ? 'Автоопределение типа' : labels[type];
}
function insertText(text) {
  draft.focus();
  draft.setRangeText(text, draft.selectionStart, draft.selectionEnd, 'end');
  resizeDraft();
}
function newEntry(kind, text) {
  return {id: crypto.randomUUID(), kind, text, created: Date.now(), pinned:false, folder:'inbox'};
}
function fileItem(blob, caption) {
  const image = /^image\/(png|jpe?g|gif|webp|bmp|avif)$/i.test(blob.type);
  const entry = newEntry(image ? 'image' : 'file', caption);
  entry.name = blob.name || (image ? 'Снимок.png' : 'Вложение');
  entry.size = blob.size;
  return {entry, blob};
}
async function save(items, originalDraft) {
  if (!items.length || !ready) return;
  try {
    if (originalDraft !== undefined) for (const {entry} of items) Object.assign(entry,draftMeta);
    await storage.add(items);
    if (draft.value === originalDraft) {
      draft.value = '';
      mode = 'auto';
      resetMeta();
      resizeDraft();
    }
    entries.push(...items.map(item => item.entry));
    syncChanged();
    channel?.postMessage('refresh');
    navigate('inbox');
    toast(items.length > 1 ? `Сохранено во входящие: ${items.length}` : 'Сохранено во входящие');
    if (document.body.classList.contains('mini') && !detail.open) win('dismiss');
    return true;
  } catch (error) { problem(error); }
}
async function saveText() {
  const text = draft.value.trim();
  if (!text) {
    draft.focus();
    return toast('Введите текст или добавьте файл');
  }
  if (mode === 'link' && !webURL(text)) return toast('Укажите ссылку с http:// или https://');
  if ($('#save').disabled) return;
  $('#save').disabled = true;
  try {
    await save([{entry:newEntry(mode === 'auto' ? detect(text) : mode, text)}], draft.value);
  } finally { $('#save').disabled = false; }
}
function saveFiles(files) {
  return save(Array.from(files, file => fileItem(file, draft.value.trim())), draft.value);
}
async function paste() {
  try {
    if (window.Pocket) return Pocket.paste();
    if (navigator.clipboard.read) {
      const items = await navigator.clipboard.read();
      const item = items.find(i => i.types.includes('image/png'));
      if (item) return saveFiles([await item.getType('image/png')]);
      const text = items.find(i => i.types.includes('text/plain'));
      if (text) return insertText(await (await text.getType('text/plain')).text());
    } else {
      const text = await navigator.clipboard.readText();
      if (text) return insertText(text);
    }
    toast('В буфере нет текста или изображения');
  } catch {
    draft.focus();
    toast('Вставьте вручную через Ctrl + V или меню поля');
  }
}
async function copy(text) {
  try {
    if (window.Pocket) Pocket.copy(text);
    else await navigator.clipboard.writeText(text);
    toast('Скопировано');
  } catch { toast('Выделите текст и скопируйте вручную'); }
}
async function download(entry) {
  try {
    if (window.Pocket) {
      Pocket.exportFile(entry.id, entry.name);
      return;
    }
    const blob = await storage.file(entry.id);
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = entry.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch { toast('Не удалось получить файл'); }
}
function belongs(entry, key) {
  if (key === 'group') return entry.folder !== 'trash' && matchesGroup(entry);
  if (key === 'pin') return entry.pinned && entry.folder !== 'trash';
  if (key in kinds) return entry.kind === key && entry.folder !== 'trash';
  return entry.folder === key;
}
function navigate(key) {
  section = key;
  query.value = '';
  $('header').classList.remove('searching');
  sidebar(false);
  render();
  window.scrollTo(0, 0);
}
function navigation(id, items) {
  const nodes = Object.entries(items).map(([key, title]) => {
    const b = button(key, title, () => navigate(key), key);
    if (key === section) {
      b.classList.add('active');
      b.setAttribute('aria-current', 'page');
    }
    b.append(el('span', 'num', entries.filter(e => belongs(e, key)).length));
    return b;
  });
  $(id).replaceChildren(...nodes);
}
function render() {
  navigation('#folders', folders);
  navigation('#kinds', kinds);
  scheduleReminders();
  $('#collections').replaceChildren(...[...new Set(entries.map(e=>e.collection).filter(Boolean))].map(name=>el('option','',name)));
  const title = section==='group'?groupFilter.title:folders[section] || kinds[section];
  $('h1').textContent = title;
  const words = query.value.toLowerCase().trim().split(/\s+/);
  visible = entries.filter(e => {
    if (!belongs(e, section)) return false;
    const contents = `${e.name || ''} ${e.text} ${describe(e)} ${e.ocr||''} ${e.previewTitle||''} ${e.previewText||''}`.toLowerCase();
    return words.every(w => contents.includes(w));
  }).sort((a, b) => (a.created - b.created) * (order === 'new' ? -1 : 1));
  $('#count').textContent = visible.length;
  $('#sort span').textContent = orders[order];
  $('#composer').hidden = section === 'trash';
  $('#review').hidden = !visible.length || section !== 'inbox';
  $('#grid').setAttribute('aria-pressed', !rows);
  $('#list').setAttribute('aria-pressed', rows);
  feed.classList.toggle('rows', rows);
  previews.disconnect();
  feed.querySelectorAll('img').forEach(release);
  feed.replaceChildren(...visible.map(card));
  $('#empty').hidden = visible.length > 0;
  if (visible.length) return;
  const hints = {
    group:['Записей нет','Здесь появятся подходящие записи.'],
    inbox:['Карман пока пуст', window.Pocket ?
      'Запишите мысль или отправьте сюда файл через «Поделиться».' :
      'Вставьте скриншот через Ctrl + V, перетащите файл или запишите мысль выше.'],
    pin:['Нет закреплённых записей', 'Нажмите на булавку в карточке, чтобы оставить важное под рукой.'],
    archive:['Архив пуст', 'Здесь будут записи, которые вы разобрали и решили оставить.'],
    trash:['Корзина пуста', 'Удалённые записи можно восстановить, пока вы не удалите их навсегда.']
  };
  const [heading, hint] = query.value.trim() ? ['Ничего не найдено', 'Измените запрос или выберите другой раздел.'] :
    hints[section] || ['Пока ничего нет', `Здесь появятся записи типа «${labels[section]}».`];
  $('#empty h2').textContent = heading;
  $('#empty p').textContent = hint;
}
function release(img) {
  if (img.src) URL.revokeObjectURL(img.src);
  img.removeAttribute('src');
}
const previews = new IntersectionObserver(changes => {
  for (const change of changes) {
    const img = change.target;
    if (!change.isIntersecting) continue;
    previews.unobserve(img);
    storage.file(img.dataset.id).then(blob => {
      if (blob && img.isConnected) img.src = URL.createObjectURL(blob);
    }).catch(() => img.hidden = true);
  }
}, {rootMargin:'350px'});
function picture(e, full) {
  const img = el('img', full ? 'full' : '');
  img.dataset.id = e.id;
  img.alt = e.name;
  img.onerror = () => img.replaceWith(el('p', 'muted', 'Предпросмотр недоступен'));
  if (full) {
    storage.file(e.id).then(blob => {
      if (blob && img.isConnected) img.src = URL.createObjectURL(blob);
    }).catch(() => img.hidden = true);
  } else previews.observe(img);
  return img;
}
function size(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1048576) return `${Math.ceil(bytes / 1024)} КБ`;
  return `${(bytes / 1048576).toFixed(1)} МБ`;
}
function date(e, full = false) {
  const time = new Date(e.created);
  if (!full && time.toDateString() === new Date().toDateString())
    return time.toLocaleTimeString('ru', {hour:'2-digit', minute:'2-digit'});
  return time.toLocaleString('ru', {day:'numeric', month:'short', year:full ? 'numeric' : undefined,
    hour:full ? '2-digit' : undefined, minute:full ? '2-digit' : undefined});
}
function badge(kind) {
  const badge = el('div', 'badge');
  badge.append(symbol(kind));
  return badge;
}
function externalLink(text, url) {
  const a = el('a', '', text);
  a.href = url.href;
  a.rel = 'noreferrer noopener';
  if (!window.Pocket) a.target = '_blank';
  return a;
}
function paragraph(text) {
  const p = el('p');
  let start = 0;
  for (const match of text.matchAll(/(?:https?:\/\/|www\.)[^\s<>"«»]+/gi)) {
    const fragment = match[0].replace(/[,.!?;:]+$/, '');
    const url = webURL(fragment);
    if (!url) continue;
    p.append(text.slice(start, match.index), externalLink(fragment, url));
    start = match.index + fragment.length;
  }
  p.append(text.slice(start));
  return p;
}
function content(e, full) {
  const box = el('div', full ? 'content' : 'preview');
  if (describe(e)) box.append(el('div','meta-tags',describe(e)));
  if (e.voice && full) playVoice(e,box);
  if (full && e.ocr) box.append(el('p','',e.ocr),button('copy','Скопировать текст',()=>copy(e.ocr),'soft'));
  if (e.kind === 'image' && (full || !rows)) box.append(picture(e, full));
  if (e.name) box.append(el('h3', '', e.name), el('p', 'muted', size(e.size)));
  if (e.kind === 'link') {
    const url = webURL(e.text);
    if (url) {
      if (e.cover && /^data:image\/(?:jpeg|png|webp);base64,/.test(e.cover) && (full || !rows)) {
        const img = el('img',full?'full':''); img.src=e.cover;box.append(img);
      }
      box.append(el('h3', '', e.previewTitle || url.hostname));
      if (e.previewText) box.append(el('p','muted',e.previewText));
      if (full) {
        const a = externalLink(e.text, url);
        a.append(' ', symbol('external'));
        box.append(a);
        return box;
      }
    }
  }
  if (e.text) {
    if (full && e.kind !== 'command') box.append(paragraph(e.text));
    else box.append(el(full ? 'pre' : 'p', '', e.text));
  }
  return box;
}
function pinButton(e) {
  const b = button('pin', e.pinned ? 'Открепить' : 'Закрепить', () =>
    change(e, {pinned:!e.pinned}, e.pinned ? 'Откреплено' : 'Закреплено'), e.pinned ? 'pinned' : '', true);
  b.setAttribute('aria-pressed', e.pinned);
  return b;
}
function transferButton(e, compact) {
  const archive = e.folder === 'inbox';
  return button(archive ? 'archive' : 'restore', archive ? 'В архив' : 'Во входящие',
    () => change(e, {folder:archive ? 'archive' : 'inbox'}, archive ? 'В архиве' : 'Во входящих'),
    compact ? '' : 'primary', compact);
}
function card(e) {
  const node = el('article', e.kind);
  node.tabIndex = 0;
  node.onclick = () => showEntry(e);
  node.onkeydown = event => {
    if (event.target === node && ['Enter',' '].includes(event.key)) {
      event.preventDefault();
      showEntry(e);
    }
  };
  const head = el('div', 'head'), end = el('div', 'end');
  head.append(badge(e.kind), el('span', '', labels[e.kind]), el('div', 'spacer'));
  if (e.folder !== 'trash') head.append(pinButton(e));
  end.append(el('span', '', date(e)), el('div', 'spacer'));
  if (e.name) end.append(button('download', 'Скачать', () => download(e), '', true));
  else end.append(button('copy', 'Скопировать', () => copy(e.text), '', true));
  end.append(transferButton(e, true), deleteButton(e));
  node.append(head, content(e, false), end);
  return node;
}

async function change(e, patch, message, next) {
  const updated = {...e, ...patch};
  try {
    if (!await storage.update(updated)) return toast('Запись уже изменилась. Откройте её заново.');
    syncChanged();
    entries = entries.map(item => item.id === e.id ? updated : item);
    channel?.postMessage('refresh');
    render();
    if (next) return next();
    if (detail.open) detail.close();
    toast(message, patch.folder ? () => change(updated, {folder:e.folder}, 'Действие отменено') : null);
  } catch (error) { problem(error); }
}
function deleteButton(e, next) {
  if (e.folder !== 'trash') return button('trash', 'В корзину',
    () => change(e, {folder:'trash'}, 'Перемещено в корзину', next), 'danger', true);
  return button('trash', 'Удалить навсегда', () => {
    dialog('Удалить навсегда?', 'trash', 'trash');
    const bottom = el('div', 'bottom');
    bottom.append(button(null, 'Отмена', () => detail.close(), 'soft'),
      button('trash', 'Удалить', async () => {
        try {
          await storage.remove(e.id);
          syncChanged();
          entries = entries.filter(item => item.id !== e.id);
          channel?.postMessage('refresh');
          render();
          detail.close();
          toast('Запись удалена');
        } catch (error) { problem(error); }
      }, 'danger'));
    detail.append(el('p', '', 'Восстановить эту запись будет нельзя.'), bottom);
  }, 'danger', true);
}
function dialog(title, kind, cls) {
  cleanupMedia();
  notice.hidden = true;
  document.body.append(notice);
  detail.querySelectorAll('img').forEach(release);
  detail.className = cls || kind;
  detail.setAttribute('aria-label', title);
  const row = el('div', 'row');
  row.append(badge(kind), title, el('div', 'spacer'), button('close', 'Закрыть', () => detail.close(), 'square', true));
  detail.replaceChildren(row);
  if (!detail.open) detail.showModal();
  detail.scrollTop = 0;
}
function showEntry(e, review) {
  dialog(review ? `Разбор · ${review.index} из ${review.total}` : labels[e.kind], e.kind);
  const bottom = el('div', 'bottom');
  const meta = el('p', 'muted', `${folders[e.folder]} · ${date(e, true)}`);
  if (review) {
    bottom.append(deleteButton(e, review.next),
      button(null, 'Пропустить', review.next, 'soft'), el('div', 'spacer'),
      button('archive', 'В архив', () => change(e, {folder:'archive'}, '', review.next), 'primary'));
  } else {
    if (e.folder !== 'trash') bottom.append(button('edit', 'Изменить', () => edit(e), '', true));
    bottom.append(deleteButton(e), el('div', 'spacer'));
    if (e.text) bottom.append(button('copy', 'Копировать', () => copy(e.text), 'soft', !!e.name));
    if (e.name) bottom.append(button('download', 'Скачать', () => download(e), 'soft'));
    bottom.append(transferButton(e, false));
  }
  detail.append(meta, content(e, true));
  if (!review && e.folder!=='trash' && e.kind==='image')
    detail.append(button('search','Распознать текст',()=>ocr(e),'soft'));
  if (!review && e.folder!=='trash' && e.kind==='link' && webURL(e.text)?.protocol==='https:')
    detail.append(button('external','Загрузить превью сайта',()=>linkPreview(e),'soft'));
  detail.append(bottom);
}
function edit(e) {
  dialog('Изменить запись', e.kind);
  const text = el('textarea');
  const form = grouping(e);
  text.value = e.text;
  text.placeholder = e.name ? 'Комментарий к файлу' : labels[e.kind];
  text.setAttribute('aria-label', text.placeholder);
  const bottom = el('div', 'bottom');
  function commit() {
    const value = text.value.trim();
    if (!value && !e.name) return toast('Введите текст');
    if (e.kind === 'link' && !webURL(value)) return toast('Укажите ссылку с http:// или https://');
    const patch = {text:value,...form.values()};
    if(e.kind==='link' && value!==e.text) Object.assign(patch,{previewTitle:'',previewText:'',cover:''});
    change(e, patch, 'Изменения сохранены');
  }
  text.onkeydown = event => {
    if (prefs.keys && event.ctrlKey && event.key === 'Enter') commit();
  };
  bottom.append(button(null, 'Отмена', () => showEntry(e)), el('div', 'spacer'), button('check', 'Сохранить', commit, 'primary'));
  detail.append(text, form.box, bottom);
  text.focus();
}
function review() {
  const queue = visible.map(e => e.id);
  let index = 0;
  function next() {
    while (index < queue.length) {
      const id = queue[index++];
      const entry = entries.find(e => e.id === id && e.folder === 'inbox');
      if (entry) return showEntry(entry, {index, total:queue.length, next});
    }
    detail.close();
    toast('Разбор завершён');
  }
  next();
}
function help() {
  sidebar(false);
  dialog('Как пользоваться', 'help');
  const topics = [
    ['Быстрый ввод', window.Pocket ?
      'Отправляйте текст, ссылки и файлы из других приложений через «Поделиться» → «Разбери потом».' :
      'Ctrl + Enter сохраняет запись. Ctrl + V вставляет текст или сохраняет скриншот. Ctrl + F ищет в текущем разделе.' +
       (window.razberiLinux ? ' Для мини-окна и снимка используйте «Инструменты». В X11 доступны Ctrl + Alt + Пробел и Ctrl + Alt + S. В Wayland назначьте сочетания в настройках системы. Ctrl + Q завершает программу.' :
       desktopHost ? ' Ctrl + Alt + Пробел открывает мини-окно. Ctrl + Alt + S сохраняет снимок области. Крестик и сворачивание прячут окно в трей. Правый клик по значку открывает меню автозапуска и выхода.' : '')],
    ['Организация', 'Кнопка «•••» добавляет папку, теги и напоминание. Эти параметры можно изменить карандашом в карточке. Микрофон записывает голосовую заметку.'],
    ['Инструменты', 'В боковом меню доступны поиск дубликатов, резервные копии, защита приложения и облако. Для распознавания текста откройте изображение. Для загрузки превью откройте HTTPS-ссылку.'],
    ['Тип записи', 'Ссылки и знакомые команды распознаются автоматически. Кнопка рядом с буфером обмена позволяет выбрать тип вручную. Команды можно копировать, они не запускаются.'],
    ['Вложения', 'При выборе файла он сразу сохраняется. Текст в поле станет подписью к каждому выбранному файлу.'],
    ['Разбор', '«Разобрать» показывает входящие по очереди. Нужное отправьте в архив, остальное пропустите или уберите в корзину. Булавка закрепляет запись. Фильтры по типу включают архив.'],
    ['На устройстве', 'Записи и копии файлов хранятся локально. В разделе «Синхронизация» можно связать ПК и телефон в одной сети. Очистка данных приложения удалит местные копии.']
  ];
  for (const [title, body] of topics) detail.append(el('h3', '', title), el('p', '', body));
}
function menu(anchor, options, selected, pick) {
  if (!popup.hidden && menuTarget === anchor) return popup.hidden = true;
  menuTarget = anchor;
  popup.replaceChildren(...Object.entries(options).map(([key, label]) => {
    const b = button(key in paths ? key : 'sort', label, () => {
      popup.hidden = true;
      pick(key);
      anchor.focus();
    }, key);
    if (key === selected) b.append(symbol('check'));
    return b;
  }));
  popup.hidden = false;
  const rect = anchor.getBoundingClientRect();
  popup.style.left = Math.max(6, Math.min(rect.left, innerWidth - popup.offsetWidth - 8)) + 'px';
  popup.style.top = Math.max(6, rect.bottom + popup.offsetHeight < innerHeight ?
    rect.bottom + 5 : rect.top - popup.offsetHeight - 5) + 'px';
  popup.querySelector('button').focus();
}
function sidebar(open) {
  document.body.classList.toggle('open', open);
  $('#veil').hidden = !open;
}
function search(open) {
  $('header').classList.toggle('searching', open);
  if (open) { query.focus(); query.select(); }
  else { query.value = ''; query.blur(); render(); }
}
function back() {
  if ($('#gate').open) return false;
  if (!popup.hidden) { popup.hidden = true; menuTarget.focus(); }
  else if (detail.open) detail.close();
  else if (document.body.classList.contains('open')) sidebar(false);
  else if ($('header').classList.contains('searching') || query.value) search(false);
  else if (document.body.classList.contains('mini')) win('dismiss');
  else return false;
  return true;
}
function quickCapture() {
  if (detail.open) return;
  navigate('inbox');
  draft.focus();
}
function bind() {
  initLibrary();
  draft.value = localStorage.draft || '';
  draft.oninput = resizeDraft;
  resizeDraft();
  $('#save').onclick = saveText;
  $('#paste').onclick = paste;
  $('#attach').onclick = () => window.Pocket ? Pocket.pick() : $('#picker').click();
  $('#picker').onchange = event => {
    saveFiles(event.target.files);
    event.target.value = '';
  };
  $('#mode').onclick = event => menu(event.currentTarget,
    {auto:labels.auto, note:labels.note, link:labels.link, command:labels.command}, mode, key => {
      mode = key;
      resizeDraft();
    });
  $('#sort').onclick = event => menu(event.currentTarget, orders, order, key => {
    localStorage.order = order = key;
    render();
  });
  for (const layout of ['list','grid']) $('#' + layout).onclick = () => {
    localStorage.layout = layout;
    rows = layout === 'list';
    render();
  };
  $('#review').onclick = review;
  $('#help').onclick = help;
  $('#settings').onclick = settings;
  applyTheme();
  applyKeys();
  $('#hamburger').onclick = () => sidebar(true);
  $('#veil').onclick = () => sidebar(false);
  $('#searchToggle').onclick = () => search(!$('header').classList.contains('searching'));
  query.oninput = render;
  detail.onclose = () => {
    if (detail.open) return;
    cleanupMedia();
    detail.querySelectorAll('input[type=password]').forEach(input=>input.value='');
    detail.querySelectorAll('img').forEach(release);
    if (detail.contains(notice)) notice.hidden = true;
  };
  detail.onclick = event => {
    if (event.target !== detail) return;
    const r = detail.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)
      detail.close();
  };
  document.addEventListener('pointerdown', event => {
    if (!popup.contains(event.target) && !menuTarget?.contains(event.target)) popup.hidden = true;
  });
  window.addEventListener('scroll', () => popup.hidden = true);
  window.addEventListener('resize', () => popup.hidden = true);
  document.onkeydown = event => {
    if ($('#gate').open) return;
    if (event.key === 'Escape' && back()) return event.preventDefault();
    if (!prefs.keys || detail.open || event.isComposing || !(event.ctrlKey || event.metaKey)) return;
    if (event.code === 'KeyF') { event.preventDefault(); search(true); }
    if (event.key === 'Enter' && !$('#composer').hidden) { event.preventDefault(); saveText(); }
  };
  document.onpaste = event => {
    if ($('#gate').open || detail.open || event.target === query || (!prefs.keys && event.target !== draft)) return;
    const data = event.clipboardData;
    if (data.files.length) {
      event.preventDefault();
      saveFiles(data.files);
    } else if (event.target !== draft && data.getData('text/plain')) {
      event.preventDefault();
      quickCapture();
      insertText(data.getData('text/plain'));
    }
  };
  document.ondragover = event => {
    event.preventDefault();
    if (!detail.open && event.dataTransfer.types.includes('Files')) $('#drop').hidden = false;
  };
  document.ondragleave = event => { if (!event.relatedTarget) $('#drop').hidden = true; };
  document.ondrop = event => {
    event.preventDefault();
    $('#drop').hidden = true;
    if (detail.open || $('#gate').open) return;
    if (event.dataTransfer.files.length) return saveFiles(event.dataTransfer.files);
    const text = event.dataTransfer.getData('text/plain');
    if (text) { quickCapture(); insertText(text); }
  };
  if (channel) channel.onmessage = async () => {
    entries = await storage.entries();
    render();
  };
}
async function start() {
  try {
    await storage.open();
    entries = await storage.entries();
    bind();
    render();
    ready = true;
    initUpdates();
    initSync();
    desktopHost?.postMessage('ready');
    if (window.Pocket) Pocket.ready();
  } catch (error) {
    console.error(error);
    $('#composer').hidden = true;
    $('#empty').hidden = false;
    $('#empty h2').textContent = 'Хранилище недоступно';
    $('#empty p').textContent = 'Разрешите хранение данных на устройстве и откройте приложение заново.';
  }
}
// The Android host offers short-lived, read-only URLs for explicitly shared files.
async function receiveAndroid({files, text, source}) {
  const original = source === 'pick' ? draft.value : undefined;
  const items = [];
  try {
    for (const {token, name} of files) {
      const response = await fetch('/incoming/' + token);
      if (!response.ok) throw new Error('Вложение недоступно');
      const blob = await response.blob();
      const file = new File([blob], name, {type:blob.type});
      if (source==='backup') return restorePrompt(file);
      items.push(fileItem(file, original?.trim() || text));
    }
    if (!items.length && text.trim()) items.push({entry:newEntry(detect(text.trim()), text.trim())});
    if (!items.length) return toast('Не удалось получить запись');
    await save(items, original);
  } catch { toast('Не удалось прочитать вложение'); }
  finally { for (const {token} of files) Pocket.release(token); }
}
async function writeAndroid(id) {
  try {
    const blob = id === 'backup' ? backupBlob : await storage.file(id);
    for (let offset = 0; offset < blob.size; offset += 196608) {
      const chunk = new Uint8Array(await blob.slice(offset, offset + 196608).arrayBuffer());
      let raw = '';
      for (let i = 0; i < chunk.length; i += 8192)
        raw += String.fromCharCode(...chunk.subarray(i, i + 8192));
      if (!Pocket.write(btoa(raw))) throw new Error('Ошибка записи');
    }
    if (!Pocket.finishExport()) throw new Error('Ошибка закрытия файла');
    toast('Файл сохранён');
  } catch {
    Pocket.finishExport();
    toast('Не удалось сохранить файл полностью');
  }
}
start();
