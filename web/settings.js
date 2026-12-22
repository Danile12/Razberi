'use strict';
const prefs = {
  theme: localStorage.theme === 'dark' ? 'dark' : 'light',
  keys: localStorage.hotkeys !== 'off'
};
document.documentElement.dataset.theme = prefs.theme;
function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  window.chrome?.webview?.postMessage('theme:' + prefs.theme);
  if (window.Pocket) Pocket.theme(prefs.theme === 'dark');
}

function applyKeys() {
  $('kbd').hidden = !prefs.keys;
  $('#save').title = prefs.keys ? 'Сохранить (Ctrl + Enter)' : 'Сохранить';
  window.chrome?.webview?.postMessage('hotkeys:' + (prefs.keys ? 'on' : 'off'));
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
  bottom.append(el('div','spacer'), button('check', 'Готово', () => detail.close(), 'primary'));
  detail.append(el('h3','','Тема оформления'), themes, toggle,
    el('p','muted', (window.chrome?.webview ? 'Ctrl + Alt + Пробел — быстрый ввод. ' : '') +
      'Ctrl + Enter — сохранить, Ctrl + F — поиск. Копирование и вставка в поле ввода работают всегда.'),
    el('p','muted','Настройки сохраняются только на этом устройстве.'), bottom);
}
