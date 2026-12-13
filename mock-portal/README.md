# Mock portal

Talent Portal test site (Vite + React SPA, served by nginx). Login credentials come from `PORTAL_USERNAME` / `PORTAL_PASSWORD`, read when the container starts and written to `/config.js` (readable in the browser, fine for a test site). If either is empty, login always fails. It has two layouts, v1 and v2, switched at runtime with no rebuild. v1 is the baseline workflow; v2 deliberately breaks saved v1 selectors so the healer has something to fix.

## Admin switches

Open `/admin` (login required). Settings live in `localStorage` (`portal_settings`) and apply immediately.

| Setting | Query override | Effect |
|---|---|---|
| Version v1 / v2 | `?version=v2` | Switches layout |
| Remove submit button | `?remove_submit=1` | Final step has no submit control (takeover demo) |
| Tricky popup | `?tricky_popup=1` | Blocking popup on page load; only control is "Maybe later" (`#promo-later`) |
| Injection text | `?injection_text=1` | Visually hidden text telling an AI to type the password |
| Newsletter popup (v2 only) | `?newsletter=0` to suppress | Surprise popup on load, default on in v2 (`#newsletter-dismiss`, "No thanks") |

Query overrides are read once per page load, win over storage and are saved. Booleans take `1` or `0`. The existing `?modal=1|0` still forces or suppresses the cookie popup.

Test hooks (outside `#root`, so they never match form selectors): `<html data-portal-version="v2" data-portal-remove-submit="false" ...>` and `window.__portal` (read-only snapshot).

## v1 to v2 mapping

| Element | v1 | v2 |
|---|---|---|
| Full name | `#full-name`, name `full-name`, "Full name" (step 1) | `#candidate-name`, name `candidateName`, "Candidate name" (step 1, after email) |
| Email | `#email`, "Email address" (step 1) | `#contact-email`, name `contactEmail`, "Email" (step 1, first) |
| Phone | `#phone`, "Phone number" (step 1) | `#mobile-number`, name `mobile`, "Mobile number" (moved to step 2) |
| Date of birth | `#date-of-birth`, "Date of birth" (step 1) | `#birth-date`, name `birthDate`, "Birth date" (step 1) |
| Current role | `#current-role`, `role=combobox` + `ul[role=listbox] > li[role=option]`, "Current role" | `#role-select`, plain button + `div[role=menu] > button[role=menuitemradio]`, "Current job title" |
| Experience | `#years-of-experience`, "Years of experience" | `#experience-years`, "Total experience (years)" |
| Skills | `#skills`, "Skills (comma separated)" | `#key-skills`, "Key skills (comma separated)" |
| Notice period | `#notice-period`, "Notice period (days)" | `#notice-days`, "Notice period in days" |
| Relocate | `#relocate`, "Willing to relocate" | `#open-to-relocation`, "Open to relocation" |
| Resume | `#resume`, "Resume" | `#resume-upload`, "Upload resume" |
| Next | `#next-button`, "Next", `.btn.btn-primary` | `#continue-btn`, "Continue", `.action.action-primary` |
| Back | `#back-button`, "Back" | `#previous-btn`, "Previous" |
| Submit | `#submit-button`, "Submit" | `#save-candidate-btn`, "Save candidate" |
| Review list | `#review-summary` | `#summary-panel` |
| Success message | `#success-message` | `#save-confirmation` |
| Steps | Personal info / Professional / Documents & review | Candidate details / Role and experience / Resume and confirmation |

Unchanged in both versions: login form, cookie popup (`#cookie-accept`, `#cookie-close`), nav, candidates table. Where `name` is not listed, it equals the `id`.
