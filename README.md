# ishansabane.github.io

Personal site for [Ishan Sabane](https://ishansabane.github.io/), rebuilt with **Astro + TypeScript**, Markdown/MDX content collections, and a scroll-linked three.js visual-SLAM background.

## Develop

```bash
npm install
npm run dev
npm run build
npm run preview
```

Static output lands in `dist/` (GitHub Pages user site, `base: /`).

## Add content

| Kind | Drop files in |
| --- | --- |
| Research | `src/content/research/` |
| Academic projects | `src/content/projects/` → `/academic-projects` |
| Personal projects | `src/content/personal-projects/` → `/personal-projects` |
| Work experience | `src/content/experience/` → `/work-experience` |
| TA / RA appointments | `src/content/appointments/` (on `/research`) |
| Blog | `src/content/blog/` (`draft: true` hides from the index) |
| Photography | `src/content/photography/` + images in `public/images/photography/` |
| Lab / personal | `src/content/lab/` |

Interactive demos belong in MDX as React islands (`client:load` / `client:idle`) so JS only loads on that page. See `src/components/InteractiveDemo.tsx` and the draft blog post.

The SLAM scene (`src/lib/slam/`) is a reusable module. Today it runs in `scroll` mode as the site background; the same controller accepts `keyboard` / `auto` for a future standalone page or iframe.

## Deploy (GitHub Pages)

Workflow: [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)

- **PRs:** build only (no deploy).
- **Push to `main`:** build + deploy via GitHub Actions → Pages.

### What you must switch in repo settings

This PR does **not** change Pages settings. When you are ready to cut over:

1. **Option A (recommended):** GitHub repo → **Settings → Pages → Build and deployment → Source: GitHub Actions**. Merge this branch to `main` so the workflow publishes `dist/`.
2. **Option B:** Keep deploying from the `gh-pages` branch (legacy CRA `npm run deploy`). You would need a separate job that pushes `dist/` to `gh-pages` — not configured here.

Custom domain later: add a `CNAME` file in `public/` (or set the domain in Pages settings). No custom domain is configured in this PR.

**Do not** push this feature branch to `gh-pages` or force-update the live site until you intentionally cut over.
