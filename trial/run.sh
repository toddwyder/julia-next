#!/usr/bin/env bash
set -euo pipefail
export OUT=/tmp/trial-out ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$OUT" "$ANDROID_AVD_HOME"
took() { echo "TIME $1: $((SECONDS - mark)) s"; mark=$SECONDS; }
mark=0
emulator_pid=; server_pid=

# e2e's report, the trees and the pictures leave the job through the log; all of it is invented.
carry() {
  code=$?
  set +e
  for tree in "$OUT"/*.tree.txt; do echo "=== $tree"; cat "$tree"; done
  cp -r trial/.e2e "$OUT/e2e-report" 2>/dev/null
  find "$OUT" -type f -printf '%s %p\n'
  tar czf /tmp/trial-out.tgz -C "$OUT" .
  if [ "$(stat -c %s /tmp/trial-out.tgz)" -lt 15000000 ]; then
    echo TRIAL-ARCHIVE-BEGIN; base64 -w 200 /tmp/trial-out.tgz; echo TRIAL-ARCHIVE-END
  fi
  kill $server_pid $emulator_pid 2>/dev/null
  echo "TRIAL exit $code"
}
trap carry EXIT

pnpm add -D @e2e-dev/mobile@0.13.1
took "add @e2e-dev/mobile"

JULIA_PREVIEW_DEMO=1 NEXT_PUBLIC_FIREBASE_EMULATOR=1 pnpm exec next build >/dev/null
JULIA_PREVIEW_DEMO=1 NEXT_PUBLIC_FIREBASE_EMULATOR=1 pnpm exec next start --port 3000 >"$OUT/server.log" 2>&1 &
server_pid=$!
curl --retry 30 --retry-delay 2 --retry-connrefused -fsS -o /dev/null http://localhost:3000/shopping
took "build and serve Julia in practice mode"

echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm
sdk="$ANDROID_HOME/cmdline-tools/latest/bin"
image='system-images;android-35;google_apis;x86_64'
(yes || true) | "$sdk/sdkmanager" --licenses >/dev/null
"$sdk/sdkmanager" platform-tools emulator "$image" >/dev/null
echo no | "$sdk/avdmanager" create avd -n trial -k "$image" -d pixel_7 >/dev/null
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
took "install emulator and image"

emulator -avd trial -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -camera-back none >"$OUT/emulator.log" 2>&1 &
emulator_pid=$!
timeout 300 adb wait-for-device
timeout 300 bash -c 'until [ "$(adb shell getprop sys.boot_completed | tr -d "\r")" = 1 ]; do sleep 3; done'
# A smaller screen, so the pictures are small enough to carry.
adb shell wm size 720x1600
adb shell wm density 280
adb shell 'echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line'
adb shell am set-debug-app --persistent com.android.chrome
adb shell pm grant com.android.chrome android.permission.POST_NOTIFICATIONS || true
adb reverse tcp:3000 tcp:3000
adb shell dumpsys package com.android.chrome | grep -m1 versionName
adb shell getprop ro.build.version.release
took "boot the emulator"

adb shell screenrecord --size 360x800 --bit-rate 600000 --time-limit 180 /sdcard/trial.mp4 >/dev/null 2>&1 &
recording=$!
result=0
pnpm exec e2e run --config trial/e2e.config.ts || result=$?
took "the e2e run"
adb shell pkill -INT screenrecord || true
wait $recording || true
adb pull /sdcard/trial.mp4 "$OUT/screen.mp4" || true
exit $result
