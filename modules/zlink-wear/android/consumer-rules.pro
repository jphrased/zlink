# R8 keep rules for the phone side of the watch link, shipped with this module (consumerProguardFiles).
# app.json extraProguardRules also keeps com.jay.zlinkwear.**; these rules live next to the code so the
# module stays safe if that line is ever trimmed. CI (scripts/verify-apk.sh) checks the release APK.

# Expo creates the module by name from the generated ExpoModulesPackageList.
-keep class com.jay.zlinkwear.ZLinkWearModule { public <init>(); *; }

# Bound by Google Play services by class name for /zlink/ messages and solo-trip channels.
-keep class com.jay.zlinkwear.ZLinkPhoneWearableService { public <init>(); public *; }
# Wear Data Layer listener callbacks: keep every WearableListenerService subclass and its overrides.
-keep class * extends com.google.android.gms.wearable.WearableListenerService {
    public <init>();
    public void onMessageReceived(com.google.android.gms.wearable.MessageEvent);
    public void onDataChanged(com.google.android.gms.wearable.DataEventBuffer);
    public void onChannelOpened(com.google.android.gms.wearable.ChannelClient$Channel);
    public void onChannelClosed(com.google.android.gms.wearable.ChannelClient$Channel, int, int);
    public void onInputClosed(com.google.android.gms.wearable.ChannelClient$Channel, int, int);
    public void onCapabilityChanged(com.google.android.gms.wearable.CapabilityInfo);
}
# Listener interfaces the bridge registers at runtime (MessageClient / ChannelClient / CapabilityClient).
-keep class * implements com.google.android.gms.wearable.MessageClient$OnMessageReceivedListener { *; }
-keep class * extends com.google.android.gms.wearable.ChannelClient$ChannelCallback { *; }
-keep class * implements com.google.android.gms.wearable.CapabilityClient$OnCapabilityChangedListener { *; }

# Foreground drive session and the car Bluetooth receiver, started by class name from the manifest.
-keep class com.jay.zlinkwear.ZLinkTripService { public <init>(); public *; }
-keep class com.jay.zlinkwear.CarBluetoothReceiver { public <init>(); public void onReceive(android.content.Context, android.content.Intent); }

# Singletons used from the services and the module; kept whole so crash stacks stay readable.
-keep class com.jay.zlinkwear.CarLink { *; }
-keep class com.jay.zlinkwear.ZLinkBridge { *; }
