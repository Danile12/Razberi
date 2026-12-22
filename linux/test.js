(async () => {
  const send = text => desktopHost.postMessage(text);
  const assert = (ok, label) => { if (!ok) throw Error(label); };
  const wait = async (test, label, timeout=10000) => {
    const end = Date.now()+timeout;
    while(!test()) {
      if(Date.now()>end) throw Error(label);
      await new Promise(resolve=>setTimeout(resolve,30));
    }
  };
  try {
    assert(isSecureContext && crypto.subtle && ready,'storage or secure context');
    let response;
    desktopHost.addEventListener('message', e=>{if(e.data.startsWith('java:'))response=e.data;});
    await wait(()=>updates?.current==='1.3.0','version');
    if ('PHASE'==='first') {
      assert(!entries.length,'temporary profile');
      draft.value='Заметка Linux';
      draftMeta={collection:'Дом',tags:['работа'],due:Date.now()+3600000};
      await saveText();
      await saveFiles([new File(['test data'],'Файл.txt')]);
      assert(entries.length===2,'entries');
      const backup=await sealLibrary('example password',false);
      const restored=await openLibrary(backup,'example password');
      assert(await restored.find(e=>e.blob).blob.text()==='test data','archive');
      if(window.online) {
        const canvas=el('canvas');
        canvas.width=760;canvas.height=170;
        const c=canvas.getContext('2d');
        c.fillStyle='white';c.fillRect(0,0,760,170);
        c.fillStyle='black';c.font='64px Arial';c.fillText('Привет 12345',60,110);
        const image=fileItem(new File([await new Promise(r=>canvas.toBlob(r))],'ocr.png',{type:'image/png'}),'');
        await save([image]);
        ocr(image.entry);
        $('#detail .primary').click();
        await wait(()=>entries.some(e=>e.ocr) || $('#detail p')?.textContent.startsWith('Ошибка OCR'), 'OCR timeout',74000);
        assert(entries.some(e=>e.ocr?.includes('12345')),'OCR: '+$('#detail p')?.textContent);
        detail.close();
        await storage.remove(image.entry.id);
        entries=await storage.entries();
        render();
      }
      win('mini');
      await wait(()=>document.body.classList.contains('mini'),'mini');
      $('#expand').click();
      await wait(()=>!document.body.classList.contains('mini'),'expand');
      updateCommand('off');
      await wait(()=>!updates.auto,'update toggle');
      const pair=syncState=await nativeSync('pair');
      assert(pair.code && pair.fingerprint,'pairing '+JSON.stringify(pair));
      showSync();
      await wait(()=>$('.pair-qr'),'QR');
      send(`java:${pair.code} ${pair.fingerprint.replaceAll(' ','')} ${entries.find(e=>e.name).id}`);
      await wait(()=>response==='java:OK','Java');
      assert(entries.some(e=>e.text==='С телефона'),'phone upload');
    } else {
      assert(!updates.auto && entries.length===3,'restart');
      assert(entries.some(e=>e.tags?.includes('работа') && e.collection==='Дом' && e.due),'metadata');
      assert(await (await storage.file(entries.find(e=>e.name).id)).text()==='test data','file');
      send('java:resume');
      await wait(()=>response==='java:OK','Java resume');
      assert(entries.length===2,'delete');
      await nativeSync('forget');
    }
    send('pass');
  } catch(e) {send('fail:'+e.message+' '+e.stack);}
})();
