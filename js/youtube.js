if (typeof window.styleElement === 'undefined') { // shitty way to detect if script was already injected, todo: find a better way to do this.
    window.styleElement = null;

    // <executed_on_content_script_loaded>
    chrome.storage.sync.get(['video_title_format'], function ({video_title_format}) {
        // only running something for the css change, as the webRequest listeners should be live now.
        if (video_title_format !== 'default') {
            updateCSS(video_title_format);
        }
    });
    // </executed_on_content_script_loaded>

    chrome.runtime.onMessage.addListener(function (message) {
        Object.keys(message).forEach(function (change) {
            switch (change) {
                case 'preferred_thumbnail_file':
                    updateThumbnails(
                        message[change].newValue === undefined ? 'hq1' : message[change].newValue
                    );
                    break;
                case 'video_title_format':
                    updateCSS(message[change].newValue);
                    break;
            }
        })
    });

    /*
     * Every element that holds a video title, on www. and m.youtube.com.
     * YouTube renames these classes regularly; _tests/lib/titles.ts has the test's own
     * list of where titles live, so a missing selector shows up as a failing test.
     */
    const TITLE_SELECTORS = [
        '#video-title', // search results, playlist panel, older grids
        '.ytLockupMetadataViewModelTitle', // new lockup: home, watch page sidebar, channel pages
        '.yt-lockup-metadata-view-model__title',
        '.yt-lockup-metadata-view-model-wiz__title',
        '.shortsLockupViewModelHostMetadataTitle', // Shorts
        '.shortsLockupViewModelHostOutsideMetadataEndpoint',
        '#watch-card-title', // "watch card" hero in search results
        '.ytp-videowall-still-info-title', // end-screen video wall
        '.ytp-ce-video-title', // end-screen cards
        '.YtmCompactMediaItemHeadline', // mobile: channel pages
        '.watch-card-single-hero-title', // mobile: "watch card" hero
        '.large-media-item-metadata > a > h3 > span', // mobile: search results, watch page
        '.media-item-metadata > a > h3 > span',
        '.compact-media-item-headline > span'
    ];

    /** One CSS rule for all title selectors, optionally with a pseudo-element. */
    function titleRule(pseudoElement, declarations) {
        return TITLE_SELECTORS.map(function (selector) {
            return selector + pseudoElement;
        }).join(',\n') + ' {\n' + declarations + '\n}\n';
    }

    function updateCSS(option) {

        let appendingElement = false;

        if (window.styleElement === null) {
            appendingElement = true;
            window.styleElement = document.createElement('style');
        }

        switch (option) {
            case 'lowercase':
                window.styleElement.textContent =
                    titleRule('', 'text-transform: lowercase;');
                break;
            case 'capitalize_first_letter':
                // ::first-letter only works on block containers, hence display: block.
                window.styleElement.textContent =
                    titleRule('', 'text-transform: lowercase; display: block !important;') +
                    titleRule('::first-letter', 'text-transform: uppercase;');
                break;
            case 'capitalise_words':
                window.styleElement.textContent =
                    titleRule('', 'text-transform: lowercase; display: block !important;') +
                    titleRule('::first-line', 'text-transform: capitalize;');
                break;
            case 'default':
                window.styleElement.remove();
                window.styleElement = null;
                break;
        }

        if (appendingElement) {
            document.head.appendChild(window.styleElement);
        }
    }

    /*
     * A cover or frame inside a thumbnail URL, e.g. ".../vi/<id>/hq720_custom_2.jpg",
     * ".../vi_webp/<id>/hqdefault.webp" or ".../vi/<id>/oardefault.jpg" (Shorts).
     * Groups: 1 = everything before the name, 2 = name, 3 = _custom_N, 4 = extension.
     * Chapter frames ("hqdefault_26000.jpg") do not match: "_26000" is not "_custom_N".
     * Must stay in sync with the redirect rules in background.js.
     */
    const THUMBNAIL = /(https:\/\/i9?\.ytimg\.com\/(?:vi|vi_webp)\/[^/]+\/)(default|hqdefault|mqdefault|sddefault|hq720|hq[123]|oardefault|sardefault|oar[123]|maxresdefault|maxres[123])(_custom_[0-9]+)?\.(jpg|webp)/;

    /**
     * The file to show for a cover/frame name, given the chosen option
     * ('hq1'..'hq3' or 'hqdefault' for "do not modify"). Shorts use portrait oarN frames,
     * large covers maxresN.
     */
    function replacementName(name, newImage) {
        let kind = 'hq';
        if (/^(oar|sar)/.test(name)) {
            kind = 'oar'; // Shorts, portrait
        } else if (/^maxres/.test(name)) {
            kind = 'maxres'; // 1280x720
        }
        return kind + (newImage === 'hqdefault' ? 'default' : newImage.slice(2));
    }

    /** Swaps the thumbnail file inside `text` (a URL or style attribute), keeping its extension. */
    function swapThumbnailFile(text, newImage) {
        return text.replace(THUMBNAIL, function (match, prefix, name, custom, extension) {
            return prefix + replacementName(name, newImage) + '.' + extension;
        });
    }

    /*
     * Some videos have no auto-generated frames (yet), e.g. premieres and brand-new uploads.
     * For a missing frame, i.ytimg.com answers 404 with a 120x90 grey placeholder image
     * (so a `load` event, not `error`); some browsers block it instead (`error`).
     * In both cases show the original cover instead of a grey tile. The `cbr_original`
     * marker makes background.js skip the redirect for it, and stops this from looping.
     * Load/error events don't bubble, hence the capture phase.
     */
    const FALLBACK_MARKER = 'cbr_original';

    function fallBackToOriginal(img) {
        const src = img.src;
        if (!THUMBNAIL.test(src) || src.includes(FALLBACK_MARKER)) {
            return;
        }
        // An image rewritten on the page (after switching settings) points at a frame
        // itself; go back to the cover. Otherwise src is still the cover (redirects
        // don't change it), which is loaded again without the redirect.
        const url = /\/(hq|oar|maxres)[123]\.(jpg|webp)/.test(src) ? swapThumbnailFile(src, 'hqdefault') : src;
        img.src = url + (url.includes('?') ? '&' : '?') + FALLBACK_MARKER;
    }

    function isMissingFrame(img) {
        return img.complete && (img.naturalWidth === 0 || (img.naturalWidth === 120 && img.naturalHeight === 90));
    }

    function onImageLoadedOrFailed(event) {
        if (event.target instanceof HTMLImageElement && isMissingFrame(event.target)) {
            fallBackToOriginal(event.target);
        }
    }

    document.addEventListener('load', onImageLoadedOrFailed, true);
    document.addEventListener('error', onImageLoadedOrFailed, true);

    // Images that already finished before this script was injected.
    for (const img of document.images) {
        if (isMissingFrame(img)) {
            fallBackToOriginal(img);
        }
    }

    // Called when the user changes the preferred image in the popup: images already on
    // screen were fetched before the new redirect rules, so their URLs are rewritten here.
    function updateThumbnails(newImage) {
        let imgElements = document.getElementsByTagName('img');

        for (let i = 0; i < imgElements.length; i++) {
            // Live streams (`v=` in the URL) have no frames, see background.js.
            if (THUMBNAIL.test(imgElements[i].src) && !/[?&]v=/.test(imgElements[i].src)) {

                let url = swapThumbnailFile(imgElements[i].src, newImage);

                // Forces a new request (and thus the redirect) instead of the cached image.
                if (!url.match('.*stringtokillcache')) {
                    url += (url.includes('?') ? '&' : '?') + 'stringtokillcache'
                }

                imgElements[i].src = url;
            }
        }

        let backgroundImgElements = document.querySelectorAll('.ytp-videowall-still-image, .iv-card-image, .ytp-ce-covering-image');

        for (let i = 0; i < backgroundImgElements.length; i++) {
            let styleAttribute = backgroundImgElements[i].getAttribute('style');

            if (styleAttribute && THUMBNAIL.test(styleAttribute) && !/[?&]v=/.test(styleAttribute)) {

                let newStyleAttribute = swapThumbnailFile(styleAttribute, newImage);

                if (!newStyleAttribute.match('.*stringtokillcache.*')) {
                    // messes up existing query parameters that might be there, but that's ok.
                    newStyleAttribute = newStyleAttribute.replace(/"\);$/, '?stringtokillcache");')
                }

                backgroundImgElements[i].style = newStyleAttribute;
            }
        }
    }
}
