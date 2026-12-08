# APK Builds

APK binaries are not committed because they can contain bundled environment values and local app data from the machine that built them.

To create a fresh APK from this sanitized source:

```bash
npm install
copy .env.example .env.local
npm run build
npx cap sync android
cd android
gradlew assembleDebug
```

The debug APK will be generated under `android/app/build/outputs/apk/debug/`.
