#!/bin/sh
# Install a per-user service. Never elevate or enable system-wide persistence.
set -eu
umask 077
usage() { echo "Usage: ./service.sh install [private-IPv4-CIDR] | remove | status" >&2; exit 2; }
[ "$(id -u)" != 0 ] || { echo "Run as your normal desktop user." >&2; exit 1; }
mode=${1:-}
case "$mode" in
  install) [ "$#" -le 2 ] || usage ;;
  remove|status) [ "$#" -eq 1 ] || usage ;;
  *) usage ;;
esac
cd "$(dirname "$0")"
cidr=${2:-}
if [ -n "$cidr" ]; then
  printf '%s\n' "$cidr" | awk -F '[./]' '
    NF!=5 || NR!=1 {exit 1}
    {for (i=1;i<=5;i++) if ($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i>255) exit 1}
    $5<16 || $5>32 || !($1==10 || ($1==192 && $2==168) || ($1==172 && $2>=16 && $2<=31)) {exit 1}
  ' || usage
fi
dest="$HOME/.local/share/PulseMonitor"
copy_program(){
  [ -x ./pulse ] || { echo "Extract the complete package first." >&2; exit 1; }
  mkdir -p "$dest"
  tmp=$(mktemp "$dest/pulse.XXXXXX")
  cp ./pulse "$tmp"
  chmod 700 "$tmp"
  mv -f "$tmp" "$dest/pulse"
}
case "$(uname -s)" in
 Linux)
  unitdir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  path="$unitdir/pulse-monitor.service"
  case "$mode" in
    status) exec systemctl --user status pulse-monitor.service ;;
    remove)
      systemctl --user disable --now pulse-monitor.service
      rm -f "$path"
      systemctl --user daemon-reload
      ;;
    install)
      systemctl --user show-environment >/dev/null
      copy_program
      mkdir -p "$unitdir"
      flags=""
      if [ -n "$cidr" ]; then flags=" -listen 0.0.0.0:9610 -allow $cidr"; fi
      tmp=$(mktemp "$unitdir/pulse.XXXXXX")
      cat >"$tmp" <<EOF
[Unit]
Description=Pulse hardware monitor
[Service]
ExecStart="%h/.local/share/PulseMonitor/pulse" -service$flags
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
UMask=0077
[Install]
WantedBy=default.target
EOF
      mv -f "$tmp" "$path"
      systemctl --user daemon-reload
      systemctl --user enable pulse-monitor.service
      systemctl --user restart pulse-monitor.service
      ;;
  esac ;;
 Darwin)
  label=local.pulse.monitor
  domain="gui/$(id -u)"
  path="$HOME/Library/LaunchAgents/$label.plist"
  if [ "$mode" = status ]; then exec launchctl print "$domain/$label"; fi
  if [ "$mode" = install ]; then
    copy_program
    mkdir -p "$HOME/Library/LaunchAgents"
    tmp=$(mktemp "$HOME/Library/LaunchAgents/pulse.XXXXXX")
    bin=$(printf '%s' "$dest/pulse" | sed 's/\&/\&amp;/g;s/</\&lt;/g;s/>/\&gt;/g')
    args=""
    if [ -n "$cidr" ]; then args="<string>-listen</string><string>0.0.0.0:9610</string><string>-allow</string><string>$cidr</string>"; fi
    cat >"$tmp" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array><string>$bin</string><string>-service</string>$args</array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
</dict></plist>
EOF
    plutil -lint "$tmp"
    mv -f "$tmp" "$path"
  fi
  if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
  if [ "$mode" = install ]; then launchctl bootstrap "$domain" "$path"; else rm -f "$path"; fi ;;
 *) usage ;;
esac
