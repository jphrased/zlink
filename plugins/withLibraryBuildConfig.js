// react-native-bluetooth-classic uses BuildConfig, which newer Android Gradle Plugin
// versions no longer generate for libraries by default. Turn it back on.
const { withGradleProperties } = require('expo/config-plugins');

module.exports = function withLibraryBuildConfig(config) {
  return withGradleProperties(config, (c) => {
    const key = 'android.defaults.buildfeatures.buildconfig';
    c.modResults = c.modResults.filter((p) => !(p.type === 'property' && p.key === key));
    c.modResults.push({ type: 'property', key, value: 'true' });
    return c;
  });
};
