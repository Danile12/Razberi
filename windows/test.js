(async () => {
  const send = message => chrome.webview.postMessage(message);
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const wait = async (condition, label, timeout=5000) => {
    const until = Date.now() + timeout;
    while (!condition()) {
      if (Date.now() > until) throw new Error(label);
      await frame();
    }
  };
  const assert = (ok, label) => { if (!ok) throw new Error(label); };
  const shot = async name => {
    await document.fonts.ready;
    await frame();
    await frame();
    return new Promise(resolve => {
      const receive = e => {
        if (e.data !== 'captured') return;
        chrome.webview.removeEventListener('message', receive);
        resolve();
      };
      chrome.webview.addEventListener('message', receive);
      send('shot-' + name);
    });
  };
  try {
    await wait(() => ready, 'startup');
    await wait(() => document.activeElement === draft, 'quick capture focus');
    if (entries.length) {
      assert(entries.length === 5 && visible.length === 4, 'restart counts');
      assert(entries.some(e => e.pinned && e.text === 'Встреча в пятницу'), 'pin/edit persistence');
      const file = await storage.file(entries.find(e => e.kind === 'file').id);
      assert(await file.text() === 'test data', 'file bytes');
      assert(rows && order === 'old', 'view settings');
      assert(!prefs.keys && prefs.theme === 'dark', 'local settings');
      await shot('restart');
      let downloaded = false;
      chrome.webview.addEventListener('message', e => { if (e.data === 'downloaded') downloaded = true; });
      $('#feed .file [title="Скачать"]').click();
      await wait(() => downloaded, 'download');
      send('phone');
      await wait(() => innerWidth <= 375, 'resize');
      $('#grid').click();
      quickCapture();
      insertText('Черновик');
      await receiveAndroid({files:[], source:'share', text:'https://example.com/'});
      assert(draft.value === 'Черновик' && visible.some(e => e.text === 'https://example.com/'), 'shared text and draft');
      draft.value = '';
      resizeDraft();
      notice.hidden = true;
      assert(document.body.scrollWidth <= innerWidth, 'mobile overflow');
      await shot('mobile');
      $('#hamburger').click();
      $('#folders .pin').click();
      assert(visible.length === 1 && !document.body.classList.contains('open'), 'mobile nav');
      $('#feed article').click();
      await shot('dialog');
      send('restart OK');
      return;
    }
    await shot('empty');
    win('mini');
    await wait(()=>document.body.classList.contains('mini') && innerHeight<300,'mini window');
    assert(document.activeElement===draft && $('#save').getBoundingClientRect().bottom<=innerHeight,'mini save visible');
    await shot('mini');
    $('#expand').click();
    await wait(()=>!document.body.classList.contains('mini') && innerHeight>300,'expand window');
    for (const text of ['Встреча в среду', 'https://developer.mozilla.org/ru/', 'git status', 'Лишняя запись']) {
      draft.value = text;
      resizeDraft();
      await saveText();
    }
    assert(visible.map(e => e.kind).join() === 'note,command,link,note', 'detection');
    $('#feed article button[title="В корзину"]').click();
    await wait(() => visible.length === 3, 'trash');
    $('#folders .trash').click();
    $('#feed article button[title="Удалить навсегда"]').click();
    $('#detail .danger').click();
    await wait(() => entries.length === 3, 'delete');
    $('#kinds .note').click();
    $('#feed article').click();
    $('#detail button[title="Изменить"]').click();
    $('#detail textarea').value = 'Встреча в пятницу';
    $('#detail .primary').click();
    await wait(() => !detail.open, 'edit');
    $('#feed button[title="Закрепить"]').click();
    await wait(() => visible[0].pinned, 'pin');
    const canvas = el('canvas');
    canvas.width = 480;
    canvas.height = 280;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e6f4ff';
    ctx.fillRect(0,0,480,280);
    ctx.drawImage($('#empty img'), 80, 30, 320, 220);
    const png = await new Promise(resolve => canvas.toBlob(resolve));
    await saveFiles([new File(['test data'], 'План.txt'), new File([png], 'Снимок.png', {type:'image/png'})]);
    await wait(() => $('#feed img')?.naturalWidth === 480, 'image preview');
    notice.hidden = true;
    await shot('cards');
    query.value = 'git';
    query.oninput();
    assert(visible.length === 1 && visible[0].kind === 'command', 'search');
    $('#review').click();
    $('#detail .primary').click();
    await wait(() => !detail.open && !visible.length, 'review');
    $('#folders .archive').click();
    assert(visible[0].text === 'git status', 'archive');
    $('#folders .inbox').click();
    $('#list').click();
    $('#sort').click();
    $('#popup .old').click();
    $('#settings').click();
    $('.theme-options [data-theme=dark]').click();
    $('.key-toggle').click();
    await shot('settings');
    $('#updatePanel [role=switch]').click();
    await wait(()=>!updates.auto,'disable update checks');
    if(testOnline) {
      $('#updatePanel .update-row .soft').click();
      await wait(()=>!updates.busy && updates.message, 'live GitHub check',30000);
      assert(updates.message.includes('последняя'),updates.message);
    }
    $('#detail .primary').click();
    const disabled = new KeyboardEvent('keydown', {code:'KeyF', ctrlKey:true, bubbles:true});
    document.dispatchEvent(disabled);
    assert(document.activeElement !== query && $('kbd').hidden, 'hotkeys disabled');
    $('#extras').click();
    const inputs=document.querySelectorAll('#detail .group-fields input');
    inputs[0].value='Книги';
    inputs[1].value='Тест, #Чтение';
    $('#detail .pills button').click();
    $('#detail .primary').click();
    assert(draftMeta.due>Date.now() && draftMeta.tags[1]==='Чтение','reminder and tags');
    const sample={...newEntry('note','Сохранить'),...draftMeta};
    await save([{entry:sample}],draft.value);
    organize();
    $('#detail .pills button').click();
    assert(visible.length===1 && visible[0].id===sample.id,'folder filter');
    const duplicate={...newEntry('note',sample.text)};
    await save([{entry:duplicate}]);
    await duplicates();
    assert(visible.length===2,'duplicates');
    const pass='example password';
    const backup=await sealLibrary(pass,false);
    const restored=await openLibrary(backup,pass);
    assert(restored.length===7 && await restored.find(x=>x.entry.name==='План.txt').blob.text()==='test data','encrypted backup');
    let bad=false;
    try {await openLibrary(backup,'wrong password');}catch{bad=true;}
    assert(bad,'bad password accepted');
    await storage.remove(sample.id);
    await importRecords(restored,true);
    assert(entries.length===7 && !entries.some(e=>e.id===sample.id),'recovery from deletion');
    let object, uploads=0;
    const dav=async options=>{
      if(options.body) {
        assert(options.etag==='*','initial overwrite');
        object=options.body; uploads++;return {status:201};
      }
      return object ? {status:200,etag:'"a"',body:object} : {status:404};
    };
    const config={password:pass,url:'https://example.org/Razberi.rzb'};
    await cloudExchange(config,dav);
    await cloudExchange(config,dav);
    assert(uploads===1,'cloud idempotence');
    for (const e of entries.filter(e=>e.text===sample.text)) await storage.remove(e.id);
    let conflict=false;
    try {await cloudExchange(config,async options=>options.body?{status:412}:dav(options));}
    catch(e){conflict=e.message.includes('изменился');}
    assert(conflict,'WebDAV conflict');
    entries=await storage.entries();navigate('inbox');
    const salt=randomBytes(16);
    localStorage.pin=JSON.stringify({salt:base64(salt),hash:await derive('3456',salt,'pin')});
    lockApp();
    assert($('#gate').open,'lock');
    $('#gate input').value='3456';
    $('#gate button').click();
    await wait(()=>!$('#gate').open,'unlock');
    delete localStorage.pin;
    if(testOnline) {
      const source=el('canvas');
      source.width=900;source.height=180;
      const c=source.getContext('2d');
      c.fillStyle='white';c.fillRect(0,0,900,180);c.fillStyle='black';c.font='64px Arial';
      c.fillText('Привет 12345',60,110);
      const testImage=fileItem(new File([await new Promise(r=>source.toBlob(r))],'ocr.png',{type:'image/png'}),'');
      await save([testImage]);
      ocr(testImage.entry);
      $('#detail .primary').click();
      await wait(()=>entries.find(e=>e.id===testImage.entry.id)?.ocr || $('#detail p')?.textContent.startsWith('Ошибка OCR'), 'OCR timeout',80000);
      assert(entries.find(e=>e.id===testImage.entry.id)?.ocr?.includes('Привет 12345'),'OCR: '+$('#detail p')?.textContent);
      await shot('ocr');
      detail.close();
      await storage.remove(testImage.entry.id);
      entries=await storage.entries();
      render();
    }
    const phone = createStorage();
    const legacy = newEntry('note', 'До обновления');
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('phone', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('entries', {keyPath:'id'}).add(legacy);
        request.result.createObjectStore('files');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
    await phone.open('phone');
    assert((await phone.get(legacy.id)).text === legacy.text, 'v1 profile migration');
    const mobile = syncPeer(phone, () => {});
    const large = new File(['12345678'.repeat(65000)], 'Обмен.txt');
    const item = fileItem(large, 'Подпись');
    Object.assign(item.entry,{collection:'Работа',tags:['Тест'],due:Date.now()+3600000});
    await phone.add([item]);
    await exchange(mobile, localPeer);
    assert(await (await storage.file(item.entry.id)).text() === await large.text(), 'multi-chunk upload');
    const copied=await storage.get(item.entry.id);
    assert(copied.tags[0]==='Тест' && copied.due===item.entry.due && copied.collection==='Работа','metadata sync');
    assert((await phone.entries()).length === 7, 'merge');
    assert(await exchange(mobile, localPeer) === 0, 'idempotence');
    const stale = await phone.get(legacy.id);
    await storage.update({...legacy, text:'ПК'});
    await phone.update({...legacy, text:'Телефон'});
    await exchange(mobile, localPeer);
    assert((await phone.get(legacy.id)).text === (await storage.get(legacy.id)).text, 'conflict convergence');
    assert(!await phone.update(stale), 'stale edit rejected');
    await storage.remove(legacy.id);
    const changed = await phone.get(item.entry.id);
    changed.text = 'Изменено';
    await phone.update(changed);
    await exchange(localPeer, mobile);
    assert((await storage.get(changed.id)).text === 'Изменено', 'edit');
    await phone.remove(changed.id);
    await exchange(mobile, localPeer);
    assert(!await storage.get(changed.id) && !await storage.file(changed.id), 'delete');
    assert(!await storage.merge(changed, large), 'no resurrection');
    const partial = fileItem(large, 'Незавершённое вложение');
    await localPeer({op:'write',entry:partial.entry});
    let failed = false;
    try { await localPeer({op:'finish',id:partial.entry.id}); } catch { failed = true; }
    assert(failed && !await storage.get(partial.entry.id), 'incomplete data rejected');
    const pair = await nativeSync('pair');
    assert(pair.code && pair.fingerprint, 'pair details');
    syncState = pair;
    showSync();
    await wait(()=>$('.pair-qr'),'QR render');
    await scriptFile('jsQR.js');
    const code=$('.pair-qr'),w=code.width;
    const decoded=jsQR(code.getContext('2d').getImageData(0,0,w,w).data,w,w);
    assert(JSON.parse(decoded.data).code===pair.code,'QR decode');
    await shot('pair');
    let response;
    chrome.webview.addEventListener('message', e => {
      if (e.data.startsWith('java:')) response = e.data.slice(5);
    });
    send(`java:${pair.code} ${pair.fingerprint.replaceAll(' ','')} ${entries.find(e => e.kind === 'file').id}`);
    const start = Date.now();
    while (!response && Date.now() - start < 32000) await frame();
    assert(response === 'OK', 'Java: ' + response);
    assert(entries.some(e => e.text === 'С телефона'), 'Java upload');
    send('first OK');
  } catch (error) { send(`${error}\n${error.stack}`); }
})();
