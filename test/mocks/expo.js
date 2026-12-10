// No native modules in tests: the watch bridge and phone helpers fall back to their no-op paths.
module.exports = { requireOptionalNativeModule: () => null, requireNativeModule: () => { throw new Error('native module in test'); } };
