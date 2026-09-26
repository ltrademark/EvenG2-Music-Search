// The latest release's user-facing highlights, shown in the What's New modal.
// The full history lives in CHANGELOG.md (docs only); keep this curated summary
// in sync with the newest entry there on each bump.
export interface ChangelogEntry {
  version: string
  changes: string[]
}

export const CHANGELOG: ChangelogEntry = {
  version: '0.2.5',
  changes: [
    'Album art on the glasses can now be turned off in Settings, for a dimmer and more private display',
    'Album art loads faster, and the glasses layout tidies itself up when art is off',
    'Songs you find more than once now show a count and the date you last caught them',
    'Searching too quickly no longer fails with a confusing error, it just asks you to wait a moment',
  ],
}
