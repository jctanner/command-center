# 0073 Ready ACP agent refuses all actions

A broker with 512 durable receipts could neither send a prompt nor reserve a restart. An earlier provider-limit receipt could independently block restart after recovery. The browser treated a definite capacity refusal as an uncertain send, and the clear button defaulted to form submission.

[Task 0276](../../tasks/done/0276-acp-interaction.md) preserves receipt identities while rotating settled metadata, aligns restart guards and tests rejection and manual hold clearing without replay.
