# Students ERA

Students ERA is a student achievement portal for managing student profiles, certificates, activity records, uploads, sync, and mobile/web builds.

This repository contains the frontend web app, Capacitor Android project, production `dist/` build, and setup templates. The private backend, student data, API keys, and local environment files are intentionally not committed.

## Requirements

- Windows 10 or Windows 11
- Node.js 20+
- npm
- Android Studio and JDK, only if you want to build the Android APK
- A running backend API URL
- Firebase web app config
- Gemini API key, if the AI features are enabled in your setup

## Setup On Windows

1. Install dependencies:
   ```bat
   npm install
   ```

2. Create your local environment file:
   ```bat
   copy .env.example .env.local
   ```

3. Open `.env.local` and fill in your local values:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   VITE_BACKEND_URL=http://localhost:3000

   VITE_FIREBASE_API_KEY=your_firebase_api_key_here
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project-id
   VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
   VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
   VITE_FIREBASE_APP_ID=your_firebase_app_id
   VITE_FIREBASE_MEASUREMENT_ID=your_measurement_id
   ```

4. Start the web app:
   ```bat
   npm run dev
   ```

5. Open the local URL shown by Vite, usually:
   ```text
   http://localhost:5173
   ```

## Build Web App

```bat
npm run build
```

The production web build is generated in `dist/`.

## Build Android App

```bat
npm run build
npx cap sync android
cd android
gradlew assembleDebug
```

The debug APK is generated under:

```text
android\app\build\outputs\apk\debug\
```

## Excluded From Git

These are intentionally not pushed:

- `backend/`
- `data/`
- `.env`, `.env.local`, and other private env files
- `node_modules/`
- Android local build/cache files
- APK binaries

Use `.env.example` as the safe template for new setups.
