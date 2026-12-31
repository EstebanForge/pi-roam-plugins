# Changelog

## [0.2.1] - 2026-12-31

### Fixed

- the selected option row uses the on-fill text color for its label, description and shortcut (the secondary text was illegible against the blue selected fill), hovers with the selected hover fill, and flips its radio/check indicator to a white disc with a fill-colored dot or check.
- the card heading is a question count ("1 question", "3 questions") instead of the first question's text, which the questionnaire form below already shows (every card read the first question twice).

## [0.2.0] - 2026-12-28

### Changed

- the questionnaire card is rebuilt for mobile and desktop: focused one-question-at-a-time flow with step tabs, keyboard shortcuts (1-9), expandable custom answer and note fields, an optional preview pane, and a responsive Skip / Back / Next / Submit bar.

## [0.1.1] - 2026-12-27

### Fixed

- tool parameter descriptions are attached with `described()` (Chord's schema helpers drop unknown options, so they were not reaching the model); type errors fixed and `tsc --noEmit` now runs in `check`.

## [0.1.0] - 2026-12-24

### Fixed

- single-select option clicks clear typed custom text (and typing clears the option); a note on a blank question is kept.

### Added

- Initial `estebanforge.askuserquestion` plugin, ported from `@juicesharp/rpiv-ask-user-question`: the `ask_user_question` tool, the `AskUserQuestion` request type with its questionnaire form, upstream validation and the answer envelope.
