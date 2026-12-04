# Preview Walkthrough and UI Maintenance

The preview is a synthetic walkthrough that needs no accounts. Its guide reads validated server responses. A completed step shows preview progress only; it does not show real sign-in, authorization, owner signing or settlement. See [optional live testing](optional-live-testing.md) for real environments.

## Contents

- [Follow the Guide](#follow-the-guide)
- [Explore Further](#explore-further)
- [Code Map](#code-map)
- [Presentation Conventions](#presentation-conventions)
- [Workspace Flow and Sidebar](#workspace-flow-and-sidebar)
- [Notifications and Information Dialogs](#notifications-and-information-dialogs)
- [Guided Tour](#guided-tour)
- [Browser Tests](#browser-tests)

## Follow the Guide

1. Choose **Explore as Proposer**. Follow **Go to Proposal Form**, review the approved counterparty and enter an exact amount.
2. Prepare the proposal. The saved amount, destination, Safe, network and nonce form the review and cannot change.
3. **Continue as Owner One** and approve. The guide explains why one approval is not enough and why the same owner cannot count twice.
4. **Continue as Owner Two**, review and approve, then return to **Proposer** to submit.
5. Follow the outcome. Submission is separate from confirmation. Only a resolved outcome offers **Start Another Proposal**; old approvals never carry over.

## Explore Further

**Switch Demo Role** changes the fixture session without clearing saved records. It exists only in the preview and is not a sign-in integration. The current role is disabled in the picker. Escape or Close dismisses the dialog, restores focus and sends no request. A failed change stays visible in the picker.

**More Demo Roles** adds Vault Admin, the third owner, Viewer and another tenant. Admin's **Advanced Demo Controls** asks for confirmation before invalidating outstanding reviews. **Try Other Outcomes** offers failed and unknown submission results.

Amounts stay as decimal text and are never rounded through floating point. Inline guidance explains invalid or excessive precision; the server still checks amount, authority, balance and policy. Opaque IDs and digests are under **Technical Details**.

Pending means saved and waiting for an outcome. Unknown means unresolved, not failed or successful. Refresh the existing operation before repeating it. State is in memory and resets when the server restarts.

## Code Map

| File                                     | Responsibility                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `apps/web/src/app/journey.ts`            | Explains independent approvals and outcome states                                     |
| `apps/web/src/app/App.tsx`               | Puts an outstanding proposal first and keeps nonce invalidation behind confirmation   |
| `apps/web/src/app/demoRoles.ts`          | Purpose and order of fixture role cards; grants nothing                               |
| `apps/web/src/components/Experience.tsx` | Progress strip, continuation card, role picker, amount field, status help and dialogs |
| `apps/web/src/components/amount.ts`      | Amount display and input guidance without precision loss                              |
| `apps/web/src/components/DemoGuide.tsx`  | Sidebar guide: outcome, flow, current role, who does what and a key concept           |
| `apps/web/src/experience.css`            | Guide, dialog, role-card and status styles and the focus indicator                    |
| `apps/web/src/style.css`                 | Button palettes and base styles                                                       |

Base guidance on server state. A guide button may focus or prefill a form, change the preview role or request a read-only refresh. It must never prepare, approve, sign or submit on its own. Keep fixture controls out of any live sign-in path. This folder owns its components and styles.

## Presentation Conventions

Application-owned headings, buttons, dialog titles, disclosure controls, walkthrough steps and browser-tab titles use Title Case. Short words such as "a", "the", "as", "of" and "to" stay lower case inside a title; acronyms such as XKOVA and API stay upper case. Descriptions use sentence case. User-entered text, amounts, addresses and identifiers keep their original casing.

`style.css` gives every button variant a full palette (`--button-bg`, `--button-hover-bg`, `--button-active-bg`, `--button-color`, `--button-border`) with readable text in every state. Disabled controls use a neutral surface and a not-allowed cursor; hover and pressed styles apply only to enabled buttons. Destructive confirmations are red, unresolved and review states amber, and confirmed states green, always with text and symbols as well.

## Workspace Flow and Sidebar

Progress sits above the workspace and contains no buttons. The single **Continue the Demo** card follows the forms, saved records and review. A role change moves focus to the new workspace heading.

The sidebar guide opens by default on desktop and collapses at 850px or narrower, where **About This Demo** opens it from the keyboard. It explains the demo and grants nothing.

## Notifications and Information Dialogs

`apps/web/src/components/Notifications.tsx` wraps Sonner 2.0.8 (exact pin) in the app's notification API.

- Role changes, refreshes, navigation and record selection stay quiet. Requests show one keyed progress and outcome notice; progress appears only after 600ms.
- Errors stay until dismissed. Success and information messages close after 4.5 seconds of display, pausing on hover and focus. Up to three notices show at once, and repeated errors are merged.
- Notices sit at the bottom right and fit narrow screens. Inside a native dialog they move into the dialog's top layer without covering its heading or close control.
- Errors offer **View Details** with recovery guidance and an optional support request ID in a read-only dialog. Escape or Close returns focus to the details control.
- Field guidance stays inline. A notice never retries a request, grants access or treats an acknowledgment as settlement. Never pass tokens, cookies, provider proofs, raw responses or stack traces to it.

Sonner's published stylesheet is bundled as a same-origin CSS file. `apps/web/build/sonner-styles.ts` removes only Sonner's own injected-stylesheet call, so the Content Security Policy needs no `unsafe-inline`; an unexpected module layout fails the build. After a Sonner upgrade, recheck CSS and CSP, dialogs on desktop and mobile, focus, merging and expiry.

## Guided Tour

**Start Guided Tour** appears on the welcome page and below the workspace. It uses TourKit React 0.2.0 (exact pin) with a local card and the starter's colors, and starts from the current saved state without resetting anything.

- **Next** and **Back** move through explanations. **Try This Step** closes the overlay and focuses the real control; you then perform the action. A validated state change opens the next chapter, including role handoffs.
- **Pause Tour**, Escape and **End Tour** are always available. **Resume Guided Tour** reopens the current task. Reloading ends the tour but keeps saved records.
- No tour control signs in, approves, funds, submits, retries or grants permission. **Finish Guided Tour** ends the presentation only.
- A missing target stops the tour with an error notice. The card fits 390px screens, respects reduced motion and is clamped to the viewport. Tour state is held in memory only, with no analytics, recording or external requests.

| File                                   | Responsibility                                                |
| -------------------------------------- | ------------------------------------------------------------- |
| `apps/web/src/app/tour.ts`             | Chapters, copy and targets derived from safe state            |
| `apps/web/src/components/DemoTour.tsx` | TourKit provider, card, lifecycle, launcher and focus handoff |
| `apps/web/src/tour.css`                | Card and launcher styles                                      |

## Browser Tests

```sh
npm run build
E2E_PORT=4445 npm run test:e2e
```

The default test port is 3445. The override starts a separate server with fresh fixtures, so a running preview can stay on 3445. The guided-tour project uses its own server on `E2E_PORT + 100` (4545 in this example), or `E2E_TOUR_PORT`. Occupied ports fail the run.

| Test file                        | Coverage                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `tests/e2e/preview.spec.ts`      | Main journey, quorum, submission, confirmation, viewer permissions, logout, narrow layout, request isolation |
| `tests/e2e/experience.spec.ts`   | Owner handoff, repeated-owner control, missing-approval explanation, invalidation and focus restoration      |
| `tests/e2e/presentation.spec.ts` | Text contrast 4.5:1, field borders 3:1, hover and pressed states, focus outlines, reduced motion, sidebar    |
| `tests/e2e/feedback.spec.ts`     | Persistent errors, details dialog, dismissal, no retry, 390px failure inside the role picker                 |
| `tests/e2e/tour.spec.ts`         | Opt-in, keyboard, mobile, missing target and a full guided journey with no tour-driven requests              |
| `tests/e2e/workforce.spec.ts`    | Workforce UI with every request intercepted, labeled synthetic                                               |

Screenshots go to the ignored `test-results/` folder. These checks run in bundled headless Chromium with axe. They do not cover every browser, assistive technology, wallet prompt, device or live provider.
