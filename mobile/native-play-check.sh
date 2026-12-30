#!/usr/bin/env bash
# The store's code (release target, debug-signed) on an emulator: opens, moves between pages, follows an Inkwell link,
# answers the back button, opens the camera page and never crashes. Talks to the WebView through its debug port.
set -u
APP=br.com.inkwell.app
mkdir -p evidence
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell getprop ro.build.version.release > evidence/android.txt
# the emulator's screen turns off after a minute, and Android then freezes the app: keep it on, unlocked
adb shell settings put system screen_off_timeout 1800000
adb shell svc power stayon true
adb shell input keyevent KEYCODE_WAKEUP; adb shell wm dismiss-keyguard
adb logcat -c
adb shell am start -W -n $APP/.MainActivity
sleep 12
python3 -m pip install -q --break-system-packages pillow >/dev/null 2>&1 || true
SHOW=1 timeout 780 node native-play-check.mjs; R=$?
timeout 30 adb logcat -d | grep -E "FATAL EXCEPTION|AndroidRuntime" -A12 | head -60 | tee evidence/crash.txt
[ -s evidence/crash.txt ] && R=1
# the app can also end without a Java exception: the web page's own process crashing, or the system taking memory back
echo "--- why the app ended, if it did ---"
timeout 30 adb logcat -d -b all | grep -E "br\.com\.inkwell|sandboxed_process|lowmemorykiller|onRenderProcessGone|Render process|am_proc_died|am_kill|am_crash|tombstone|DEBUG +:|chromium" | grep -vE "ViewRootImpl|InsetsController|avc:|PackageManager" | tail -60 | cut -c1-220
exit $R
