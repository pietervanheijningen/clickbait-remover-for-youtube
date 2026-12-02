## 2.0
- Update the Firefox version & finally update to manifest v3 (Thanks AlexisTrouve!)
- Fix Shorts thumbnails not being affected
- Fix large thumbnails on the watch page and in end cards
- Fix webp thumbnails (playlists, mixes, mobile)
- Keep the original thumbnail for live streams and for videos that have no frames yet (premieres, new uploads), instead of erroring and showing a gray placeholder
- Fix re-casing titles in YouTube's new layout
- Changing a setting now also live updates m.youtube.com tabs
- Add Traditional Chinese translations (Thanks PeterDaveHello!)
- **Future development**: Full E2E test suite to quickly find & patch changes to thumbnails
- **New permission**: i1.ytimg.com, a thumbnail domain YouTube now also sometimes uses, often in end cards

## 0.9.1
- Add swedish translations
- Add implementation for new thumbnail subdomain i9.ytimg.com

## 0.9
- Add fix for Youtube's new thumbnail A/B testing feature. (Thanks sb-o!)

## 0.8
- Add Arabic and French translations (Thanks macro010!)
- Fix video titles not changing on mobile
- Make donation button green (hint hint :D)

## 0.7.3
- Remove unused permission

## 0.7.2
- Update donations list

## 0.7.1
- Remove unnecessary permission

## 0.7
- Update codebase to manifest v3
- Bug 1: "Do not modify" button for thumbnails does not work after reload
- Bug 2: Thumbnails for premiere videos are broken

## 0.6.2
- Add top donations list

## 0.6.1
- Add Turkish translation

## 0.6
- Fix layout issue on firefox (Thanks David Yaacov!)

## 0.5
- Add donate screen

## 0.4.2
- Add estonian translation

## 0.4.1
- Fix russian translation

## 0.4
- Added option to capitalise each word of title (not perfect)

## 0.3
- Added Russian language support

## 0.2
- Added support for m.youtube.com

## 0.1.9
- Fixed thumbnails not being updated on the new homepage layout

## 0.1.8
- Fixed live switcher not working for videowalls at the end of videos
- Fixed playlist thumbnails not being changed in top-right info menu

## 0.1.7
- Fixed thumbnail replacer sometimes not working in firefox

## 0.1.6
- Fixed default settings being reapplied when extension is updated

## 0.1.5
- Fixed dynamically loaded thumbnails sometimes not working with the live switcher

## 0.1.4
- Added firefox version
- Simplified live thumbnail updater (and fixed bugs)
- Made capitalise first letter the default video title format
- Fixed capitalise first letter not working for endscreen videos

## 0.1.3
- Switched tabs permission to activeTab

## 0.1.2
- Fixed live switcher

## 0.1.1
- Added an icon
- Made youtube tabs automatically update when switching options (live switcher)
- Changed the name
- Added darkmode support in options menu

## 0.1
- First version
- Added basic functionality
