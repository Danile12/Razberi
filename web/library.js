'use strict';
const desktop = !!desktopHost;
let draftMeta = {}, groupFilter = null, duplicateIds = new Set(), reminderCache = '';
function win(action) { desktopHost?.postMessage('desk:' + action); }
function field(label, value = '', type = 'text', placeholder = '') {
  const box = el('label','field',label), input = el('input');
  input.type = type;
  input.value = value;
  input.autocomplete = 'off';
  input.placeholder = placeholder;
  box.append(input);
  return {box, input};
}
function footer(...buttons) {
  const bar = el('div','bottom');
  bar.append(...buttons);
  return bar;
}
function navButton(icon, title, action) {
  return button(icon, title, action, 'option-row');
}
function grouping(item = {}) {
  const collection = field('Папка',item.collection || '', 'text','Например, Работа');
  collection.input.setAttribute('list','collections');
  collection.input.maxLength = 60;
  const tags = field('Теги через запятую',(item.tags || []).join(', '),'text','Идеи, на выходные');
  tags.input.maxLength = 240;
  const when = field('Напомнить','', 'datetime-local');
  function setTime(d) {
    when.input.value = d ? new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16) : '';
  }
  if (item.due) setTime(new Date(item.due));
  const times = el('div','pills');
  times.append(button(null,'Через час',()=>setTime(new Date(Date.now()+3600000)),'soft'),
    button(null,'Завтра в 10',()=>{const d = new Date();d.setDate(d.getDate()+1);d.setHours(10,0);setTime(d);},'soft'),
    button(null,'Убрать',()=>setTime(null),'soft'));
  const box = el('div','group-fields');
  box.append(collection.box, tags.box, when.box, times);
  return {box, values() {
    const due = Date.parse(when.input.value) || 0;
    if (due > Date.now() && window.Pocket) Pocket.notifications();
    return {collection:collection.input.value.trim(),tags:[...new Set(tags.input.value.split(',').map(t=>t.trim().replace(/^#/,'')).filter(Boolean))],due};
  }};
}
function resetMeta() {
  draftMeta = {};
  $('#extras').classList.remove('marked');
}
function editMeta() {
  const form = grouping(draftMeta);
  dialog('Параметры записи','folder');
  detail.append(form.box,footer(button(null,'Сбросить',()=>{resetMeta();detail.close();}),el('div','spacer'),
    button('check','Применить',()=>{
      draftMeta = form.values();
      $('#extras').classList.toggle('marked',!!(draftMeta.collection || draftMeta.tags.length || draftMeta.due));
      detail.close();
    },'primary')));
}
function matchesGroup(e) {
  if (groupFilter.type === 'collection') return e.collection === groupFilter.value;
  if (groupFilter.type === 'tag') return e.tags?.includes(groupFilter.value);
  if (groupFilter.type === 'alarm') return e.due > 0;
  return duplicateIds.has(e.id);
}
function filterGroup(type,value,title) {
  groupFilter = {type,value,title};
  detail.close();
  navigate('group');
}
function organize() {
  sidebar(false);
  dialog('Папки и теги','folder');
  const all = entries.filter(e=>e.folder !== 'trash');
  for (const [type,title,values] of [['collection','Папки',all.map(e=>e.collection)],['tag','Теги',all.flatMap(e=>e.tags||[])]]) {
    const chips = el('div','pills');
    for (const name of [...new Set(values.filter(Boolean))].sort()) {
      const label = (type === 'tag' ? '#' : '') + name;
      chips.append(button(null,label,()=>filterGroup(type,name,label),'soft'));
    }
    if (!chips.children.length) chips.append(el('p','muted','Добавьте через «•••» при сохранении или при редактировании записи.'));
    detail.append(el('h3','',title), chips);
  }
  detail.append(navButton('bell','Все напоминания',()=>filterGroup('alarm','','Напоминания')),
    navButton('copy','Найти дубликаты',duplicates));
}
async function duplicates() {
  dialog('Поиск дубликатов','copy');
  const status = el('p','muted','Сравниваем записи и файлы…');
  detail.append(status);
  const byKey = new Map(), repeated = new Set();
  try {
    for (const e of entries) {
      if (!detail.open || !status.isConnected) return;
      if (e.folder === 'trash') continue;
      let key = e.kind + ':' + e.text.trim();
      if (e.name) {
        const file = await storage.file(e.id);
        key = 'bytes:' + await checksum(await file.arrayBuffer());
      }
      if (byKey.has(key)) { repeated.add(byKey.get(key)); repeated.add(e.id); }
      byKey.set(key,e.id);
    }
    duplicateIds = repeated;
    if (!repeated.size) status.textContent = 'Совпадений нет.';
    else filterGroup('duplicate','','Дубликаты');
  } catch { status.textContent = 'Не удалось прочитать один из файлов.'; }
}
function describe(e) {
  const labels = [e.collection,...(e.tags||[]).map(t=>'#'+t)];
  if (e.due) labels.push('⏰ '+ new Date(e.due).toLocaleString('ru',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}));
  return labels.filter(Boolean).join(' · ');
}
function scheduleReminders() {
  const alarms = entries.filter(e=>e.due && e.folder!=='trash').map(e=>({id:e.id,at:e.due}));
  const json = JSON.stringify(alarms);
  if (json === reminderCache) return;
  reminderCache = json;
  if (window.Pocket) Pocket.alarms(json);
  else win('alarms:'+json);
}
function toolsMenu() {
  sidebar(false);
  dialog('Инструменты','layers','tools');
  if (desktop) {
    detail.append(navButton('camera','Выделить область экрана',()=>{detail.close();win('screen');}),
      navButton('note','Быстрая запись поверх окон',()=>{detail.close();win('mini');}),
      navButton('clipboard','История буфера обмена',clipboardSettings));
  }
  detail.append(navButton('mic','Голосовая заметка',recordVoice),
    navButton('copy','Найти дубликаты',duplicates),
    navButton('bell','Напоминания',()=>filterGroup('alarm','','Напоминания')),
    navButton('download','Резервные копии',backups),
    navButton('cloud','Облако WebDAV',cloudPanel),
    navButton('lock','Защита приложения',securityPanel));
}
function clipboardSettings() {
  dialog('История буфера','clipboard');
  const enabled = localStorage.clipboard === 'on';
  detail.append(el('p','muted','Пока приложение работает и разблокировано, скопированный текст до 16 000 символов попадает во входящие с тегом #буфер. Текст может содержать пароли и попадать в синхронизацию. Выключайте историю при работе с личными данными.'),
    footer(button(null,enabled?'Выключить':'Включить историю',()=>{
      localStorage.clipboard = enabled?'off':'on';
      win('clipboard:'+localStorage.clipboard);
      detail.close();
      toast(enabled?'История выключена':'История включена');
    },'primary')));
}
function appearance() {
  dialog('Внешний вид','settings');
  for (const [key,title,options] of [
    ['accent','Цвет акцента',{gold:'Лимон',mint:'Мята',violet:'Сирень',blue:'Небо'}],
    ['density','Размер карточек',{small:'Малый',normal:'Обычный',large:'Большой'}],
    ['font','Шрифт',{onest:'Onest',system:'Системный',serif:'С засечками'}]
  ]) {
    const bar = el('div','pills');
    for(const [id,label] of Object.entries(options)) {
      const b = button(null,label,()=>{
        localStorage[key] = id;
        document.documentElement.dataset[key] = id;
        for(const other of bar.children) other.className = other === b ? 'primary' : 'soft';
      },document.documentElement.dataset[key]===id?'primary':'soft');
      bar.append(b);
    }
    detail.append(el('h3','',title),bar);
  }
  detail.append(footer(button(null,'К настройкам',settings,'soft')));
}
function initLibrary() {
  for (const [key,d] of Object.entries({accent:'gold',density:'normal',font:'onest'}))
    document.documentElement.dataset[key] = localStorage[key] || d;
  $('#extras').onclick = editMeta;
  $('#organize').onclick = organize;
  $('#tools').onclick = toolsMenu;
  $('#voice').onclick = recordVoice;
  $('#expand').onclick = ()=>win('expand');
  if (desktop) desktopHost.addEventListener('message',async ({data})=>{
    if (typeof data!=='string') return;
    if (data.startsWith('info:')) return toast(data.slice(5));
    if (data.startsWith('startup:') && window.razberiLinux) {
      desktopHost.startup=data==='startup:on';
      $('#startup')?.setAttribute('aria-checked', desktopHost.startup);
    }
    if (data.startsWith('net:')) return serviceReply(JSON.parse(data.slice(4)));
    if (data==='lock') return lockApp();
    if (data==='due' && !$('#gate').open) toast('Время напоминания. Откройте «Инструменты» → «Напоминания».');
    if (data==='alarm-error') toast('Не удалось установить напоминание');
    if (data==='expand') document.body.classList.remove('mini');
    if (data==='reminders') filterGroup('alarm','','Напоминания');
    if (data==='mini') {
      if (detail.open || $('#gate').open) return win('expand');
      document.body.classList.add('mini');
      quickCapture();
    }
    if (data.startsWith('shot:')) {
      const file = new File([unbase(data.slice(5))],`Снимок ${Date.now()}.png`,{type:'image/png'});
      await save([{...fileItem(file,'')}]);
    }
    if (data.startsWith('clip:') && !$('#gate').open && localStorage.clipboard==='on') {
      const text = data.slice(5).trim();
      if (!text || entries.some(e=>e.text===text && e.folder==='inbox')) return;
      const entry = {...newEntry(detect(text),text), tags:['буфер']};
      await storage.add([{entry}]);
      entries.push(entry);
      render();
      syncChanged();
    }
  });
  initLock();
}
