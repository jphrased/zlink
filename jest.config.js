/**
 * Pre-release suite: pure TypeScript logic (telemetry, AI rules, database) in plain Node.
 * Native Expo modules are replaced by small fakes in test/mocks; expo-sqlite runs on Node's own SQLite.
 */
const m = (name) => `<rootDir>/test/mocks/${name}`;
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.test.ts'],
  transform: { '\\.[jt]sx?$': ['babel-jest', { babelrc: false, configFile: false, presets: [['@babel/preset-typescript', { allowDeclareFields: true }]], plugins: ['@babel/plugin-transform-modules-commonjs'] }] },
  moduleNameMapper: {
    '^expo-sqlite/kv-store$': m('kv-store.js'),
    '^expo-sqlite$': m('expo-sqlite.js'),
    '^expo-file-system$': m('expo-file-system.js'),
    '^expo-sharing$': m('expo-sharing.js'),
    '^expo-secure-store$': m('expo-secure-store.js'),
    '^expo$': m('expo.js'),
    '^(expo-haptics|expo-speech|expo-keep-awake|expo-sensors|expo-location)$': m('stub.js'),
    '^react-native$': m('stub.js'),
    '^@anthropic-ai/sdk$': m('anthropic.js'),
    '^@core/(.*)$': '<rootDir>/packages/telemetry-core/src/$1',
  },
  setupFiles: ['<rootDir>/test/mocks/setup.js'],
  testTimeout: 60000,
};
