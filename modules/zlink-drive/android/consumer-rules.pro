# WorkManager creates the worker by class name with (Context, WorkerParameters).
-keep class com.jay.zlinkdrive.DriveSyncWorker { public <init>(android.content.Context, androidx.work.WorkerParameters); }
