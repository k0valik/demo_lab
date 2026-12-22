# ADR-0019 — Hungarian/English localization and system-language start

- Status: accepted direction (2026-12-22)
- Context: the friend group is Hungarian; the app is currently English-only. UI copy is
  hardcoded in renderer modules and some main-process messages. The UI is still being polished
  and will get a dedicated Highlights studio pass first.
- Decision:
  - Support **dual-language English + Hungarian** with a language switch in **Settings** and a
    quick EN/HU toggle in the **top bar**.
  - On first run, use the **system/OS language**: if it is Hungarian, start in Hungarian;
    otherwise default to English. The user can override at any time; persist the choice in
    settings.
  - Translate **after** the UI shape stabilizes (especially after the Highlights studio pass),
    so strings are extracted once against the final markup. Keep strings out of images/canvas
    and keep flexible widths/wrapping in the meantime.
  - Localize renderer copy, settings labels, empty/error/loading states, toasts and
    main-process user-facing messages. Format dates/numbers with the selected locale (`hu-HU`
    for Hungarian); do not translate player names, demo names, Steam data or map names unless
    the app already maps them.
  - Verify with English and Hungarian screenshots at 1920×1080 (and the 1100×680 minimum),
    including long-string overflow checks.
- Consequences: no translation framework is introduced yet; strings are extracted when the
  localization pass starts. No schema versioning/migration is needed for the new setting
  (hard rules). Windows behavior and existing dark themes stay unchanged.
