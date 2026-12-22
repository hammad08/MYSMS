#!/usr/bin/env bash
# Installs the Android SDK command-line tools, an emulator and one AVD on a Linux/macOS machine.
# Run on YOUR machine (needs hardware virtualization: /dev/kvm on Linux, or Hypervisor.framework on macOS).
# Usage: ./setup-emulator.sh [NUM_AVDS]   (default: auto-calculated from your RAM/CPU)
set -euo pipefail

SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"
API=35
IMG="system-images;android-${API};google_apis;$(uname -m | sed 's/aarch64\|arm64/arm64-v8a/;s/x86_64/x86_64/')"
CMDLINE_URL="https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"
[ "$(uname)" = "Darwin" ] && CMDLINE_URL="https://dl.google.com/android/repository/commandlinetools-mac-11076708_latest.zip"

# ---- capacity check: one emulator ~ 2 vCPU + 4 GB RAM; keep 3 GB for the OS/IDE ----
if [ "$(uname)" = "Darwin" ]; then
  RAM_GB=$(( $(sysctl -n hw.memsize) / 1024 / 1024 / 1024 )); CPUS=$(sysctl -n hw.ncpu)
else
  RAM_GB=$(( $(grep MemTotal /proc/meminfo | awk '{print $2}') / 1024 / 1024 )); CPUS=$(nproc)
  [ -e /dev/kvm ] || { echo "ERROR: /dev/kvm not found. Enable virtualization in BIOS/VM settings."; exit 1; }
fi
BY_RAM=$(( (RAM_GB - 3) / 4 )); BY_CPU=$(( CPUS / 2 ))
MAX=$(( BY_RAM < BY_CPU ? BY_RAM : BY_CPU )); [ "$MAX" -lt 1 ] && MAX=1
N="${1:-$MAX}"
[ "$N" -gt "$MAX" ] && { echo "WARNING: $N emulators exceeds safe limit ($MAX) for ${RAM_GB}GB/${CPUS} CPUs. Using $MAX."; N=$MAX; }
echo "Machine: ${RAM_GB}GB RAM, ${CPUS} CPUs -> safe emulator agents: $MAX (creating $N AVD(s))"

command -v java >/dev/null || { echo "Install JDK 17+ first."; exit 1; }
mkdir -p "$SDK/cmdline-tools"
if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
  TMP=$(mktemp -d); curl -fsSL "$CMDLINE_URL" -o "$TMP/cl.zip"
  unzip -q "$TMP/cl.zip" -d "$TMP"; mv "$TMP/cmdline-tools" "$SDK/cmdline-tools/latest"; rm -rf "$TMP"
fi
export ANDROID_HOME="$SDK"; export PATH="$SDK/cmdline-tools/latest/bin:$SDK/platform-tools:$SDK/emulator:$PATH"

yes | sdkmanager --licenses >/dev/null || true
sdkmanager "platform-tools" "emulator" "platforms;android-${API}" "build-tools;${API}.0.0" "$IMG"

for i in $(seq 1 "$N"); do
  echo no | avdmanager create avd -n "sms_agent_$i" -k "$IMG" -d pixel_6 --force
  # light config: fewer resources per emulator so several can coexist
  CFG="$HOME/.android/avd/sms_agent_$i.avd/config.ini"
  sed -i.bak -e '/^hw.ramSize/d' -e '/^hw.cpu.ncore/d' "$CFG"
  printf "hw.ramSize=2048\nhw.cpu.ncore=2\n" >> "$CFG"
done

cat <<EOM

Done. Add to your shell profile:
  export ANDROID_HOME="$SDK"
  export PATH="\$ANDROID_HOME/cmdline-tools/latest/bin:\$ANDROID_HOME/platform-tools:\$ANDROID_HOME/emulator:\$PATH"

Start headless (one per agent, distinct ports):
  emulator -avd sms_agent_1 -port 5554 -no-window -no-audio -no-snapshot -gpu swiftshader_indirect &
  adb -s emulator-5554 wait-for-device

Rule: never run more than $MAX emulators at once on this machine.
EOM
