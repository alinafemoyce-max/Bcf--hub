# WoodmillFlow change log

## Phase 1: foundation (15 December 2026)

Decisions recorded:

- The Next.js app is the primary codebase.
- The hosted claude.ai page is frozen as a fallback.
- External hosting is optional and subject to Sunseeker IT approval.

Changes:

- **Security:** upgraded Next.js from 16.4.0 to 16.4.6, which clears published critical and high advisories affecting 16.0.0–16.4.4. Also upgraded `eslint-config-next` to 16.4.6 and applied the non-breaking `npm audit fix` (fast-uri). `npm audit` now reports 0 vulnerabilities, including development tools.
- **Hosting compatibility (Neon):** connection strings are now normalised before use. Neon's standard string ends in `channel_binding=require`, which the database driver forwarded to the server as a setting, so it failed with `unrecognized configuration parameter "channel_binding"`. Client-only libpq options are now removed, and `sslmode` is kept. A unit test and a real-PostgreSQL integration test cover this. The full end-to-end suite also passes using a Neon-style connection string.
- **Tooling:** Playwright upgraded to 1.63.0 to match the browser installed in the development environment. ESLint no longer lints the bundled third-party QR library (65 warnings removed). Added `npm run test:hosted` for the hosted page's browser test.
- **Hosted page (frozen; safety fix only):** records tagged `excluded` are never displayed and cannot be removed by **Reset demo orders**.
- **Data protection:** four non-demo orders in the hosted page's database were reviewed. Their contents are not reproduced here. They were tagged `excluded` with a reason and a timestamp. Nothing was deleted, and the original fields were verified unchanged.
- **Documentation:** the README states that hosting is optional and needs IT approval, and covers Neon pooled connection strings. The hosted README records the freeze and the exclusion.
