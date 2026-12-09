// react-native-bluetooth-classic uses BuildConfig, which newer Android Gradle Plugin
// versions no longer generate for libraries (and the old global switch was removed).
// Turn it on for that one library from the root build.gradle.
const { withProjectBuildGradle } = require('expo/config-plugins');

const MARK = '// zlink: buildConfig for bluetooth-classic';
const SNIPPET = `
${MARK}
subprojects { sp ->
  if (sp.name == 'react-native-bluetooth-classic') {
    sp.pluginManager.withPlugin('com.android.library') {
      sp.android.buildFeatures.buildConfig = true
    }
  }
}
`;

module.exports = function withLibraryBuildConfig(config) {
  return withProjectBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes(MARK)) c.modResults.contents += SNIPPET;
    return c;
  });
};
