<p align="center">
  <img src="docs/images/banner.png" alt="Dashboard OS — an AI marketing dashboard for SEO, AEO and GEO" width="100%">
</p>

<p align="center">
  <img alt="Node 22" src="https://img.shields.io/badge/Node-22.x-14213D?logo=nodedotjs&logoColor=white">
  <img alt="Vercel Functions" src="https://img.shields.io/badge/Vercel-Serverless%20Functions-14213D?logo=vercel&logoColor=white">
  <img alt="GA4 and Search Console" src="https://img.shields.io/badge/Google-GA4%20%C2%B7%20Search%20Console-C2532B?logo=google&logoColor=white">
  <img alt="Claude" src="https://img.shields.io/badge/AI-Claude%20%C2%B7%20OpenRouter-C2532B?logo=anthropic&logoColor=white">
  <img alt="Private" src="https://img.shields.io/badge/license-private-5B6478">
</p>

# Dashboard OS

Dashboard OS (formerly *SEO OS*) is an AI-powered marketing dashboard. It brings Google Analytics 4, Search Console, Semrush, DataForSEO, Microsoft Clarity and PageSpeed data for every client property into one workspace. Its AI assistant can change the view, pull data, build reports from a plain-language request and propose next actions. A person approves anything that spends money or creates work.

It is part of the **Marketing Automation OS**, alongside [PPC Tracker](https://github.com/BrunoRajAI/ppc-tracker).

---

## Features

| Area | What it does |
|---|---|
| **Performance dashboards** | GA4 and Search Console data per property, with date ranges, comparison periods, filters, charts and exports. |
| **Prompt-built reports** | Describe a report in plain language. The app turns the request into a validated spec, fetches every row it needs and calculates in code. It labels anything partial or estimated, and exports to HTML, CSV and Excel. |
| **AI assistant** | A chat assistant that uses tools: it changes the view, queries GA4, Search Console and Clarity, runs URL Inspection and PageSpeed, and proposes tasks. |
| **Opportunities & Actions** | Finds SEO tasks and drafts copy. Each one waits for human approval. |
| **Competitor analysis** | Compares live competitor pages, checks AEO and GEO signals, and writes a plan. |
| **AI visibility monitor** | Measures how often AI answer engines mention and cite each site: mention rate, citation rate and cited-source share, with 95% ranges. |
| **Microsoft Clarity** | Behaviour KPIs, frustration signals, data heatmaps and daily snapshots that extend Clarity's 3-day window. |
| **SEO data** | Rankings, keywords, competitors, SERP and backlink data from Semrush and DataForSEO. |
| **Multi-client access** | Each client sees only its own sites and features, enforced on the server. |
| **AI gateway** | One server-side gateway picks the model, applies roles and budgets, asks for approval and records usage. |

## Architecture

<p align="center">
  <img src="docs/images/architecture.png" alt="Dashboard OS architecture: browser, Vercel static app and serverless functions, Google OAuth, Semrush, DataForSEO, Microsoft Clarity, PageSpeed, Claude and OpenRouter, Vercel Blob" width="100%">
</p>

**Design principles**

- Claude reasons and decides. Deterministic code does the calculations, validation and data access.
- One validated query and calculation path serves every data request, however it is worded.
- Nothing is truncated silently: large tables are fetched in chunks and labelled when incomplete.
- A person approves anything that spends money or creates work. Nothing is ever published to a website.

## Project structure

```text
api/                  Vercel serverless functions
  google/             OAuth login, callback, properties, GA4/GSC data
  ai.js               AI assistant, drafts and competitor analysis
  ai-monitor.js       AI visibility monitor
  rspec.js            Turns report requests into validated specs
  semrush.js          Semrush API / MCP proxy
  dataforseo.js       DataForSEO proxy
  clarity.js          Microsoft Clarity Data Export
  settings.js         Per-property settings
  health.js           Public health check (booleans only)
  _rcore.js           Shared report core (single source of truth)
  _report.js, _gx.js  Report planning and data fetching
  _router.js          AI gateway: models, roles, budgets, approvals
  _lib.js, _google.js, _llm.js, _audit.js  Shared server helpers
public/               Static front end (index.html + feature modules)
  a/                  Bundled report modules and data
scripts/build.js      Build checks: keeps the browser copy of the report core in sync
vercel.json           Output folder, function limits and security headers
```

## Getting started

**Requirements:** Node.js 22 and a Vercel project with a Blob store.

```bash
npm install
npx vercel dev       # runs the static app and api/ functions locally
```

`npm run build` runs `scripts/build.js`. It generates `public/rcore.js` from `api/_rcore.js` and fails the build if the report modules disagree on their mapping version.

### Configuration

All configuration, including credentials, is set in the Vercel project settings (**Project → Settings → Environment Variables**). No keys, secrets or credentials are stored in this repository.

## Deployment

Deploy to Vercel. `vercel.json` serves `public/` as the static site, gives each function in `api/` up to 60 seconds, and sends security headers: `nosniff`, `X-Frame-Options: DENY`, a Content-Security-Policy and `noindex`.

After deploying, add the deployment's `/api/google/callback` URL as an authorised redirect URI in Google Cloud Console.

## Notes

- This repository was created from the production Vercel deployment. Files that were not part of that deployment, such as tests, `src/evreport-main.js` and the lockfile, are not included.
- Internal identifiers keep the old `seo-os` / `seoos_` prefix on purpose, so existing sessions and saved settings keep working.

---

<sub>Marketing Automation OS · Private and internal: not for redistribution.</sub>
