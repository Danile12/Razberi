'use strict';
const pendingHttp = new Map(), scripts = new Map();
let activeStream, recording, voiceUrl;
function base64(bytes) {
  let raw = '';
  for(let i=0;i<bytes.length;i+=8192) raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}
function unbase(text) {
  const raw = atob(text), bytes = new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
  return bytes;
}
async function checksum(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
}
function requestHttps(options) {
  return new Promise((resolve,reject)=>{
    const id = crypto.randomUUID();
    const timer = setTimeout(()=>{pendingHttp.delete(id);reject(new Error('Превышено время ожидания'));},60000);
    pendingHttp.set(id,{resolve,reject,timer});
    const json = JSON.stringify({...options,id});
    if(window.Pocket) Pocket.request(json);
    else win('net:'+json);
  });
}
function serviceReply(result) {
  const handler = pendingHttp.get(result.id);
  if(!handler) return;
  pendingHttp.delete(result.id);
  clearTimeout(handler.timer);
  if (result.error) handler.reject(new Error(result.error));
  else handler.resolve(result);
}
function scriptFile(src) {
  if(!scripts.has(src)) scripts.set(src,new Promise((resolve,reject)=>{
    const script = el('script');
    script.src=src; script.onload=resolve; script.onerror=()=>reject(new Error('Не удалось загрузить '+src));
    document.head.append(script);
  }));
  return scripts.get(src);
}
function cleanupMedia() {
  if(recording && recording.state!=='inactive') { recording.onstop=null; recording.stop(); }
  recording=null;
  activeStream?.getTracks().forEach(t=>t.stop());
  activeStream=null;
  if(voiceUrl) URL.revokeObjectURL(voiceUrl);
  voiceUrl=null;
}
async function streamFor(target, options) {
  const stream=await navigator.mediaDevices.getUserMedia(options);
  if(!detail.open || !target.isConnected) {stream.getTracks().forEach(t=>t.stop());return null;}
  activeStream=stream;
  return stream;
}
async function recordVoice() {
  dialog('Голосовая заметка','mic');
  const status=el('p','muted','Запрашиваем доступ к микрофону…');
  detail.append(status);
  try {
    const stream=await streamFor(status,{audio:true});
    if(!stream) return;
    const chunks=[], start=Date.now();
    const recorder=recording=new MediaRecorder(stream,{mimeType:'audio/webm'});
    recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
    recorder.onstop=async()=>{
      const file=new File(chunks,`Голосовая заметка ${new Date().toLocaleString('ru').replace(/[:/]/g,'-')}.webm`,{type:'audio/webm'});
      cleanupMedia();
      if(!file.size) {status.textContent='Не удалось записать звук.';return;}
      const item=fileItem(file,draft.value.trim());
      item.entry.voice=true;
      if(await save([item],draft.value)) detail.close();
    };
    recorder.start(1000);
    const tick=()=>{
      if(recording!==recorder || recorder.state!=='recording') return;
      const elapsed=Math.floor((Date.now()-start)/1000);
      status.textContent=`Идёт запись · ${Math.floor(elapsed/60)}:${String(elapsed%60).padStart(2,'0')} / 10:00`;
      if(elapsed>=600) recorder.stop(); else setTimeout(tick,500);
    };
    tick();
    detail.append(footer(button(null,'Отмена',()=>detail.close()),button('check','Сохранить',()=>{if(recorder.state==='recording') recorder.stop();},'primary')));
  } catch { cleanupMedia();status.textContent='Микрофон недоступен. Проверьте разрешение на запись звука.'; }
}
async function playVoice(e,box) {
  const audio=el('audio');audio.controls=true;box.append(audio);
  const blob=await storage.file(e.id);
  if(audio.isConnected && blob) audio.src=voiceUrl=URL.createObjectURL(blob);
}
async function linkPreview(e) {
  dialog('Превью ссылки','link');
  const url=webURL(e.text);
  const status=el('p','muted',`Загрузить заголовок, описание и обложку с ${url.hostname}? Сайт увидит ваш IP-адрес.`);
  detail.append(status,footer(button(null,'Отмена',()=>showEntry(e)),button('external','Загрузить',async event=>{
    event.currentTarget.disabled=true;
    try {
      status.textContent='Загружаем страницу…';
      const page=await requestHttps({kind:'page',url:url.href});
      if(page.status!==200) throw new Error('Сайт не вернул страницу: '+page.status);
      const html=new TextDecoder().decode(unbase(page.body));
      const template=el('template');
      template.innerHTML=html.split(/<\/head>/i)[0];
      const doc=template.content;
      const meta=property=>doc.querySelector(`meta[property="og:${property}"],meta[name="${property}"]`)?.content||'';
      const previewTitle=(meta('title')||doc.querySelector('title')?.textContent||'').trim().slice(0,200);
      const previewText=meta('description').trim().slice(0,460);
      let cover='';
      try {
        if(meta('image')){
          const image=new URL(meta('image'),url);
          if(image.origin===url.origin) {
            const result=await requestHttps({kind:'image',url:image.href});
            if(result.status===200 && /^image\/(jpeg|png|webp)$/.test(result.type)) cover=`data:${result.type};base64,${result.body}`;
          }
        }
      } catch {}
      if(!previewTitle && !previewText && !cover) throw new Error('Сайт не предоставил данные для превью.');
      if(detail.open && status.isConnected) await change(e,{previewTitle,previewText,cover},'Превью сохранено');
    } catch(error) {status.textContent=error.message;}
  },'primary')));
}
async function ocr(e) {
  dialog('Распознавание текста','image');
  const status=el('p','muted','Изображение обрабатывается на устройстве. Для первого запуска загрузим языковые модели с jsDelivr (5,6 МБ).');
  const start=button('search','Распознать',async()=>{
    start.disabled=true;
    let worker;
    try {
      status.textContent='Загружаем русский и английский языки…';
      await scriptFile('tesseract.min.js');
      const models=[];
      for (const [code,hash] of Object.entries({
        rus:'f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a',
        eng:'45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91'
      })) {
        let model=await storage.file('model:'+code);
        if(!model || await checksum(await model.arrayBuffer())!==hash) {
          const url=`https://cdn.jsdelivr.net/npm/@tesseract.js-data/${code}@1.0.0/4.0.0_best_int/${code}.traineddata.gz`;
          const response=await requestHttps({kind:'model',url});
          const data=unbase(response.body);
          if(await checksum(data)!==hash) throw new Error('Ошибка проверки модели '+code);
          model=new Blob([data]);
          await storage.model(code,model);
        }
        models.push({code,data:new Uint8Array(await model.arrayBuffer())});
      }
      if(!status.isConnected || !detail.open) return;
      status.textContent='Распознаём текст…';
      worker=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('Превышено время запуска: '+status.textContent)),35000);
        Tesseract.createWorker(models,1,{workerPath:new URL('worker.min.js',location.href).href,
          corePath:new URL('core.js',location.href).href,workerBlobURL:false,cacheMethod:'none',
          logger:m=>{status.textContent=m.status==='recognizing text'?'Распознаём текст… '+Math.round(m.progress*100)+'%':'Подготавливаем распознавание…';},
          errorHandler:err=>reject(new Error(String(err)))})
          .then(resolve,reject).finally(()=>clearTimeout(timer));
      });
      const result=await worker.recognize(await storage.file(e.id));
      if(!status.isConnected || !detail.open) return;
      const ocr=result.data.text.trim();
      if(!ocr) throw new Error('Читаемый текст не найден.');
      await change(e,{ocr},'Текст добавлен в поиск',()=>showEntry(entries.find(item=>item.id===e.id)));
    } catch(error) {status.textContent='Ошибка OCR: '+error.message;}
    finally {if(worker) await worker.terminate(); start.disabled=false;}
  },'primary');
  detail.append(status,start);
}
async function pairingQr(state,box) {
  await scriptFile('qrcode.js');
  if(!box.isConnected) return;
  const qr=qrcode(0,'M');
  qr.addData(JSON.stringify({app:'razberi',hosts:state.host.split(' · '),code:state.code,fp:state.fingerprint}));
  qr.make();
  const canvas=el('canvas','pair-qr'),count=qr.getModuleCount();
  canvas.width=canvas.height=(count+8)*6;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='black';
  for(let y=0;y<count;y++) for(let x=0;x<count;x++) if(qr.isDark(y,x)) ctx.fillRect((x+4)*6,(y+4)*6,6,6);
  box.append(canvas);
}
async function scanPairing() {
  dialog('Наведите камеру на QR-код','sync');
  const video=el('video'), status=el('p','muted','Только для QR-кода из приложения на вашем ПК.');
  video.muted=true;video.playsInline=true;
  detail.append(video,status,button(null,'Ввести вручную',showSync,'soft'));
  try {
    await scriptFile('jsQR.js');
    const stream=await streamFor(video,{video:{facingMode:{ideal:'environment'}}});
    if(!stream)return;
    video.srcObject=stream;await video.play();
    const canvas=el('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
    const scan=async()=>{
      if(!detail.open || !video.isConnected || activeStream!==stream)return;
      const w=canvas.width=640,h=canvas.height=Math.round(w*video.videoHeight/video.videoWidth);
      ctx.drawImage(video,0,0,w,h);
      const qr=jsQR(ctx.getImageData(0,0,w,h).data,w,h);
      if(!qr)return setTimeout(scan,240);
      cleanupMedia();video.remove();
      try {
        const info=JSON.parse(qr.data);
        if(info.app!=='razberi'|| !/^\d{6}$/.test(info.code)|| !Array.isArray(info.hosts)) throw new Error();
        status.textContent='Проверяем компьютер…';
        for(const host of info.hosts.slice(0,4)) {
          const result=await nativeSync('probe',{host}).catch(()=>null);
          if(result?.fingerprint!==info.fp || !result) continue;
          if(!detail.open||!status.isConnected) return;
          status.id='syncStatus';
          status.textContent=`ПК ${host}. Объединить библиотеки, включая файлы, архив и корзину?`;
          detail.append(button('check','Подключить',()=>runSync({host,code:info.code,pin:result.pin}),'primary'));
          return;
        }
        throw new Error();
      } catch {status.textContent='Код не подходит или ПК недоступен. Проверьте сеть.';}
    };
    scan();
  } catch {cleanupMedia();status.textContent='Камера недоступна. Проверьте разрешение или введите адрес вручную.';}
}
