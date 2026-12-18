# 0311 Unambiguous dialog dismissal

Replaced the ticket footer Close with a keyboard-accessible top-right × using the same unsaved-change and busy guard as Escape. Left backdrop behavior unchanged. Shared the control with Decision review, Schedule run history and Whiteboard export. On narrow phones previous/next keep accessible names and use arrows.

TypeScript and Vite build passed. 23 Playwright checks passed in ticket-layout, launch, command, schedules and whiteboard-shared including 320px, 390px and desktop ticket state comparisons and discard cancellation. Inspected the phone screenshot. Published hashed assets and swapped HTML files last. Four access paths returned health and exact HTML for all three pages, eight assets matched locally, backend PID unchanged.
