#!/bin/sh
# Installs the shrunk app on the running emulator and opens it. At its start it opens the encrypted database, which shrinking could break.
set -eu
adb install -r "$1"
adb logcat -b crash -c
adb shell am start -W -n com.school.sms/.MainActivity
sleep 20
adb logcat -b crash -d
adb shell pidof com.school.sms || { echo "The app is not running any more"; exit 1; }
if adb logcat -b crash -d | grep -q com.school.sms; then echo "The app stopped"; exit 1; fi
