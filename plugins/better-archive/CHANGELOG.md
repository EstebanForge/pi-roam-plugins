# Changelog

## [0.2.0] - 2027-01-01

### Added

- Read-only transcript preview for archived session cards: tapping a session card reads `<dataDir>/workers/<sessionId>/store.sqlite` on the server (owners only, archived sessions only), scrolls to the newest message, keeps the top bar sticky, collapses tool activity into expandable groups, and pins a bottom footer with a primary Restore button.

### Fixed

- Load the parent workspace even for global archived chats so Restore and Delete buttons render on both archive cards and the transcript preview.

## [0.1.0] - 2027-01-01

### Added

- Initial `estebanforge.betterarchive` plugin: the Coding sidebar's Archive fold is replaced by an Archive link that opens the seeded `estebanforge.betterarchive.board` thing inside Coding, drawing archived chats as cards with Restore, Delete and Load more.
