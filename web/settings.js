'use strict';
const desktopHost = window.razberiLinux || window.chrome?.webview;
const prefs = {
  theme: localStorage.theme === 'dark' ? 'dark' : 'light',
  keys: localStorage.hotkeys !== 'off'
};
document.documentElement.dataset.theme = prefs.theme;
if(localStorage.pin) document.documentElement.dataset.locked='true';
function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  desktopHost?.postMessage('theme:' + prefs.theme);
  if (window.Pocket) Pocket.theme(prefs.theme === 'dark');
}

function applyKeys() {
  $('kbd').hidden = !prefs.keys;
  $('#save').title = prefs.keys ? 'Сохранить (Ctrl + Enter)' : 'Сохранить';
  desktopHost?.postMessage('hotkeys:' + (prefs.keys ? 'on' : 'off'));
}
let updates = null, announced = '';
function updateCommand(action) {
  if (window.Pocket) Pocket.update(action);
  else desktopHost?.postMessage('update:' + action);
}
function initUpdates() {
  if (window.Pocket) {
    updateCommand('status');
    const check = () => { if (!document.hidden) updateCommand('auto'); };
    check();
    setInterval(check, 3600000);
    document.addEventListener('visibilitychange', check);
  } else if (desktopHost) {
    desktopHost.addEventListener('message', ({data}) => {
      if (typeof data === 'string' && data.startsWith('update:')) updateStatus(JSON.parse(data.slice(7)));
    });
  }
}
function updateStatus(state) {
  updates = state;
  $('#settings').classList.toggle('has-update', !!state.version);
  if (state.version && announced !== state.version && !detail.open) {
    announced = state.version;
    toast(`Доступна версия ${state.version} · Откройте настройки`);
  }
  const block = $('#updatePanel');
  if (block) renderUpdates(block);
  if (detail.open && detail.classList.contains('release')) {
    $('#installUpdate').disabled = !!state.busy || !state.version;
    $('#installInfo').textContent = state.message;
  }
}
function renderUpdates(block) {
  block.replaceChildren();
  block.hidden = !updates;
  if (!updates) return;
  const toggle = button(null, 'Проверять обновления', () => updateCommand(updates.auto ? 'off' : 'on'), 'key-toggle');
  toggle.setAttribute('role','switch');
  toggle.setAttribute('aria-checked', updates.auto);
  toggle.disabled = updates.busy;
  toggle.append(el('span','toggle-track'));
  const actions = el('div', 'update-row');
  const check = button(null, 'Проверить обновления', () => updateCommand('check'), 'soft');
  check.disabled = updates.busy;
  actions.append(check);
  if (updates.version) {
    const review = button(null, 'Версия ' + updates.version, reviewUpdate, 'primary');
    review.disabled = updates.busy;
    actions.append(review);
  }
  const status = el('p','muted', updates.message || (updates.version ?
    `Доступно обновление ${updates.version}. Посмотрите изменения перед установкой.` :
    'Автопроверка на GitHub каждые 12 часов. Установка только с вашего согласия.'));
  status.setAttribute('role','status');
  block.append(toggle, el('div','version-label', 'Разбери потом · ' + updates.current), status, actions);
}
function reviewUpdate() {
  dialog('Обновление ' + updates.version, 'settings', 'release');
  const notes = updates.notes.split('### SHA-256')[0].replace(/^#+\s*/gm,'')
    .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*/g,'').trim();
  const info = el('p', 'muted');
  info.id = 'installInfo';
  const install = button('download', window.razberiLinux ? 'Открыть GitHub' : 'Установить', () => {
    if (syncing) { info.textContent = 'Дождитесь окончания синхронизации.'; return; }
    updateCommand('install');
  }, 'primary');
  install.id = 'installUpdate';
  const bottom = el('div','bottom');
  bottom.append(button(null, 'Позже', () => detail.close(), 'soft'), el('div','spacer'), install);
  detail.append(el('p','release-notes', notes || 'Доступна новая версия приложения.'),
    el('p','muted',window.razberiLinux ? 'Скачайте новый пакет Linux на странице релиза и установите его поверх текущей версии.' :
      window.Pocket ? 'После проверки APK Android запросит подтверждение установки.' :
      'После проверки подписи приложение перезапустится. Ваши записи и настройки сохранятся.'),
    info, bottom);
}
function settings() {
  sidebar(false);
  dialog('Настройки', 'settings');
  const themes = el('div', 'theme-options');
  const update = () => {
    applyTheme();
    for (const option of themes.children) option.setAttribute('aria-pressed', option.dataset.theme === prefs.theme);
  };
  for (const [value, title, glyph] of [['light','Светлая','sun'],['dark','Тёмная','moon']]) {
    const option = button(glyph, title, () => {
      localStorage.theme = prefs.theme = value;
      update();
    });
    option.dataset.theme = value;
    themes.append(option);
  }
  update();
  const toggle = button(null, 'Горячие клавиши', () => {
    prefs.keys = !prefs.keys;
    localStorage.hotkeys = prefs.keys ? 'on' : 'off';
    toggle.setAttribute('aria-checked', prefs.keys);
    applyKeys();
  }, 'key-toggle');
  toggle.setAttribute('role','switch');
  toggle.setAttribute('aria-checked', prefs.keys);
  toggle.append(el('span', 'toggle-track'));
  const bottom = el('div','bottom');
  const block = el('section');
  block.id = 'updatePanel';
  renderUpdates(block);
  bottom.append(el('div','spacer'), button('check', 'Готово', () => detail.close(), 'primary'));
  detail.append(el('h3','','Тема оформления'), themes, toggle,
    el('p','muted', (window.razberiLinux ? 'В X11: Ctrl + Alt + Пробел — быстрый ввод, Ctrl + Alt + S — снимок. В Wayland назначьте razberi --quick и razberi --capture в настройках системы. ' :
      desktopHost ? 'Ctrl + Alt + Пробел — быстрый ввод. ' : '') +
      'Ctrl + Enter — сохранить, Ctrl + F — поиск. Копирование и вставка в поле ввода работают всегда.'),
    navButton('settings','Цвет, карточки и шрифт',appearance),
    navButton('lock','Защита приложения',securityPanel),block, bottom);
  if (window.razberiLinux) {
    const startup=button(null,'Запускать при входе в Linux',()=>win('startup'),'key-toggle');
    startup.id='startup';
    startup.setAttribute('role','switch');
    startup.setAttribute('aria-checked',window.razberiLinux.startup);
    startup.append(el('span','toggle-track'));
    block.before(startup);
  }
}
