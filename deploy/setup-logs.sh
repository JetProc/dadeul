#!/usr/bin/env bash
# Configure a separate journal namespace for the staging containers (Ubuntu 24.04).
set -euo pipefail
install -d /etc/systemd/journald@dadeul.conf.d
cat > /etc/systemd/journald@dadeul.conf.d/retention.conf <<'CONFIG'
[Journal]
Storage=persistent
MaxRetentionSec=30day
MaxFileSec=1day
SystemMaxUse=256M
CONFIG
install -d /etc/systemd/system/docker.service.d
cat > /etc/systemd/system/docker.service.d/dadeul-logs.conf <<'UNIT'
[Unit]
Requires=systemd-journald@dadeul.socket
After=systemd-journald@dadeul.socket
UNIT
systemctl daemon-reload
systemctl add-wants sockets.target systemd-journald@dadeul.socket
systemctl start systemd-journald@dadeul.socket
systemctl restart systemd-journald@dadeul.service
test -S /run/systemd/journal.dadeul/dev-log
