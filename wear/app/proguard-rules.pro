# ZLink-Wear release R8 rules.
# Manifest components (activity, services, receiver) are kept automatically by AGP.
# Data Layer payloads are plain JSON strings (org.json), so nothing is serialised by reflection.

# Strip verbose/debug logcat calls from release builds (no CPU or battery spent on logging during drives).
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
}

# Health Services / Guava optional annotations
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
-dontwarn org.checkerframework.**
-dontwarn com.google.j2objc.annotations.**

# Components the system starts by name (AGP keeps manifest entries; explicit so the CI check has a contract)
-keep class com.jay.zlink.wear.MainActivity { <init>(); }
-keep class com.jay.zlink.wear.ZLinkWearListenerService { *; }
-keep class com.jay.zlink.wear.WearBackgroundSessionService { *; }
-keep class com.jay.zlink.wear.CooldownReceiver { <init>(); }
-keep class com.jay.zlink.wear.UpdateInstallReceiver { <init>(); }
# Play Services Wearable: listener service base and the Data Layer clients
-keep class com.google.android.gms.wearable.WearableListenerService { *; }
-keep class * extends com.google.android.gms.wearable.WearableListenerService { *; }
-keep class com.google.android.gms.wearable.DataClient { *; }
-keep class com.google.android.gms.wearable.MessageClient { *; }
-keep class com.google.android.gms.wearable.ChannelClient { *; }
-keep class com.google.android.gms.wearable.ChannelClient$* { *; }
-keep class com.google.android.gms.wearable.CapabilityClient { *; }
# BuildConfig
-keep class **.BuildConfig { *; }
