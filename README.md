# forgesworn.dev

Source for the [forgesworn.dev](https://forgesworn.dev) organisation landing page.

ForgeSworn is an open-source workshop: apps people can use today and libraries
developers can build with, on Nostr, Lightning and plain cryptography. The public
project set covers machine-payable APIs and Lightning bearer notes, deterministic
Nostr identities and hardware signers, encrypted access control and family
wardship, privacy-preserving trust, spoken verification, content-addressed
storage, video rooms and live streams over Nostr, spatial coordination, AI-agent
tooling, cryptographic primitives, protocol work, and hardened release
infrastructure.

## Public Repo Catalogue

The landing page is generated from `forgesworn-repos.json`. The canonical copy
lives in [forgesworn/.github](https://github.com/forgesworn/.github) — this repo
holds no tracked copy. CI fetches it at deploy time; locally, run `npm run sync`
to pull it before building. The catalogue excludes org/profile plumbing and
upstream forks.

A weekly CI job (`catalogue-drift.yml`) diffs the canonical catalogue against
the live GitHub org and fails if a public repo is missing from it, so the
catalogue cannot rot silently. Run it locally with `npm run check:drift`.

Current focus areas:

- Payments / L402
- Identity / Access
- Storage / Data
- Live / Real-time
- Spatial / Meeting
- AI Agents
- Trust / Privacy
- Cryptographic Primitives
- Compliance
- Protocol / Standards
- Tooling / Demos

Presentation for each area (accent colour, entry-point repo, plain-English
headline, website/demo/docs links) lives in `scripts/build-site.mjs`, not in the
JSON. A category the JSON has but the script does not know is still rendered,
after the known ones, with sensible fallbacks.

## Use Cases

The use-cases page (`/use-cases.html`) is generated from
[forgesworn-use-cases.json](forgesworn-use-cases.json) — 32 end-to-end
workflows that compose the catalogue libraries, each with a persona, the
step-by-step flow, and the building blocks it uses. Stack links are resolved
against `forgesworn-repos.json` at build time, so each block links back to its
repo. Add or edit workflows in the JSON; no template changes needed. The workflow
count in the page title, meta tags and hero is filled in at build time.

## First visit

The homepage in `site/home-template.html` features a hand-picked selection
of projects. Set each card’s `data-project` to the catalogue name. Its text
and `data-terms` feed local search alongside the generated catalogue rows.
The QR encoder and the call-check exercise run entirely in the browser.
The detailed reference is generated from `site/guide-template.html` and
published at /guide.html. Keep existing anchors and listening links working
when moving sections. The player is served at /live-media.html.

## Development

```sh
npm run sync    # fetch the canonical forgesworn-repos.json
npm run build   # generates site/index.html, site/guide.html and site/use-cases.html
npm test
node test/home-browser.mjs  # with Playwright Chromium installed, add --live to check production
```

All three pages are generated output (gitignored) and are rebuilt in CI on deploy.
Tests run serially because their real child-process fixtures have bounded
startup and ownership windows. All cases, assertions and deadlines are retained.

## Licence

MIT for the code. See [LICENSE](LICENSE).  Owner-licensed demonstration media
has its own permission notice and is not relicensed under MIT.

## Media comparison

[Join the 4K listening room](https://forgesworn.dev/live-media.html) and watch actual visitor
connections and media traffic.  Play & join contributes verified video while
the mix plays; pause stops sharing. Direct peers and HTTPS playback are
available. Automatic short-lived Spry TLS access awaits a separately operated
public relay; the paired private node does not issue public visitor credentials.
The [showcase guide](docs/media-showcase.md)
records its integrity model and resource limits.  Run the
[local comparison](docs/media-lab.md) with the same recording through native
Sapflow and MediaMTX.  Optional RelaySwarm delivery compares Spry and coturn
with real UDP/TCP TURN paths.  Process readings belong to the local runner;
public playback and recorded comparisons are labelled separately.
