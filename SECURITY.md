# Security

Report vulnerabilities privately through GitHub's **Report a vulnerability**
option on this repository's Security tab when enabled. If it is unavailable,
ask a maintainer for a private reporting channel without disclosing the issue
publicly. Include the affected commit/package version, reproduction steps, and
impact. Do not post credentials or sensitive feedback captures in public issues.

Feetbag stores feedback in the reviewer's browser and exports it locally.
Exports can contain page URLs, selected page text, screenshots, and recordings;
review them before sharing. The runtime host serves executable JavaScript, not
feedback submissions. Only load runtimes from infrastructure you trust and
control; a channel update executes with the host application's page privileges.

The latest source on `main` receives fixes. A loader package update and a hosted
runtime update are separate operations; operators should track both versions.
