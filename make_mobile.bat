@echo off
echo Installing Capacitor core and CLI...
call npm install @capacitor/core --save
call npm install @capacitor/cli --save-dev

echo Building the React application...
call npm run build

echo Initializing Capacitor...
call npx cap init Students_ERA com.students.era --web-dir dist

echo Installing platforms...
call npm install @capacitor/android @capacitor/ios --save

echo Adding Android platform...
call npx cap add android

echo Adding iOS platform...
call npx cap add ios

echo Done building mobile infrastructure!
 