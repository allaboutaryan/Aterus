'use strict';
// A stand-in for IndexedDB, with exactly the surface host/public/js/keystore.js asks for and
// nothing else. Requests answer on a later turn, as the real one does, so a test that forgets to
// await is a test that fails rather than a test that passes by accident.
//
// `data` outlives any module instance, which is what makes a reload testable: the page is
// imported again with a fresh query string, finds the same store, and reads its channel back.

function request(run) {
  const call = {result: undefined, error: null, onsuccess: null, onerror: null};
  queueMicrotask(() => {
    try {
      call.result = run();
      if (call.onsuccess) call.onsuccess();
    } catch (error) {
      call.error = error;
      if (call.onerror) call.onerror();
      else throw error;
    }
  });
  return call;
}

// `fail` makes a named operation throw, so the paths taken when storage refuses are reachable.
function createIndexedDB({data = new Map(), fail = {}} = {}) {
  const stores = new Set();
  const indexedDB = {
    data,
    open(name, version) {
      const call = {result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null};
      queueMicrotask(() => {
        if (fail.open) {
          call.error = new Error('open refused');
          if (call.onerror) call.onerror();
          return;
        }
        if (fail.blocked) {
          if (call.onblocked) call.onblocked();
          return;
        }
        const fresh = stores.size === 0;
        call.result = {
          version,
          objectStoreNames: {contains: store => stores.has(store)},
          createObjectStore(store) { stores.add(store); return {}; },
          transaction(store, mode) {
            if (fail.transaction) throw new Error('transaction refused');
            return {
              objectStore() {
                return {
                  put: (value, key) => request(() => {
                    if (fail.put) throw new Error('put refused');
                    if (mode !== 'readwrite') throw new Error('read-only transaction');
                    data.set(key, value);
                  }),
                  get: key => request(() => {
                    if (fail.get) throw new Error('get refused');
                    return data.get(key);
                  }),
                  delete: key => request(() => {
                    if (fail.delete) throw new Error('delete refused');
                    if (mode !== 'readwrite') throw new Error('read-only transaction');
                    data.delete(key);
                  }),
                };
              },
            };
          },
          close() { indexedDB.closed += 1; },
        };
        if (fresh && call.onupgradeneeded) call.onupgradeneeded();
        if (call.onsuccess) call.onsuccess();
      });
      return call;
    },
    deleteDatabase(name) {
      const call = {error: null, onsuccess: null, onerror: null, onblocked: null};
      queueMicrotask(() => {
        if (fail.deleteDatabase) {
          call.error = new Error('deleteDatabase refused');
          if (call.onerror) call.onerror();
          return;
        }
        data.clear();
        indexedDB.dropped += 1;
        if (call.onsuccess) call.onsuccess();
      });
      return call;
    },
    closed: 0,
    dropped: 0,
  };
  return indexedDB;
}

module.exports = {createIndexedDB};
