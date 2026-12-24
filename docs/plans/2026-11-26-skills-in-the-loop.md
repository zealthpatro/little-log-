# Skills in the build loop (26 Nov 2026)

The record of which outside skills were vetted for Cubby work, what the founder decided, and the craft
gate that took the useful part of the design and copy linters without letting them judge the brand.
The working rule this produced is in `.claude/rules/ways-of-working.md`, section "Skills in the build loop".

## What was vetted

Nine repos were read before anything was installed. None of them was run against the tree, and nothing was
installed with a package manager: the ones that were taken were copied by hand at a pinned commit, read in
full, and narrowed where their trigger text would have taken over unrelated requests.

| Repo | What it is | Verdict | Why | Guards |
|---|---|---|---|---|
| pbakaus/impeccable (Apache-2.0) | A design taste skill with a detector for generic AI-made UI | Not installed | Its rules read Cubby's own brand as slop: uppercase tracked labels, eyebrows above headings, border-left stripes on cards, warm gradient washes | Its mechanical rule ideas (gradient text, glows, hover zoom, lost focus rings) are re-expressed in `tools/craft_check.js`, no code copied |
| nutlope/hallmark (MIT) | A slop linter for UI and copy, with a gates reference | Not installed | Same conflict with the brand, and it wants to steer the render | Rule ideas only, in the craft gate |
| Leonxlnx/taste-skill (MIT) | A taste skill with a list of copy tells and a copy lint script | Not installed | A third-party taste would compete with the Design canvas in Cubby tokens | Copy tell ideas only (stock openers, "not just X" runs, vague link labels), in the craft gate |
| heydamir/unslop (CC BY 4.0, by Damir Sokolovsky) | A list of signs of machine-written prose | Not installed | Useful as a list, not as a voice; several signs are Cubby's own patterns | Sign ideas only, credited by name in the gate header as the licence asks |
| cloudflare/security-audit-skill (MIT) | Defensive, source-first security review with a guidance mode and a full audit mode | Installed, pinned c1c8a8c1 | It asks the questions Cubby's last audit had to learn: who the lower-trust principal is, which boundary, which rule enforces it | Guidance mode by default; a full audit only before a release milestone, source only, no target executed; reports outside the repo |
| DietrichGebert/ponytail (MIT) | A lean code review lens (correct, safe, under load, tested, fast, lean) | Review skill installed, pinned ebd8654c | A good lean lens for the Governor, without its always-on persona | Persona, hooks and band left out; trigger narrowed; repo gates and red-then-green tests win over its "one good test" |
| cathrynlavery/diagram-design (MIT) | Editorial docs diagrams as self-contained HTML and SVG | Installed, pinned b228c5d7 | Docs diagrams were hand-drawn or missing | Only for a docs diagram someone asked for; a cubby profile from local tokens; output to a scratch path; no trust-boundary diagram committed before its fix is live |
| JuliusBrussee/caveman (Apache-2.0) | A terse chat voice skill: a compressed response voice | Voice updated to v4.2.0 | The founder uses it in chat | Chat only, only when the founder types it; never in briefs, docs, commits or founder-facing reports. Its stats, cavecrew, review and commit skills were retired |
| superpowers (claude-plugins-official) | Process skills: test-driven development, verification, brainstorming, plans | Already installed at 7.0.2; two skills placed in the loop | Test-driven development and verification before completion match the repo's red-then-green rule | The Cubby loop takes precedence over its brainstorming and plan writing; specs stay in Cubby's format; its brainstorm visual companion is never used for Cubby UI; its session folder `.superpowers/` is gitignored |

## The founder's four decisions (26 Nov 2026)

1. Install security-audit, update the caveman voice, take ponytail as a review lens, and install
   diagram-design, each pinned and guarded as above.
2. Build one Cubby craft gate instead of installing any of the four taste linters.
3. Keep four patterns as brand, not slop: small uppercase letter-spaced labels, "time · who" middle-dot meta
   lines, eyebrow and kicker text above marketing headings, and a coloured border-left stripe on rounded
   alert and note cards.
4. Move the caveman stats, cavecrew, review and commit skills out of the live skills folder into a dated
   retired folder in the founder's home directory (2026-11-26). Moved, not deleted, so any can come back.

## Pins

| Skill | Pin |
|---|---|
| security-audit | c1c8a8c1 |
| ponytail-review | ebd8654c |
| diagram-design | b228c5d7 |
| caveman | v4.2.0 (founder-reported; the installed SKILL.md and README carry no version, the repo's newest tag is v4.2.0, and ~/.claude/skills-retired/2026-11-26/README.md names the replaced file as pre-4.2.0) |
| superpowers (claude-plugins-official) | 7.0.2 (the active install in ~/.claude/plugins/installed_plugins.json; the cache also holds 7.0.0) |

A pin moves only after the new commit is read in full again. No skill updates itself.

## Where each skill sits

- Render: the Design canvas in Cubby tokens. No outside taste skill.
- Spec: security-audit in guidance mode for any change to data, roles, sign-in, deep links or a Worker route.
- Build: superpowers test-driven development and verification before completion, inside the Cubby loop.
- Review: the repo gates (craft included), ux-ui-audit and audit-suite, and the Governor with ponytail-review
  as its lean lens; /security-review on diffs that touch the Worker, the rules, the service worker or auth.
- Release: a full security-audit run before each TestFlight or production milestone, reports kept outside
  the repo.
- Docs: diagram-design, only when asked.

## The craft gate

`tools/craft_check.js` is static, uses only node builtins and runs in about two seconds. It reads every
shipped HTML page, the app's HTML and the string literals of the shipped JS, and every shipped stylesheet,
style block and CSS string. Hard checks fail on any hit and are all at zero today. Ratchet checks are held per
file by `tools/craft-baseline.json`: a count may fall and may never rise, and `--write-baseline` only lowers.
The self-test runs the real tree first, then stages every check red and every brand ruling green. It is wired
into `tools/gates.js` as `craft`.

Hard, all at zero on 26 Nov 2026: em dash in alt, aria-label, title and placeholder; an en dash that is not a
number range; stacked exclamation marks; hard buzzwords; chatbot residue; stock openers; a link or button
whose whole label is "learn more" or the like; gradient text; a centred coloured glow; hover zoom; a focus
outline removed with nothing in its place; a 100vw width.

Ratchet, the first measurement (count, then files):

| Check | Count | Files |
|---|---|---|
| emdash-body | 702 | 69 |
| emdash-meta | 4 | 2 |
| emdash-jsonld | 141 | 44 |
| emdash-js | 15 | 5 |
| dash-substitute | 787 | 51 |
| buzz-soft | 18 | 16 |
| worth-noting | 29 | 27 |
| stock-evtk | 30 | 21 |
| negation-run | 10 | 10 |
| placeholder | 4 | 2 |
| social-proof | 1 | 1 |
| calm-per-page (uses over the one allowed) | 18 | 6 |
| transition-all | 10 | 3 |
| pulse-on-non-live | 3 | 2 |
| reduced-motion-missing | 1 | 1 |
| emoji-as-ui-icon | 81 | 3 |

Re-measured the same day after the verifier round, and the ceilings lowered with `--write-baseline`:
calm-per-page is 6 in 3 files, since the article index and the hubs are built from clinical blurbs and left
its scope; emoji-as-ui-icon is 52 in 3 files, since a trailing emoji and any emoji in a moment, milestone,
keepsake or share-card context is brand. No other count moved. The same round made a reduced-motion rule count
only when it stops animation, excused a bare outline:none only by a :focus-visible rule that restores it for
that selector or globally, read the text inside inline SVG, and staged a red fixture for every matcher branch
and scan zone; a sweep of 22 checker mutants was killed by the self-test.

Dropped, with the reason kept in the gate header: a single exclamation mark, a list of words whose literal or
clinical use dominates (elevated risk, robust evidence), Title Case headings (every hit a proper noun), "calm"
on clinical articles and in the app, purple to blue surface gradients, and phrases that are fine in context.

## Backlog the gate makes visible (a separate fix lane, not this change)

1. The legal entity and jurisdiction placeholders on the live privacy and terms pages. This waits on the
   licence decision.
2. One unsourced "join thousands of parents" line in an article.
3. Fifteen em dashes in app and site strings, most of them toasts a parent sees when a photo fails to sync.
4. The hub list separators: one pattern per hub page accounts for most of the body em dashes.
5. The features page uses "calm" three times.
6. "Seamless" in Cubby's own self-description pages.
7. CSS: transition:all in ten rules, the install sheet's looping pointer with no reduced-motion rule, two
   non-live loops in the app (both stilled by the app's reduce rule).
