#!/data/user/0/ai.antigem/files/usr/bin/bash
# Bump version, rebuild the APK + version.json, then commit and push to GitHub.
# Usage: RELEASE_NOTES="what changed" ./sync_github.sh
set -e

BASE="$(cd "$(dirname "$0")" && pwd)"
cd "$BASE"

CODE=$(grep -o 'android:versionCode="[0-9]*"' AndroidManifest.xml | grep -o '[0-9]*')
NAME=$(grep -o 'android:versionName="[^"]*"' AndroidManifest.xml | sed 's/.*="//;s/"$//')
if [ -z "$CODE" ] || [ -z "$NAME" ]; then
  echo "ERROR: versionCode/versionName manifest me nahi mile."
  exit 1
fi

NEW_CODE=$((CODE + 1))
# 1.3 -> 1.4 ; 1.3.2 -> 1.3.3
PARTS=$(echo "$NAME" | tr '.' ' ')
set -- $PARTS
PREFIX=""
for i in $(seq 1 $(($# - 1))); do
  eval "P=\"\${$i}\""
  PREFIX="${PREFIX}${P}."
done
eval "LAST=\${$#}"
NEW_NAME="${PREFIX}$((LAST + 1))"

sed -i "s/android:versionCode=\"$CODE\"/android:versionCode=\"$NEW_CODE\"/" AndroidManifest.xml
sed -i "s/android:versionName=\"$NAME\"/android:versionName=\"$NEW_NAME\"/" AndroidManifest.xml
echo "Bumped version: $NAME ($CODE) -> $NEW_NAME ($NEW_CODE)"

RELEASE_NOTES="${RELEASE_NOTES:-$NEW_NAME build}" ./build.sh

git add -A
if git diff --cached --quiet; then
  echo "Nothing new to commit."
else
  git commit -m "Update build v$NEW_NAME ($NEW_CODE)"
fi

echo "Pushing to origin/main..."
git push origin main
echo "Done: repo and APK updated."
