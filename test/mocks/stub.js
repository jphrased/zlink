// Inert stand-in for native-only modules (haptics, speech, sensors, location, react-native).
const handler = { get: (_t, k) => (k === '__esModule' ? false : k === 'default' ? proxy : proxy) };
const fn = function () { return proxy; };
const proxy = new Proxy(fn, { ...handler, apply: () => Promise.resolve(undefined) });
module.exports = proxy;
