#!/bin/bash
# Run in a private build directory on macOS, once for each target.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
die() { echo "Pulse DMG: $*" >&2; exit 1; }
[[ $# == 3 ]] || die "Usage: dmg.sh version edition arm64|amd64"
version=$1 edition=$2 target=$3
version_pattern='^[0-9]+[.][0-9]+[.][0-9]+(-rc[.][1-9][0-9]*)?$'
[[ $version =~ $version_pattern && $edition =~ ^[A-Za-z0-9_-]+$ ]] || die "Invalid release label"
case "$target" in
    arm64) arch=arm64; suffix=Apple-Silicon ;;
    amd64) arch=x86_64; suffix=Intel ;;
    *) die "Unknown architecture $target" ;;
esac
label="Pulse-$version-$edition-darwin-$target"
archive="$label.tar.gz"
image="Pulse-$version-$suffix.dmg"
stage="$PWD/volume-$target"
tools="$stage/高级工具"
contents="$stage/Pulse.app/Contents"

# The distribution list and digests must match scripts/unix.mjs. Never package
# an unpacked release directory that may already contain user configuration.
files=(pulse README.md service.sh Start.command sample-power.sh NOTICE.txt)
shasum -a 256 "$archive" | cmp - "$archive.sha256" || die "Archive checksum mismatch"
tar -tzf "$archive" | cmp - <(printf "$label/%s\n" "${files[@]}" SHA256SUMS.txt) || die "Unexpected archive entries"
tar -tvzf "$archive" | awk '!/^-/ {exit 1}' || die "Expected regular files only"
mkdir "$stage"
mkdir -p "$tools" "$contents/MacOS" "$contents/Helpers" "$contents/Resources"
tar -xzf "$archive" -C "$tools" --strip-components 1
check_tools() {
    (cd "$1" && shasum -a 256 "${files[@]}" | cmp - SHA256SUMS.txt) || die "Invalid CLI package"
    for file in pulse service.sh Start.command sample-power.sh; do
        [[ -x "$1/$file" ]] || die "$file is not executable"
    done
}
check_tools "$tools"
[[ $(lipo -archs "$tools/pulse") == "$arch" ]] || die "Wrong CLI architecture"
plutil -lint Info.plist
cp Info.plist "$contents/"
menu_icons=(PulseMenuTemplate.png PulseMenuTemplate@2x.png)
cp "$tools/NOTICE.txt" "${menu_icons[@]}" "$contents/Resources/"
iconutil -c icns -o "$contents/Resources/Pulse.icns" Pulse.iconset
clang -arch "$arch" -mmacosx-version-min=12.0 -framework Cocoa -Wall -Werror -O2 -fobjc-arc Launcher.m -o "$contents/MacOS/Pulse"

# Go emits an ad hoc signature on Apple silicon. On Intel, sign only the
# nested executable when necessary and leave the original CLI binary intact.
helper="$contents/Helpers/pulse"
cp -p "$tools/pulse" "$helper"
if ! codesign -d "$helper" 2>/dev/null; then
    codesign --sign - --timestamp=none "$helper"
fi
codesign --verify --strict "$helper"
codesign --force --sign - --timestamp=none "$stage/Pulse.app"
ln -s /Applications "$stage/Applications"
cp "Guide-$target.txt" "$stage/使用说明.txt"
hdiutil create -quiet -volname "Pulse $version" -fs HFS+ -srcfolder "$stage" -format UDZO -imagekey zlib-level=9 -o "$image"
hdiutil verify -quiet "$image"

# Keep the mount outside the disposable build tree, even if detach fails.
mountdir=$(mktemp -d /private/tmp/pulse-verify.XXXXXXXX)
mounted=no
unmount() {
    if [[ $mounted == yes ]]; then
        hdiutil detach -quiet "$mountdir" || die "Could not detach $mountdir"
        mounted=no
    fi
    if [[ -d $mountdir ]]; then rmdir "$mountdir"; fi
}
trap unmount EXIT
trap 'exit 1' HUP INT TERM
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$mountdir" "$image"
mounted=yes
app="$mountdir/Pulse.app"
[[ $(readlink "$mountdir/Applications") == /Applications ]] || die "Invalid Applications link"
plist="$app/Contents/Info.plist"
for key in CFBundleShortVersionString CFBundleVersion; do
    [[ $(plutil -extract "$key" raw "$plist") == "${version%%-*}" ]] || die "Wrong $key"
done
[[ $(plutil -extract PulseReleaseVersion raw "$plist") == "$version" ]] || die "Wrong app version"
codesign --verify --strict --deep "$app"
for icon in "${menu_icons[@]}"; do
    cmp "$icon" "$app/Contents/Resources/$icon" || die "Wrong menu bar image $icon"
done
for bin in MacOS/Pulse Helpers/pulse; do
    [[ -x "$app/Contents/$bin" && $(lipo -archs "$app/Contents/$bin") == "$arch" ]] || die "Wrong binary $bin"
    cmp "$contents/$bin" "$app/Contents/$bin"
done
cmp "Guide-$target.txt" "$mountdir/使用说明.txt"
check_tools "$mountdir/高级工具"
unmount
trap - EXIT HUP INT TERM
shasum -a 256 "$image" > "$image.sha256"
