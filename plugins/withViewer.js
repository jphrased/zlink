const { withAndroidManifest, withAppBuildGradle } = require('expo/config-plugins');

module.exports = config => {
  config = withAndroidManifest(config, mod => {
    mod.modResults.manifest.application[0].$['android:hardwareAccelerated'] = 'true';
    return mod;
  });
  return withAppBuildGradle(config, mod => {
    if (!mod.modResults.contents.includes('syncZLinkViewer')) mod.modResults.contents += `
def syncZLinkViewer = tasks.register("syncZLinkViewer", Sync) {
    from rootProject.file("../shared/viewer")
    into layout.projectDirectory.dir("src/main/assets/viewer")
}
tasks.named("preBuild").configure { dependsOn syncZLinkViewer }
`;
    return mod;
  });
};
