if (typeof window.styleElement === 'undefined') { // shitty way to detect if script was already injected, todo: find a better way to do this.
    window.styleElement = null;

    // Fallback for browsers where the declarativeNetRequest redirect rule is
    // not applied (e.g. WebKit-based browsers such as Safari, which drop
    // redirect rules using regexSubstitution). There the toggle-triggered
    // sweep below is the only thing that ever rewrites thumbnails, so
    // scrolling YouTube back to clickbait until the next toggle. Remember
    // the chosen thumbnail so continuously loaded images can be rewritten.
    window.__cbPreferredThumb = 'hq1';

    // <executed_on_content_script_loaded>
    chrome.storage.sync.get(['video_title_format', 'preferred_thumbnail_file'], function (res) {
        res = res || {};
        if (res.preferred_thumbnail_file !== undefined) {
            window.__cbPreferredThumb = res.preferred_thumbnail_file;
        }
        // only running something for the css change, as the webRequest listeners should be live now.
        if (res.video_title_format !== 'default') {
            updateCSS(res.video_title_format);
        }
        // The redirect rule may be unavailable, so sweep once now and watch
        // for images YouTube lazy-loads while scrolling.
        updateThumbnails(window.__cbPreferredThumb);
        startObserver();
    });
    // </executed_on_content_script_loaded>

    chrome.runtime.onMessage.addListener(function (message) {
        Object.keys(message).forEach(function (change) {
            switch (change) {
                case 'preferred_thumbnail_file':
                    window.__cbPreferredThumb =
                        message[change].newValue === undefined ? 'hq1' : message[change].newValue;
                    updateThumbnails(window.__cbPreferredThumb);
                    break;
                case 'video_title_format':
                    updateCSS(message[change].newValue);
                    break;
            }
        })
    });

    // Rewrite one thumbnail URL, or return null when there is nothing to do
    // (not a thumbnail, or already rewritten). Returning null instead of
    // assigning an identical URL keeps the MutationObserver below from
    // looping on its own writes.
    function rewriteThumbUrl(url, newImage) {
        if (typeof url !== 'string' || url.indexOf('stringtokillcache') !== -1) {
            return null;
        }
        if (!url.match('https://i9?.ytimg.com/(vi|vi_webp)/.*/(hq1|hq2|hq3|hqdefault|mqdefault|hq720)(_custom_[0-9]+)?.jpg?.*')) {
            return null;
        }
        let rewritten = url.replace(/(hq1|hq2|hq3|hqdefault|mqdefault|hq720)(_custom_[0-9]+)?.jpg/, `${newImage}.jpg`);
        if (rewritten === url) {
            return null;
        }
        return rewritten + '?stringtokillcache';
    }

    // Keep rewriting thumbnails YouTube adds while scrolling (its SPA
    // navigation never re-runs this content script). Sweeps are debounced
    // and each write is a no-op when already applied, so this settles
    // instead of looping.
    function startObserver() {
        if (window.__cbObserver || typeof MutationObserver === 'undefined') {
            return;
        }
        let pending = false;
        function schedule() {
            if (pending) {
                return;
            }
            pending = true;
            setTimeout(function () {
                pending = false;
                try {
                    updateThumbnails(window.__cbPreferredThumb);
                } catch (e) {}
            }, 200);
        }
        window.__cbObserver = new MutationObserver(function (mutations) {
            for (let i = 0; i < mutations.length; i++) {
                if (mutations[i].type === 'childList' && mutations[i].addedNodes.length) {
                    schedule();
                    return;
                }
                if (mutations[i].type === 'attributes') {
                    schedule();
                    return;
                }
            }
        });
        let root = document.documentElement || document;
        window.__cbObserver.observe(root, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['src', 'srcset']
        });
    }

    function updateCSS(option) {

        let appendingElement = false;

        if (window.styleElement === null) {
            appendingElement = true;
            window.styleElement = document.createElement('style');
        }

        switch (option) {
            case 'lowercase':
                //language=CSS
                window.styleElement.innerHTML = `
                #video-title,
                .ytp-videowall-still-info-title,
                .large-media-item-metadata > a > h3 > span,
                .media-item-metadata > a > h3 > span,
                .compact-media-item-headline > span {
                    text-transform: lowercase;
                }
            `;
                break;
            case 'capitalize_first_letter':
                //language=CSS
                window.styleElement.innerHTML = `
                #video-title,
                .ytp-videowall-still-info-title,
                .large-media-item-metadata > a > h3 > span,
                .media-item-metadata > a > h3 > span,
                .compact-media-item-headline > span {
                    text-transform: lowercase;
                    display: block !important;
                }

                #video-title::first-letter,
                .ytp-videowall-still-info-title::first-letter,
                .large-media-item-metadata > a > h3 > span::first-letter,
                .media-item-metadata > a > h3 > span::first-letter,
                .compact-media-item-headline > span::first-letter {
                    text-transform: uppercase;
                }
            `;
                break;
            case 'capitalise_words':
                //language=CSS
                window.styleElement.innerHTML = `
                #video-title,
                .ytp-videowall-still-info-title,
                .large-media-item-metadata > a > h3 > span,
                .media-item-metadata > a > h3 > span,
                .compact-media-item-headline > span {
                    text-transform: lowercase;
                    display: block !important;
                }

                #video-title::first-line,
                .ytp-videowall-still-info-title::first-line,
                .large-media-item-metadata > a > h3 > span::first-line,
                .media-item-metadata > a > h3 > span::first-line,
                .compact-media-item-headline > span::first-line {
                    text-transform: capitalize;
                }
            `;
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

    function updateThumbnails(newImage) {
        let imgElements = document.getElementsByTagName('img');

        for (let i = 0; i < imgElements.length; i++) {
            // Only assign when changed, so the observer does not
            // re-trigger on its own writes.
            let rewrittenSrc = rewriteThumbUrl(imgElements[i].src, newImage);
            if (rewrittenSrc !== null) {
                imgElements[i].src = rewrittenSrc;
            }

            // YouTube also serves thumbnails via srcset, which the original
            // sweep missed on scroll-loaded items.
            let srcset = imgElements[i].getAttribute('srcset');
            if (srcset) {
                let rewrittenSrcset = srcset.split(',').map(function (part) {
                    let pieces = part.trim().split(/\s+/);
                    let rewritten = rewriteThumbUrl(pieces[0], newImage);
                    if (rewritten !== null) {
                        pieces[0] = rewritten;
                        return pieces.join(' ');
                    }
                    return part;
                }).join(', ');
                if (rewrittenSrcset !== srcset) {
                    imgElements[i].setAttribute('srcset', rewrittenSrcset);
                }
            }
        }

        let backgroundImgElements = document.querySelectorAll('.ytp-videowall-still-image, .iv-card-image');

        for (let i = 0; i < backgroundImgElements.length; i++) {
            let styleAttribute = backgroundImgElements[i].getAttribute('style');

            if (styleAttribute.match('.*https://i9?.ytimg.com/(vi|vi_webp)/.*/(hq1|hq2|hq3|hqdefault|mqdefault|hq720)(_custom_[0-9]+)?.jpg?.*')) {

                let newStyleAttribute = styleAttribute.replace(/(hq1|hq2|hq3|hqdefault|mqdefault|hq720)(_custom_[0-9]+)?.jpg/, `${newImage}.jpg`);

                if (!newStyleAttribute.match('.*stringtokillcache.*')) {
                    // messes up existing query parameters that might be there, but that's ok.
                    newStyleAttribute = newStyleAttribute.replace(/"\);$/, '?stringtokillcache");')
                }

                backgroundImgElements[i].style = newStyleAttribute;
            }
        }
    }
}
