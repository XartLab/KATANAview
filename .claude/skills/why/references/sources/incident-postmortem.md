> Adapter note: The service/tool names, table layouts and commands below are examples from the upstream workflow. Confirm the current connector schema, dataset and permissions before use; only run scoped read-only operations. Missing access is a reported gap.

# Incident & Postmortem Context

- **Linear**: look for tickets labeled `incident`, `sev-*`, `postmortem-action-item`, `reliability`
- **Slack**: search `#sev-*` and `#incident-*` channels around the dates the target code was added
- **Git**: commits with messages like "fix for incident", "add defensive check", "revert" followed by "re-apply with..." are strong signals
