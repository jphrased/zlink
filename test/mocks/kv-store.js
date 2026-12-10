// expo-sqlite/kv-store: synchronous in-memory key/value store.
const map = new Map();
const Storage = {
  getItemSync: (k) => (map.has(k) ? map.get(k) : null),
  setItemSync: (k, v) => { map.set(k, String(v)); },
  removeItemSync: (k) => { map.delete(k); },
  getAllKeysSync: () => [...map.keys()],
  clearSync: () => map.clear(),
  getItemAsync: async (k) => Storage.getItemSync(k),
  setItemAsync: async (k, v) => Storage.setItemSync(k, v),
};
module.exports = { Storage, default: Storage, __map: map };
