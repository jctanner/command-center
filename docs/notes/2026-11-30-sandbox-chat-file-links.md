# Sandbox chat file links

CC-128 exposed a gap in both chat modes: the sandbox URL prefix was stripped before file-link rendering. It is now interpreted only for valid absolute Markdown link targets, using normal agent-machine file actions. The web build and all 20 file-link tests passed. Deploy the frontend to make this work in existing conversations.
