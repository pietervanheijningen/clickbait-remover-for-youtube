// Desktop and mobile YouTube: both run the content script (see manifest.json).
const YOUTUBE_TABS = ['*://www.youtube.com/*', '*://m.youtube.com/*'];

chrome.runtime.onInstalled.addListener(function ({reason}) {
    if (reason === 'install') {
        // default values
        chrome.storage.sync.set({
            preferred_thumbnail_file: 'hq1',
            video_title_format: 'capitalize_first_letter'
        })
    }
});

// Registered at top level, not inside a callback: in Firefox MV3 the background is a
// non-persistent event page, and only listeners registered synchronously when the
// script starts can wake it up again after it has been suspended.
chrome.storage.onChanged.addListener(function (changes) {
    if (changes.preferred_thumbnail_file !== undefined) {
        // Only tell the tabs once the new rule is active: they re-request the images
        // already on screen, and those requests must not hit the old redirect.
        setupThumbnailRedirectListeners(changes.preferred_thumbnail_file.newValue, function () {
            sendToYouTubeTabs(changes);
        });
    } else {
        sendToYouTubeTabs(changes);
    }
});

function sendToYouTubeTabs(message) {
    chrome.tabs.query({url: YOUTUBE_TABS}, function (tabs) {
        tabs.forEach(function (tab) {
            chrome.tabs.sendMessage(tab.id, message);
        })
    });
}

chrome.storage.sync.get(['preferred_thumbnail_file'], function (storage) {

    if (storage.preferred_thumbnail_file === undefined) { // shitty fix
        storage.preferred_thumbnail_file = "hq1"
    }

    setupThumbnailRedirectListeners(storage.preferred_thumbnail_file);

    chrome.tabs.query({url: YOUTUBE_TABS}, function (tabs) {
        tabs.forEach(function (tab) {
            chrome.scripting.executeScript({
                    target: {
                        tabId: tab.id
                    },
                    files: ['js/youtube.js']
                }
                ,function () {
                    chrome.tabs.sendMessage(tab.id, {
                        'preferred_thumbnail_file': {
                            newValue: storage.preferred_thumbnail_file
                        }
                    });
                }
            )
        })
    });
});

/*
 * Redirects YouTube's cover thumbnails to the auto-generated frames of the video.
 *
 * Captured URL shapes (measured on youtube.com):
 *   https://i.ytimg.com/vi/<id>/hq720.jpg?sqp=...&rs=...      (grids, sidebar)
 *   https://i.ytimg.com/vi/<id>/hq720_custom_2.jpg?sqp=...     (A/B-tested covers)
 *   https://i.ytimg.com/vi_webp/<id>/hqdefault.webp            (playlists/mixes)
 *   https://i.ytimg.com/vi/<id>/oardefault.jpg, oar2.jpg, sardefault.jpg  (Shorts, portrait)
 *   https://i.ytimg.com/vi_webp/<id>/maxresdefault.webp         (watch page poster, end-screen cards)
 *   https://i9.ytimg.com/vi/<id>/...                            (alternate host)
 *   https://i1.ytimg.com/vi/<id>/...                            (alternate host, end screen)
 * Groups: \1 = vi|vi_webp, \2 = video id,
 *         \3 = jpg|webp (kept, the frames exist in both formats), \4 = query string.
 * The signed `sqp`/`rs` query is carried over: the server ignores it for the frames.
 * Deliberately NOT captured: `hqdefault_<ms>.jpg` (chapter frames, already taken
 * from the video) and `an_webp/.../mqdefault_6s.webp` (animated hover previews).
 */
const REDIRECT_RULE_IDS = [1, 2, 3, 4];

function redirectRule(id, coverNames, frameName) {
    return {
        "id": id,
        "priority": 1,
        "action": {
            "type": "redirect",
            "redirect": {
                "regexSubstitution": `https://i.ytimg.com/\\1/\\2/${frameName}.\\3\\4`
            }
        },
        "condition": {
            "regexFilter": `^https://i[19]?\\.ytimg\\.com/(vi|vi_webp)/([^/]+)/${coverNames}(?:_custom_[0-9]+)?\\.(jpg|webp)(.*)`,
            "resourceTypes": [
                "image"
            ]
        }
    };
}

/** @param frame '1', '2' or '3': start, middle or end of the video. */
function thumbnailRedirectRules(frame) {
    return [
        // Landscape covers -> hq1/hq2/hq3 (480x360).
        redirectRule(1, '(?:default|hqdefault|mqdefault|sddefault|hq720)', `hq${frame}`),
        // Shorts covers -> oar1/oar2/oar3 (portrait, same aspect ratio).
        // YouTube itself often shows oar2 (sometimes oar3) as the Shorts cover, so the other
        // oarN frames are redirected too. The chosen one is left alone (it would redirect to itself).
        redirectRule(2, `(?:oardefault|sardefault|oar[${'123'.replace(frame, '')}])`, `oar${frame}`),
        // Large covers (watch page poster, end-screen cards) -> maxres1/2/3 (1280x720).
        redirectRule(3, 'maxresdefault', `maxres${frame}`),
        // Live streams have no auto-generated frames (hq1 etc. are 404 while live), so their
        // thumbnail is left alone. Their URLs, and only theirs, carry a `v=` parameter.
        // Also left alone: `cbr_original`, added by youtube.js when a frame failed to load.
        // An allow rule with a higher priority wins over the redirects.
        {
            "id": 4,
            "priority": 2,
            "action": {
                "type": "allow"
            },
            "condition": {
                "regexFilter": "^https://i[19]?\\.ytimg\\.com/(vi|vi_webp)/[^?]*\\?(.*&)?(v=|cbr_original)",
                "resourceTypes": [
                    "image"
                ]
            }
        }
    ];
}

function setupThumbnailRedirectListeners(preferredThumbnailFile, onDone) {
    if (preferredThumbnailFile === 'hqdefault') {
        chrome.declarativeNetRequest.updateDynamicRules({
            removeRuleIds: REDIRECT_RULE_IDS
        }, onDone)
    } else {
        chrome.declarativeNetRequest.updateDynamicRules({
            addRules: thumbnailRedirectRules(preferredThumbnailFile.slice(2)),
            removeRuleIds: REDIRECT_RULE_IDS
        }, onDone)
    }
}
