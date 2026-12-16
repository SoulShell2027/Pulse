#!/bin/bash -p
# Optional foreground sampler. Never start the HTTP dashboard as root.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
umask 077

if (( $# != 0 )); then
    echo 'This sampler takes no arguments.' >&2
    exit 2
fi
if [[ $(/usr/bin/uname -s) != Darwin || ! -x /usr/bin/powermetrics ]]; then
    echo 'Requires macOS with /usr/bin/powermetrics.' >&2
    exit 1
fi
if (( EUID != 0 )); then
    echo 'Administrator access is needed only for this optional sampler.' >&2
    exit 1
fi

# Select only available, explicitly allowed samplers. Supported groups depend
# on the Mac and OS release. Never fall back to the default per-process report.
help_text=$(/usr/bin/powermetrics --help 2>&1 || true)
groups=''
for name in cpu_power gpu_power ane_power thermal smc; do
    if /usr/bin/grep -Eq "(^|[^[:alnum:]_])${name}([^[:alnum:]_]|$)" <<< "$help_text"; then
        groups="${groups:+$groups,}$name"
    fi
done
if [[ -z $groups ]]; then
    echo 'No supported power or thermal sampler found.' >&2
    exit 1
fi

# Create a fresh root-owned directory under macOS's sticky temporary
# directory. A pre-existing object (including a symlink) must fail closed.
if [[ ! -d /private/tmp || -L /private/tmp || ! -k /private/tmp || $(/usr/bin/stat -f '%u' /private/tmp) != 0 ]]; then
    echo 'Unsafe temporary directory. Stopping.' >&2
    exit 1
fi
dir=/private/tmp/pulse-power
if ! /bin/mkdir -m 0755 "$dir"; then
    echo 'Cannot create a new runtime directory. Is another sampler running?' >&2
    exit 1
fi
cleanup() {
    /bin/rm -f "$dir/next.txt" "$dir/current.txt"
    /bin/rmdir "$dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

echo "Sampling $groups. Press Ctrl+C to stop."
echo "Run Pulse as a normal user with -powermetrics-file $dir/current.txt"
while true; do
    # Retain only numeric readings and a known thermal state. No command
    # lines, process names, model, hardware IDs or raw reports touch disk.
    /usr/bin/powermetrics -i 2000 -n 1 --samplers "$groups" | /usr/bin/awk '
        {
            sub(/^[[:space:]]+/, "")
            sub(/[[:space:]]+$/, "")
        }
        /^(CPU|GPU|ANE) Power:[[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]*m?W$/ ||
        /^(CPU|GPU) die temperature:[[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]*C$/ ||
        /^Fan:[[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]*rpm$/ ||
        /^GPU HW active frequency:[[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]*MHz$/ ||
        /^Current pressure level:[[:space:]]*(Nominal|Fair|Serious|Critical)$/ {print}
        match($0, /^GPU HW active residency:[[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]*%/) {print substr($0, 1, RLENGTH)}
    ' > "$dir/next.txt"
    if [[ ! -s "$dir/next.txt" ]]; then
        echo 'No recognized telemetry in powermetrics output.' >&2
        exit 1
    fi
    /bin/chmod 0644 "$dir/next.txt"
    /bin/mv -f "$dir/next.txt" "$dir/current.txt"
done
