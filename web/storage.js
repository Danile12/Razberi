'use strict';

// Keep the index small: searching and sorting never need to load the file bytes.
function createStorage() {
  let db;
  const open = (name = 'razberi') => new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) {
        request.result.createObjectStore('entries', {keyPath: 'id'});
        request.result.createObjectStore('files');
      }
      request.result.createObjectStore('deleted', {keyPath:'id'});
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      db = request.result;
      db.onversionchange = () => db.close();
      resolve();
    };
  });

  function transaction(names, mode, run) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      tx.onabort = () => reject(tx.error || new Error('Запись отменена'));
      try {
        const request = run(...names.map(name => tx.objectStore(name)));
        tx.oncomplete = () => resolve(request?.result);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }
  function stamp(entry) {
    entry.updated = Math.max(Date.now(), (entry.updated || entry.created) + 1);
    entry.rev = crypto.randomUUID();
  }
  // A permanent deletion wins, even if a disconnected device edited an old copy.
  function compare(a, b) {
    if (!b) return 1;
    if (!!a.deleted !== !!b.deleted) return a.deleted ? 1 : -1;
    if (a.deleted) return 0;
    const delta = (a.updated || a.created) - (b.updated || b.created);
    if (delta || a.rev === b.rev) return delta;
    return (a.rev || '') > (b.rev || '') ? 1 : -1;
  }
  const stores = ['entries','files','deleted'];
  const snapshot = () => transaction(stores, 'readonly', (entries, files, deleted) => {
    const live = entries.getAll(), dead = deleted.getAll();
    return {get result() { return [...live.result, ...dead.result]; }};
  });
  // Recheck the revision inside the write transaction: an edit may have happened
  // while a large attachment was in flight.
  function merge(entry, blob) {
    return transaction(stores, 'readwrite', (entries, files, deleted) => {
      const current = entries.get(entry.id), tombstone = deleted.get(entry.id);
      const result = {result:false};
      tombstone.onsuccess = () => {
        if (tombstone.result || compare(entry, current.result) <= 0) return;
        if (entry.deleted) {
          entries.delete(entry.id);
          files.delete(entry.id);
          deleted.put(entry);
        } else {
          if (blob) files.put(blob, entry.id);
          entries.put(entry);
        }
        result.result = true;
      };
      return result;
    });
  }
  return {
    open,
    snapshot, compare, merge,
    importItems: (items, local) => transaction(stores,'readwrite',(entries,files,deleted)=>{
      for (const item of items) {
        let {entry,blob}=item;
        const live=entries.get(entry.id),dead=deleted.get(entry.id);
        dead.onsuccess=()=>{
          if(local) {
            if(entry.deleted || live.result)return;
            if(dead.result){entry={...entry,id:crypto.randomUUID()};stamp(entry);}
          } else if(dead.result || compare(entry,live.result)<=0)return;
          if(entry.deleted){entries.delete(entry.id);files.delete(entry.id);deleted.put(entry);}
          else{entries.put(entry);if(blob)files.put(blob,entry.id);}
        };
      }
    }),
    entries: () => transaction(['entries'], 'readonly', entries => entries.getAll()),
    get: id => transaction(['entries'], 'readonly', entries => entries.get(id)),
    file: id => transaction(['files'], 'readonly', files => files.get(id)),
    model: (code, blob) => transaction(['files'], 'readwrite', files=>files.put(blob,'model:'+code)),
    add: items => transaction(['entries', 'files'], 'readwrite', (entries, files) => {
      for (const {entry, blob} of items) {
        stamp(entry);
        entries.add(entry);
        if (blob) files.add(blob, entry.id);
      }
    }),
    update: entry => transaction(['entries'], 'readwrite', entries => {
      const request = entries.get(entry.id);
      const result = {result:false};
      request.onsuccess = () => {
        if (compare(entry, request.result) !== 0) return;
        stamp(entry);
        entries.put(entry);
        result.result = true;
      };
      return result;
    }),
    remove: id => transaction(stores, 'readwrite', (entries, files, deleted) => {
      entries.delete(id);
      files.delete(id);
      deleted.put({id, deleted:true, updated:Date.now(), rev:crypto.randomUUID()});
    })
  };
}
const storage = createStorage();
