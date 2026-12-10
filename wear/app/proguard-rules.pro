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
