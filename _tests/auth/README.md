# YouTube login (optional)

Some pages (home feed, subscriptions, history, "You") only show videos when logged in.
Those tests are **skipped** unless you provide login cookies here.

1. Use a throwaway Google account if you can. These cookies give full access to the account.
2. Log in to youtube.com in your normal browser.
3. Export the cookies for `youtube.com` in Netscape `cookies.txt` format, for example with the
   "Get cookies.txt LOCALLY" extension, or with yt-dlp:
   `yt-dlp --cookies-from-browser chrome --cookies cookies.txt --skip-download https://www.youtube.com`
4. Save the file as `_tests/auth/cookies.txt`.

Everything in this folder except this README is gitignored and never copied into the Docker image;
`run.sh` mounts it read-only at test time.

By default only the login-only pages use the cookies. Run with `LOGIN_EVERYWHERE=1 ./run.sh` to run
every page logged in.

Cookies expire or get revoked by Google (for example after logging out in the browser). If the
login tests start showing an empty feed, export them again.
