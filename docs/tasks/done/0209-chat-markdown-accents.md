# Task 0209 · Assistant Markdown accents

Claimed 2026-12-07 by CC-dev. Add restrained theme-aware color to assistant Markdown in native and ACP chat. Leave literal user messages and existing fenced-code highlighting untouched.

Assistant table headers, emphasis and inline code use gold, violet and blue drawing palette tokens blended with theme text. The shared stylesheet covers native and ACP chat without changing transcript data, plain user messages, file links or fenced-code token colors.

The isolated frontend build and two Playwright tests passed. Verified dark/light switching, phone containment, sanitization and existing fenced-code highlighting. No deployment.
