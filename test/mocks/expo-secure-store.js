// expo-secure-store: in-memory stand-in for Android's encrypted storage.
const map = new Map();
module.exports = {
  getItemAsync: async (k) => (map.has(k) ? map.get(k) : null),
  setItemAsync: async (k, v) => { map.set(k, v); },
  deleteItemAsync: async (k) => { map.delete(k); },
  __map: map,
};
