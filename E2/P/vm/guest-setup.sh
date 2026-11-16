#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
lab_user=${1:-e2lab}
id "$lab_user" >/dev/null
lab_home=$(getent passwd "$lab_user" | cut -d: -f6)
apt-get update
apt-get install -y openssh-server curl ca-certificates gnupg git python3-venv python3-pip libhidapi-hidraw0 libusb-1.0-0 usbutils unzip
install -d -m 700 -o "$lab_user" -g "$lab_user" "$lab_home/.ssh"
curl -fsS --retry 5 http://10.0.2.2:8780/id_ed25519.pub -o "$lab_home/.ssh/authorized_keys"
chown "$lab_user:$lab_user" "$lab_home/.ssh/authorized_keys"
chmod 600 "$lab_home/.ssh/authorized_keys"
systemctl enable ssh
install -d -o "$lab_user" -g "$lab_user" "$lab_home/WEBHID/E2/P"
curl -fsS --retry 5 http://10.0.2.2:8780/package.zip -o /tmp/e2-package.zip
curl -fsS --retry 5 http://10.0.2.2:8780/package.sha256 -o /tmp/package.sha256
(cd /tmp; mv e2-package.zip package.zip; sha256sum -c package.sha256)
unzip -q /tmp/package.zip -d "$lab_home/WEBHID/E2/P"
chown -R "$lab_user:$lab_user" "$lab_home/WEBHID"
exec bash "$lab_home/WEBHID/E2/P/vm/linux-setup.sh" "$lab_user"
