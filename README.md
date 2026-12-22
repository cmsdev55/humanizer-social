# Humanizer Editor – social posting

Daily posting for [humanizereditor.com](https://humanizereditor.com): 3 reels and 27 image posts, one per day from 23 Dec 2026 to 21 Jan 2027.

- `schedule.json` – date, file and a caption per platform (Instagram, Facebook, X, LinkedIn, YouTube Shorts).
- `media/` – the posts (1080×1350) and reels (1080×1920).
- `scripts/post.mjs` – posts today's item to Facebook, Instagram and X when their secrets are set, then opens an issue (an email to the owner) with copy-paste captions for every platform it could not post to.
- `.github/workflows/daily-post.yml` – runs every day at 14:00 UTC; can also be run by hand from the Actions tab (with a date and a dry-run switch).

## Secrets (Settings → Secrets and variables → Actions)

| Secret | What |
|---|---|
| `FB_PAGE_ID` | Facebook Page id |
| `FB_PAGE_TOKEN` | long-lived Page access token (pages_manage_posts, instagram_content_publish) |
| `IG_USER_ID` | Instagram professional account id linked to the Page |
| `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_SECRET` | X API user-context keys (optional) |

Media is served from GitHub Pages so Meta can fetch it. To add more days, append to `schedule.json` and drop the file in `media/`.
