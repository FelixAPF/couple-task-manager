# Add project specific ProGuard rules here.
# Preserve line numbers for clearer stack traces in Play Console
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod

# Prevent R8 from stripping Room / WorkManager constructors used by androidx.startup.InitializationProvider
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
-keep class * extends androidx.room.RoomDatabase {
    public <init>();
}
-keep class * extends androidx.room.RoomOpenHelper$Delegate { *; }
-keep class androidx.room.** { *; }
-keep class androidx.work.** { *; }

# Keep Jetpack Startup Initializers and ProcessLifecycleOwner
-keep class androidx.startup.** { *; }
-keep public class * extends androidx.startup.Initializer {
    public <init>(...);
}
-keep class androidx.lifecycle.ProcessLifecycleOwner { *; }
-keep class androidx.lifecycle.ProcessLifecycleInitializer { *; }

# Keep Capacitor bridge & plugin reflection classes
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class ** { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}
