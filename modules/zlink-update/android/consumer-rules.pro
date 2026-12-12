# R8 keep rules for the in-app updater, shipped with this module (consumerProguardFiles), so they apply
# to any app that links it, not only through app.json extraProguardRules. CI (scripts/verify-apk.sh)
# checks the release APK still has these after minification.

# Expo creates the module by name from the generated ExpoModulesPackageList and reads its definition().
-keep class com.jay.zlinkupdate.ZLinkUpdateModule { public <init>(); *; }

# Started by Android by class name from the manifest: the PackageInstaller session callback and
# MY_PACKAGE_REPLACED ("ZLink updated"). A stripped constructor = crash right after an update installs.
-keep class com.jay.zlinkupdate.InstallResultReceiver { public <init>(); public void onReceive(android.content.Context, android.content.Intent); }
-keep class com.jay.zlinkupdate.UpdatedReceiver { public <init>(); public void onReceive(android.content.Context, android.content.Intent); }

# Called only from the module above. Not reflective today; kept whole (they are small) so a stack trace
# from a failed download or install stays readable in logcat instead of a.b.c().
-keep class com.jay.zlinkupdate.GithubHttp { *; }
-keep class com.jay.zlinkupdate.Installer { *; }

# Coroutines / JSON: this module uses neither kotlinx.coroutines nor a reflection-based JSON library
# (manifests are parsed with the framework's org.json, which is part of Android and never minified),
# so no rules are needed for them. Add them here if that changes.
