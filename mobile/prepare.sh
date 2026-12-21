#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# Generate native wrappers in a separate directory without touching existing signing settings.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
flutter create --no-pub --project-name secupapper --org ci.secupapper --platforms android,ios "$tmp/secupapper"
for platform in android ios; do
  if ! test -d "$platform"; then cp -R "$tmp/secupapper/$platform" .; fi
done
python3 - <<'PY'
from pathlib import Path
import plistlib
path=Path('ios/Runner/Info.plist')
data=plistlib.loads(path.read_bytes())
data.update(CFBundleDisplayName='Secupapper',NSCameraUsageDescription='Photographier un justificatif à déposer dans votre coffre.',NSPhotoLibraryUsageDescription='Sélectionner un justificatif à importer dans votre coffre.')
path.write_bytes(plistlib.dumps(data))
path=Path('android/app/src/main/AndroidManifest.xml')
text=path.read_text().replace('android:label="secupapper"','android:label="Secupapper"')
if 'android.permission.INTERNET' not in text:
    text=text.replace('<application','<uses-permission android:name="android.permission.INTERNET"/>\n    <application',1)
if 'android:allowBackup' not in text:
    text=text.replace('<application','<application android:allowBackup="false" android:usesCleartextTraffic="false"',1)
path.write_text(text)
PY
flutter pub get
