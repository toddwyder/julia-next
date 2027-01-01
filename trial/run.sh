#!/usr/bin/env bash
set -euo pipefail
export OUT=/tmp/trial-out ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$OUT" "$ANDROID_AVD_HOME"
goals=.agents/skills/verify-julia/goals
# Made up for this one run: a password for one invented member of a throwaway emulator.
JULIA_MEMBER_PASSWORD="pw-$(openssl rand -hex 12)"
export JULIA_MEMBER_PASSWORD
took() { echo "TIME $1: $((SECONDS - mark)) s"; mark=$SECONDS; }
mark=0
emulator_pid=; server_pid=; firebase_pid=
carry() {
  code=$?
  set +e
  for tree in "$OUT"/*.tree.txt "$OUT"/*.json; do echo "=== $tree"; cat "$tree"; echo; done
  cp -r "$goals/.e2e" "$OUT/e2e-report" 2>/dev/null
  if grep -rqF "$JULIA_MEMBER_PASSWORD" "$OUT"; then
    echo "The password is in a result file; nothing is sent out:"; grep -rlF "$JULIA_MEMBER_PASSWORD" "$OUT"
  else
    find "$OUT" -type f -printf '%s %p\n'
    tar czf /tmp/trial-out.tgz -C "$OUT" .
    if [ "$(stat -c %s /tmp/trial-out.tgz)" -lt 20000000 ]; then
      echo TRIAL-ARCHIVE-BEGIN; base64 -w 200 /tmp/trial-out.tgz; echo TRIAL-ARCHIVE-END
    fi
  fi
  kill $server_pid $emulator_pid $firebase_pid 2>/dev/null
  echo "TRIAL exit $code"
}
trap carry EXIT
pnpm add -D @e2e-dev/mobile@0.13.1
took "add @e2e-dev/mobile"

export JULIA_EMULATOR_STACK='{"run":"trial","projectId":"julia-household-proof","ports":{"auth":9099,"firestore":8080,"websocket":9150,"hub":4400,"logging":4500}}'
node lib/firebase-emulators.ts >"$OUT/firebase.log" 2>&1 &
firebase_pid=$!
timeout 240 bash -c 'until grep -q "Firebase emulators ready" "$OUT/firebase.log"; do sleep 2; done' || { cat "$OUT/firebase.log"; exit 1; }
took "start the Firebase emulators"

export NEXT_PUBLIC_FIREBASE_EMULATOR=1 NEXT_PUBLIC_EMULATOR_PROJECT_ID=julia-household-proof
export NEXT_PUBLIC_AUTH_EMULATOR_HOST=127.0.0.1:9099 NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
export FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
pnpm exec next build >/dev/null
pnpm exec next start --port 3000 >"$OUT/server.log" 2>&1 &
server_pid=$!
curl --retry 30 --retry-delay 2 --retry-connrefused -fsS -o /dev/null http://localhost:3000/shopping
took "build and serve Julia"

echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm
sdk="$ANDROID_HOME/cmdline-tools/latest/bin"
image='system-images;android-35;google_apis;x86_64'
(yes || true) | "$sdk/sdkmanager" --licenses >/dev/null
"$sdk/sdkmanager" platform-tools emulator "$image" >/dev/null
echo no | "$sdk/avdmanager" create avd -n trial -k "$image" >/dev/null
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
took "install emulator and image"
emulator -avd trial -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -camera-back none >"$OUT/emulator.log" 2>&1 &
emulator_pid=$!
timeout 300 adb wait-for-device
timeout 300 bash -c 'until [ "$(adb shell getprop sys.boot_completed | tr -d "\r")" = 1 ]; do sleep 3; done'
adb shell wm size 720x1600
adb shell wm density 280
adb shell 'echo "chrome --disable-fre --no-default-browser-check --no-first-run --force-renderer-accessibility" > /data/local/tmp/chrome-command-line'
adb shell am set-debug-app --persistent com.android.chrome
adb shell pm grant com.android.chrome android.permission.POST_NOTIFICATIONS || true
for port in 3000 9099 8080; do adb reverse tcp:$port tcp:$port; done
adb shell dumpsys package com.android.chrome | grep -m1 versionName
took "boot the emulator"

result=0
pnpm exec e2e run --config "$goals/trial.config.ts" || result=$?
took "e2e run"
exit $result
