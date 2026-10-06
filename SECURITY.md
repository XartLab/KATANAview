# Security policy

KatanaConsole is part of a trading workstation, so we treat security reports as a priority.

## Reporting a vulnerability

Report it privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability** ([direct link](https://github.com/XartLab/KatanaConsole/security/advisories/new)).
Please do not open a public issue for anything you believe is a vulnerability.

Include a description, the affected commit or version, and steps to reproduce. We acknowledge
reports as soon as we can and credit reporters in the changelog unless you ask us not to.

## Supported versions

KatanaConsole has not had a release yet. Security fixes land on `main`.

## Scope

- The application in this repository and the `@katanaview/market` package.
- Chart-engine issues belong in [KatanaViewChart](https://github.com/XartLab/KatanaViewChart).
- The application only reads public market data today and has no accounts or order execution;
  issues in third-party exchanges or their APIs belong with those providers.
