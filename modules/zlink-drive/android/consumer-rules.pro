# WorkManager creates the worker by class name with (Context, WorkerParameters).
-keep class com.jay.zlinkdrive.DriveSyncWorker { public <init>(android.content.Context, androidx.work.WorkerParameters); }
# WorkManager starts at app launch (androidx.startup) and opens its Room database by reflection:
# Room.databaseBuilder -> WorkDatabase_Impl.<init>(). R8 removed that no-arg constructor in build 41-43,
# so ZLink crashed on every launch (NoSuchMethodException). Keep every generated Room database constructor.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
-keep class androidx.work.impl.** extends androidx.work.ListenableWorker { <init>(...); }
-keep class * extends androidx.startup.Initializer { <init>(); }
