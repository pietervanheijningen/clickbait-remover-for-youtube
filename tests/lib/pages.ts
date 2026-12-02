// The YouTube pages every suite runs against. Add new page types here:
// each entry automatically gets thumbnail (load + scroll) and title tests.
import type { Platform } from './extension';

export type YouTubePage = {
    name: string;
    path: string;
    platforms: Platform[];
    /** Only shows videos when logged in (needs auth/cookies.txt). */
    login?: boolean;
    /** Has infinite scroll / lazy loading worth testing. */
    scroll?: boolean;
    /** Video ids whose thumbnails are allowed to stay (e.g. the player poster of the video being watched). */
    ignoreVideoIds?: string[];
    /** Minimum thumbnails we expect on first load. */
    minThumbnails?: number;
    /** Page shows video titles. */
    titles?: boolean;
    notes?: string;
};

const BOTH: Platform[] = ['desktop', 'mobile'];
const WATCH_ID = 'dQw4w9WgXcQ';

export const PAGES: YouTubePage[] = [
    { name: 'home', path: '/', platforms: BOTH, login: true, scroll: true, titles: true, notes: 'empty when logged out' },
    { name: 'search', path: '/results?search_query=minecraft', platforms: BOTH, scroll: true, titles: true, notes: 'videos, shorts shelf, watch card' },
    { name: 'search live', path: '/results?search_query=live&sp=EgJAAQ%253D%253D', platforms: BOTH, scroll: true, titles: true, notes: 'livestream thumbnails (#75)' },
    { name: 'watch page related', path: `/watch?v=${WATCH_ID}`, platforms: BOTH, scroll: true, titles: true, ignoreVideoIds: [WATCH_ID] },
    { name: 'watch page mix playlist', path: `/watch?v=${WATCH_ID}&list=RD${WATCH_ID}`, platforms: ['desktop'], titles: true, ignoreVideoIds: [WATCH_ID], notes: 'playlist panel' },
    { name: 'channel videos (A/B tested thumbnails)', path: '/@MrBeast/videos', platforms: BOTH, scroll: true, titles: true, notes: '_custom_N thumbnails (#68), vi_webp on mobile (#76)' },
    { name: 'channel home', path: '/@MrBeast', platforms: BOTH, titles: true },
    { name: 'channel shorts', path: '/@MrBeast/shorts', platforms: BOTH, scroll: true, notes: 'oardefault / sardefault' },
    { name: 'channel streams', path: '/@NASA/streams', platforms: BOTH, scroll: true, titles: true, notes: 'live + past streams' },
    { name: 'channel playlists', path: '/@NASA/playlists', platforms: BOTH, notes: 'playlist covers' },
    { name: 'subscriptions', path: '/feed/subscriptions', platforms: BOTH, login: true, scroll: true, titles: true },
    { name: 'subscriptions shorts', path: '/feed/subscriptions/shorts', platforms: BOTH, login: true, scroll: true, notes: 'Shorts whose cover is oar2 (no oardefault exists)' },
    { name: 'history', path: '/feed/history', platforms: ['desktop'], login: true, scroll: true, titles: true },
    { name: 'you', path: '/feed/you', platforms: ['desktop'], login: true, notes: 'watch later / playlists shelves (m.youtube.com shows no videos here)' },
];
