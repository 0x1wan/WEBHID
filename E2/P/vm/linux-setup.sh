#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
lab_user=${1:-${SUDO_USER:?Pass the desktop user}}
lab_home=$(getent passwd "$lab_user" | cut -d: -f6)
lab_root="$lab_home/WEBHID/E2/P"
test -f "$lab_root/automation/config.json"
normalize_sources() {
    install -d /var/lib/e2-lab/disabled-sources
    for pair in chrome:google-chrome edge:microsoft-edge whale:naver-whale; do
        brand=${pair%%:*}; vendor=${pair#*:}
        if { test -f "/etc/apt/sources.list.d/$vendor.sources" || test -f "/etc/apt/sources.list.d/$vendor.list"; } && test -f "/etc/apt/sources.list.d/e2-$brand.list"; then
            mv "/etc/apt/sources.list.d/e2-$brand.list" "/var/lib/e2-lab/disabled-sources/e2-$brand.list"
        fi
    done
}
normalize_sources
apt-get update
apt-get install -y curl ca-certificates gnupg python3-venv libhidapi-hidraw0 libusb-1.0-0 usbutils
key() { curl -fsSL --retry 4 "$1" | gpg --dearmor --yes -o "/usr/share/keyrings/e2-$2.gpg"; }
repo() {
    case "$1" in
        chrome) vendor=google-chrome;; edge) vendor=microsoft-edge;; whale) vendor=naver-whale;; *) vendor=none;;
    esac
    if test -f "/etc/apt/sources.list.d/$vendor.sources" || test -f "/etc/apt/sources.list.d/$vendor.list"; then return; fi
    printf 'deb [arch=amd64 signed-by=/usr/share/keyrings/e2-%s.gpg] %s\n' "$1" "$2" > "/etc/apt/sources.list.d/e2-$1.list"
}
key https://dl.google.com/linux/linux_signing_key.pub chrome
repo chrome 'https://dl.google.com/linux/chrome/deb/ stable main'
key https://packages.microsoft.com/keys/microsoft.asc edge
repo edge 'https://packages.microsoft.com/repos/edge stable main'
curl -fsSL --retry 4 https://brave-browser-apt-release.s3.brave.com/brave-browser-archive-keyring.gpg -o /usr/share/keyrings/e2-brave.gpg
repo brave 'https://brave-browser-apt-release.s3.brave.com/ stable main'
key https://deb.opera.com/archive.key opera
repo opera 'https://deb.opera.com/opera-stable/ stable non-free'
key https://repo.whale.naver.com/stable/deb/public.gpg whale
repo whale 'https://repo.whale.naver.com/stable/deb stable main'
printf 'opera-stable opera-stable/add-deb-source boolean false\n' | debconf-set-selections
apt-get update
apt-get install -y google-chrome-stable microsoft-edge-stable brave-browser opera-stable naver-whale-stable
normalize_sources
apt-get update
install -m 644 "$lab_root/automation/70-e2-lab.rules" /etc/udev/rules.d/70-e2-lab.rules
if ! systemd-detect-virt --chroot --quiet; then
    udevadm control --reload-rules
    udevadm trigger --subsystem-match=usb
    udevadm trigger --subsystem-match=hidraw
fi
runuser -u "$lab_user" -- bash -c 'set -e; cd "$1"; python3 -m venv .venv; .venv/bin/python -m pip install -r automation/requirements.txt; .venv/bin/python -m automation doctor --save-paths' bash "$lab_root"
runuser -u "$lab_user" -- dbus-run-session -- bash -c 'gsettings set org.gnome.desktop.session idle-delay 0; gsettings set org.gnome.desktop.screensaver lock-enabled false; gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type nothing'
# A normal local desktop session supplies uaccess ACLs and browser sandboxing.
if [ -d /etc/gdm3 ]; then
    printf '[daemon]\nWaylandEnable=false\nAutomaticLoginEnable=true\nAutomaticLogin=%s\n' "$lab_user" > /etc/gdm3/custom.conf
fi
install -d -o "$lab_user" -g "$lab_user" "$lab_home/Desktop"
cat > "$lab_home/Desktop/E2-P.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=E2 P
Exec=gnome-terminal --working-directory=$lab_root
Terminal=false
Icon=utilities-terminal
EOF
chown "$lab_user:$lab_user" "$lab_home/Desktop/E2-P.desktop"
chmod 755 "$lab_home/Desktop/E2-P.desktop"
printf 'Linux environment installed; browser grants and experiment not started.\n' > "$lab_home/e2-setup-ready.txt"
chown "$lab_user:$lab_user" "$lab_home/e2-setup-ready.txt"
