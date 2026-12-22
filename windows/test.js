(async () => {
  const send = message => chrome.webview.postMessage(message);
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const wait = async (condition, label) => {
    const until = Date.now() + 5000;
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
    $('#detail .primary').click();
    const disabled = new KeyboardEvent('keydown', {code:'KeyF', ctrlKey:true, bubbles:true});
    document.dispatchEvent(disabled);
    assert(document.activeElement !== query && $('kbd').hidden, 'hotkeys disabled');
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
    await phone.add([item]);
    await exchange(mobile, localPeer);
    assert(await (await storage.file(item.entry.id)).text() === await large.text(), 'multi-chunk upload');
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
