# ProGuard / R8 Rules for C-web Release Builds
-dontwarn com.facebook.**

# Preserve Capacitor WebView JS bridge methods
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
