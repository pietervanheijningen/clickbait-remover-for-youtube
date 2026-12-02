#!/bin/bash

FILES=(_locales/ images/ js/ manifest.json options_popup.html)
EXCLUDE=(-x '*.DS_Store')

# Start from scratch: zip -r adds to an existing archive, so deleted files would stay in it.
rm -f chrome.zip firefox.zip &&
zip -r chrome.zip "${FILES[@]}" "${EXCLUDE[@]}" &&
mv manifest.json manifest_temp.json &&
mv firefox_manifest.json manifest.json &&
zip -r firefox.zip "${FILES[@]}" "${EXCLUDE[@]}" &&
mv manifest.json firefox_manifest.json &&
mv manifest_temp.json manifest.json
