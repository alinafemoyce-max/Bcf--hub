# WoodmillFlow change log

## Phase 2: workflow, approvals, completion dates, permissions (15 December 2026)

Decisions recorded:

- the seven-stage workflow;
- Clarification Required becomes On Hold ("Awaiting information");
- Rejected becomes Cancelled ("Rejected by woodmill");
- urgent orders need the requester's own team leader or an authorised manager;
- standard orders stay first come, first served;
- 2 working days is a configurable demonstration default;
- shed, department, team, production line and boat number are separate configurable fields;
- the four excluded hosted-page orders are preserved.

Workflow and audit:

- Statuses are Submitted, Accepted, In Progress, Ready for Collection, Collected, On Hold and Cancelled.
- On Hold and Cancelled need a reason. On Hold resumes only to the status it was held from.
- Every status change, priority decision, date confirmation or change, and requester message is recorded with who, when and why. Internal comments and woodmill staff names stay hidden from the requester.

Urgent requests:

- An urgent request waits for approval and does not move the order ahead until approved.
- Approvers are team leaders or managers whose approval areas (sheds, departments, teams, or all areas) cover the order. Areas are stored as data and managed by an administrator.
- Approve, decline, or make an authorised exception (raise to Urgent, return to Standard), always with a justification.
- Self-approval is blocked in the service and by a database constraint.

Completion dates:

- The requested date and time is kept separate from the woodmill's confirmed date.
- The confirmed date is set on acceptance: the requested date, or a proposed standard turnaround. If it differs from the request, a reason is required.
- Later changes need a reason. They are recorded with from/to values and shown to the requester as a notice on the tracking page (in-app only).

Overdue and waiting time:

- An order is overdue once it is active and past its confirmed date and time. Whether On Hold orders count is configurable.
- Waiting time is shown separately.
- The rules (turnaround, end of shift, working days, non-working dates) are configurable by an administrator.

Permissions:

- Five roles: employee, operator, team leader, manager and administrator.
- Every action is checked on the server against the person's role and approval areas, read from the database. Several rules are also database constraints.
- Sign-in is simulated by a demo identity picker. It is clearly labelled, and `DEMO_MODE=false` switches it off.

Organisation structure:

- Sheds, departments, teams and production lines are configurable lists. Items are switched off, never deleted.
- The new fictional structure and demo identities: Alex Taylor (employee), Sam Morgan (operator), Jamie Clarke / Rowan Patel / Casey Lee (team leaders for a shed, a department and a team), Dana Whitfield (manager, several areas), Ellis Grant (manager, all areas), Robin Hale (administrator).

New screens:

- Approvals & Area Orders (team leaders and managers);
- Configuration (administrators);
- a reworked order panel: Accept & Confirm Date, Put On Hold / Resume, Cancel / Reject, Change Date;
- tracking-page notices for date changes and urgency decisions;
- a demo-identity table and a "what is real, what is simulated" panel.

Data:

- Versioned migration (v2) that upgrades existing databases in place, converting rather than deleting data. Tested on old-style data.

Fixes found while testing:

- The migration lifted the old status rule too late.
- Settings were double-encoded on real PostgreSQL (and would have been on Neon).
- Integration test files sharing one real database ran in parallel.
- The Demo Settings page widened beyond the screen on phones.
- **The phone-width test was too weak.** Phone emulation, like iPhone Safari, widens the page when content is too wide, so comparing with the widened width hid the problem. It now compares with the real screen width and also flags clipped content. Earlier phases' "no horizontal overflow" results used the weaker check.

Hosted page (frozen fallback):

- Status wording aligned with the main app: Pending becomes Submitted and Completed becomes Collected (labels only).
- Its phone-width test was corrected in the same way.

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
