# Gillbert 🎣

Our crew's fishing record book: log catches, keep score on the ice, browse the history, and ask an AI-powered fishing companion anything about the books.

Gillbert started as a single n8n chat window and a Raspberry Pi, and has slowly grown into a full self-hosted app for a small group of buddies (~8 anglers) to keep score, settle debates, and never lose track of who caught what, where, how big, and on which tip-up.

## What it does

- **Log a catch by chatting.** Describe your catch in plain English ("caught a 14in bass on Pine Lake this morning, on KW 24-02 with a sucker") and Catch Chat captures the details and logs it for you. A manual form exists too, mainly for historical entries.
- **Ask Gillbert anything.** A separate chat that knows the entire record book: the full catch history, records, and which tip-ups and baits are producing. Each chat points to the other when a question belongs there.
- **Outings.** One lake on one day: tap "Heading out?", log missed flags in one tap, and the crew's score reads like we talk ("3 🐟 on 5" flags). Who was out, shack up / lines in / last line out, the day in order, the catches' photos, and a logbook for the stories.
- **Gear.** Every tip-up in the crew, what's rigged on it (line, leader, hook, beads, flash, with a photo of the setup), its full history, and Gear Stats: which tip-ups, baits and setups are putting fish on the ice.
- **Browse & search** the catch log, filter by angler / species / lake / group, and view every photo and video attached to a catch.
- **Fish of Fame.** Leaderboards for biggest catches, per-species records, and top anglers, for all time, this season or last season.
- **Photos & videos just work.** Upload straight from your phone; Apple's HEIC/MOV formats are converted automatically so everyone can view them, with thumbnails for fast pages.
- **A buzz for every catch.** Optional phone notifications when someone logs a fish, a "Remember when?" throwback on the home page, and a look that changes with the season (hard water and open water).
- **On your phone like an app.** Add Gillbert to your home screen and it opens full screen with its own icon; "Gillbert on your phone" in the shack shows the steps for your phone.
- **Attribution, done lightly.** Catches, media and gear remember who logged them. Anglers can edit their own catches until a catch is marked verified.
- **Admin mode** hidden in plain sight, for the handful of destructive or tidy-up actions: editing, deleting and verifying catches, media housekeeping, gear tags, and reading past Catch Chat and Ask Gillbert conversations (Chat History).

## How it's built

Deliberately simple: no framework, no bundler. Just HTML, CSS, and vanilla JS, one self-contained page per feature. The only build step is a small script that stamps the version and commit into the deployed site, and on every copy but the live site swaps in the "Gillbert Dev" home-screen name and icon.

- **Frontend**: static pages hosted on Cloudflare Pages
- **Backend**: n8n workflows, self-hosted, with a separate Staging server for testing changes before they go live
- **AI**: Claude (Anthropic), doing the conversational catch-logging and the "ask about the records" chat
- **Database**: self-hosted PostgreSQL; most saves go through database functions that check the request
- **Media**: Azure Blob Storage, with time-limited access links
- **Auth**: Cloudflare Zero Trust: only invited anglers get in
- **Tests**: Playwright, in layers: read-only page tests with made-up data, plus opt-in tests that write to Staging and clean up after themselves

## What's where

- `src/`: the site (one HTML page per feature, shared assets in `src/assets/`)
- `scripts/`: database tables, views and feature scripts (`scripts/gear/`, `scripts/outings/`, ...)
- `tools/n8n-migration/`: scripts that build and deploy the n8n workflows
- `tests/`: the Playwright suites (`read/`, `write/`, `delete/`, `visual/`) and the Staging cleanup
- `docs/plans/`: design notes for the bigger features

## Why

Because a group text thread is a terrible way to remember who actually caught the biggest fish of the season, and because building your buddies a slightly-too-elaborate fishing app is a pretty fun way to spend some evenings.
