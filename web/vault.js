'use strict';
const encoder = new TextEncoder();
let backupBlob, pendingRestore, cloudSession, cloudBusy = false, cloudTimer, pinAttempts = 0, lockUntil = 0;
const randomBytes = length=>crypto.getRandomValues(new Uint8Array(length));
async function derive(secret,salt,usage) {
  const raw=await crypto.subtle.importKey('raw',encoder.encode(secret),'PBKDF2',false,['deriveKey','deriveBits']);
  const params={name:'PBKDF2',hash:'SHA-256',salt,iterations:600000};
  if(usage==='pin') return base64(new Uint8Array(await crypto.subtle.deriveBits(params,raw,256)));
  return crypto.subtle.deriveKey(params,raw,{name:'AES-GCM',length:256},false,[usage]);
}
function unlocked() {
  $('#gate').close();
  $('#gate').replaceChildren();
  document.documentElement.removeAttribute('data-locked');
  pinAttempts=0;
  win('clipboard:'+(localStorage.clipboard||'off'));
  if(window.Pocket) Pocket.secure(!!localStorage.pin);
  if(pendingRestore) {
    const file=pendingRestore;
    pendingRestore=null;
    restorePrompt(file);
  }
}
function biometricResult(success) {
  if($('#gate').open && success && localStorage.bio==='on') unlocked();
}
function lockApp() {
  if(!localStorage.pin || $('#gate').open)return;
  document.documentElement.dataset.locked='true';
  win('clipboard:off');
  if(detail.open) detail.close();
  cleanupMedia();
  popup.hidden=true;notice.hidden=true;
  const gate=$('#gate'),pin=field('PIN-код','','password');
  pin.input.inputMode='numeric';
  const info=el('p','muted');
  let busy=false;
  const check=async()=>{
    if(busy || Date.now()<lockUntil)return;
    busy=true;
    try {
      const current=JSON.parse(localStorage.pin);
      if(await derive(pin.input.value,unbase(current.salt),'pin')===current.hash) {unlocked();return;}
      pin.input.value='';
      info.textContent='Неверный PIN-код';
      if(++pinAttempts%5===0) {lockUntil=Date.now()+30000;info.textContent='Повторите через 30 секунд.';}
    } finally {busy=false;}
  };
  pin.input.onkeydown=e=>{if(e.key==='Enter')check();};
  gate.replaceChildren(el('h2','','Разбери потом'),pin.box,info,button('lock','Открыть',check,'primary'));
  if(window.Pocket && localStorage.bio==='on') gate.append(button(null,'Биометрия',()=>Pocket.biometric(),'soft'));
  gate.oncancel=e=>e.preventDefault();
  gate.showModal();
  pin.input.focus();
}
function securityPanel() {
  dialog('Защита приложения','lock');
  const current=field('Текущий PIN','','password'),next=field('Новый PIN (4–12 цифр)','','password'),confirm=field('Повторите PIN','','password');
  const info=el('p','muted','Блокировка защищает интерфейс при открытии и сворачивании приложения. Локальная библиотека хранится без дополнительного шифрования. Сохраните PIN: восстановить его нельзя.');
  detail.append(info);
  if(localStorage.pin)detail.append(current.box);
  detail.append(next.box,confirm.box);
  for(const entry of [current,next,confirm])entry.input.inputMode='numeric';
  const bio=el('input');bio.type='checkbox';bio.checked=localStorage.bio==='on';
  if(window.Pocket && Pocket.supportsBio()) {
    const label=el('label','bio-label');label.append(bio,'Разблокировка по биометрии');detail.append(label);
  }
  async function commit(remove) {
    if(localStorage.pin) {
      const old=JSON.parse(localStorage.pin);
      if(await derive(current.input.value,unbase(old.salt),'pin')!==old.hash) return toast('Неверный текущий PIN');
    }
    if(remove){delete localStorage.pin;delete localStorage.bio;}
    else {
      if(next.input.value || !localStorage.pin) {
        if(!/^\d{4,12}$/.test(next.input.value)||next.input.value!==confirm.input.value)return toast('Введите одинаковый PIN из 4–12 цифр');
        const salt=randomBytes(16),hash=await derive(next.input.value,salt,'pin');
        localStorage.pin=JSON.stringify({salt:base64(salt),hash});
      }
      localStorage.bio=bio.checked?'on':'off';
    }
    $('#lockNow').hidden=!localStorage.pin;
    if(window.Pocket) Pocket.secure(!!localStorage.pin);
    detail.close();toast(remove?'Блокировка отключена':'Защита включена');
  }
  const bottom=footer();
  if(localStorage.pin)bottom.append(button(null,'Отключить',()=>commit(true),'danger'));
  bottom.append(el('div','spacer'),button('check','Сохранить',()=>commit(false),'primary'));
  detail.append(bottom);
}
function initLock() {
  $('#lockNow').onclick=lockApp;
  $('#lockNow').hidden=!localStorage.pin;
  if(window.Pocket)Pocket.secure(!!localStorage.pin);
  if(localStorage.pin)lockApp();
  else win('clipboard:'+(localStorage.clipboard||'off'));
}
async function sealLibrary(password,includeDeleted) {
  if(password.length<8)throw new Error('Минимум 8 символов в пароле копии.');
  const records=(await storage.snapshot()).filter(e=>includeDeleted||!e.deleted);
  const files=[];
  let total=0;
  for(const entry of records) {
    if(!entry.name)continue;
    const file=await storage.file(entry.id);
    if(!file || file.size!==entry.size)throw new Error('Вложение недоступно: '+entry.name);
    entry.fileType=file.type;
    files.push(file);
    total+=file.size;
  }
  const meta=encoder.encode(JSON.stringify(records));
  if(total+meta.length>(includeDeleted?12:100)*1024*1024-64)throw new Error(includeDeleted?'Лимит облачной копии — 12 МБ.':'Лимит локальной копии — 100 МБ.');
  const length=new Uint8Array(4);new DataView(length.buffer).setUint32(0,meta.length);
  const bytes=await new Blob([length,meta,...files]).arrayBuffer();
  const salt=randomBytes(16),iv=randomBytes(12);
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},await derive(password,salt,'encrypt'),bytes);
  return new Blob(['RZB1',salt,iv,encrypted],{type:'application/octet-stream'});
}
async function openLibrary(file,password) {
  if(file.size>100*1024*1024 || await file.slice(0,4).text()!=='RZB1')throw new Error('Некорректная копия или превышен лимит 100 МБ.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const key=await derive(password,bytes.slice(4,20),'decrypt');
  let data;
  try {data=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(20,32)},key,bytes.slice(32));}
  catch {throw new Error('Неверный пароль или файл повреждён.');}
  let offset=4+new DataView(data).getUint32(0);
  const records=JSON.parse(new TextDecoder().decode(data.slice(4,offset)));
  const ids=new Set();
  const items=records.map(entry=>{
    if(ids.has(entry.id))throw new Error('Повторяющийся идентификатор.');
    ids.add(entry.id);
    entry=validateRecord(entry);
    let blob;
    if(entry.name) {
      const type=/^(image\/(png|jpe?g|bmp|gif|webp|avif)|audio\/webm)$/i.test(entry.fileType)?entry.fileType:'application/octet-stream';
      blob=new Blob([data.slice(offset,offset+entry.size)],{type});
      delete entry.fileType;
      offset+=entry.size;
    }
    return {entry,blob};
  });
  if(offset!==data.byteLength)throw new Error('Не хватает данных вложений.');
  return items;
}
async function importRecords(items,local) {
  await storage.importItems(items,local);
  entries=await storage.entries();
  render();syncChanged();
}
function backups() {
  dialog('Резервные копии','download');
  const pass=field('Пароль новой копии','','password','Минимум 8 символов');
  const info=el('p','muted','Копия включает все записи и файлы, в том числе корзину, до 100 МБ. Пароль нужен для восстановления. Настройки и параметры доступа не экспортируются.');
  const saveButton=button('download','Создать копию',async()=>{
    saveButton.disabled=true;
    try {
      backupBlob=await sealLibrary(pass.input.value,false);
      const name='Razberi-'+new Date().toISOString().slice(0,10)+'.rzb';
      if(window.Pocket)Pocket.exportFile('backup',name);
      else {
        const a=el('a');a.href=URL.createObjectURL(backupBlob);a.download=name;a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      }
      pass.input.value='';
    } catch(e){toast(e.message);}
    finally{saveButton.disabled=false;}
  },'primary');
  const picker=el('input');picker.type='file';picker.accept='.rzb';picker.hidden=true;
  picker.onchange=()=>{if(picker.files[0])restorePrompt(picker.files[0]);};
  detail.append(info,pass.box,picker,footer(saveButton,button('restore','Восстановить',()=>window.Pocket?Pocket.pickBackup():picker.click(),'soft')));
}
function restorePrompt(file) {
  if($('#gate').open){pendingRestore=file;return;}
  dialog('Восстановление','restore');
  const pass=field('Пароль копии','','password');
  detail.append(el('p','muted','Добавим отсутствующие записи. Существующие записи сохранятся. Удалённые навсегда восстановятся с новым идентификатором.'),pass.box,
    button('restore','Восстановить',async event=>{
      const b=event.currentTarget;b.disabled=true;
      try {const items=await openLibrary(file,pass.input.value);await importRecords(items,true);detail.close();toast('Копия восстановлена');}
      catch(error){toast(error.message);}
      finally{b.disabled=false;}
    },'primary'));
}
async function cloudExchange(config,request=requestHttps) {
  const {url,auth,password}=config;
  const remote=await request({kind:'dav',url,auth});
  let etag='*';
  if(remote.status===200) {
    if(!/^"[^"\r\n]+"$/.test(remote.etag))throw new Error('Сервер должен поддерживать строгий ETag.');
    etag=remote.etag;
    const items=await openLibrary(new Blob([unbase(remote.body)]),password);
    await importRecords(items,false);
    const now=await storage.snapshot(), byId=new Map(items.map(item=>[item.entry.id,item.entry]));
    if(now.length===items.length && now.every(e=>storage.compare(e,byId.get(e.id))===0))return;
  } else if(remote.status!==404)throw new Error('WebDAV: '+remote.status+'. Проверьте адрес и пароль приложения.');
  const copy=await sealLibrary(password,true);
  const written=await request({kind:'dav',url,auth,etag,body:base64(new Uint8Array(await copy.arrayBuffer()))});
  if(written.status===412) throw new Error('Файл изменился на другом устройстве. Повторите обмен.');
  if(![200,201,204].includes(written.status))throw new Error('WebDAV: ошибка записи '+written.status);
}
async function cloudRun() {
  if(!cloudSession || cloudBusy)return;
  cloudBusy=true;
  const report=t=>{if($('#cloudStatus'))$('#cloudStatus').textContent=t;};
  report('Зашифрованный обмен…');
  try {await cloudExchange(cloudSession);report('Синхронизировано · '+new Date().toLocaleTimeString('ru'));}
  catch(error){report(error.message);clearInterval(cloudTimer);cloudSession=null;}
  finally{cloudBusy=false;}
}
function cloudPanel() {
  dialog('Облако WebDAV','cloud');
  const url=field('HTTPS-адрес папки WebDAV',cloudSession?.dir||'','url','https://cloud.example.com/dav/user/'),
    login=field('Логин',cloudSession?.user||''), app=field('Пароль приложения WebDAV','','password'),
    key=field('Отдельный пароль шифрования','','password','Одинаковый на двух устройствах');
  const status=el('p','muted',cloudSession?'Подключено до выхода.':'Нужна существующая папка с поддержкой ETag. Обмен каждые 5 минут до выхода. Пароли хранятся только в памяти.');
  status.id='cloudStatus';
  detail.append(el('p','muted','Файл Razberi.rzb (до 12 МБ) шифруется до отправки. Окончательное удаление синхронизируется. Используйте доверенный сервер.'));
  if(cloudSession) {
    detail.append(status,footer(button(null,'Отключить',()=>{
      if(cloudBusy)return toast('Дождитесь окончания обмена');
      clearInterval(cloudTimer);cloudSession=null;cloudPanel();
    },'danger'),button('sync','Обмен сейчас',cloudRun,'primary')));
    return;
  }
  detail.append(url.box,login.box,app.box,key.box,status,button('cloud','Подключить',async()=>{
    let target;
    try{target=new URL(url.input.value.trim());}catch{return toast('Укажите HTTPS-адрес папки');}
    if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash||!login.input.value||!app.input.value||
      key.input.value.length<8||key.input.value===app.input.value)return toast('Проверьте HTTPS-адрес и два разных пароля (шифрование от 8 символов).');
    if(cloudBusy)return;
    const dir=target.href.replace(/\/?$/,'/');
    cloudSession={dir,user:login.input.value,url:dir+'Razberi.rzb',auth:base64(encoder.encode(login.input.value+':'+app.input.value)),password:key.input.value};
    await cloudRun();
    if(cloudSession) {
      cloudTimer=setInterval(cloudRun,300000);
      if(detail.open && status.isConnected)cloudPanel();
    }
  },'primary'));
}
