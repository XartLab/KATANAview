# Directions

## Selected: Compact operator cockpit with a global connection center

Keep the existing dense terminal and panel grid, but reduce top-chrome repetition. The command bar exposes one global Settings entry. Its Data Sources view carries provider details and health; the always-visible source strip shows only the lane facts needed while operating. Full protocol/sequence/case detail remains available through the status title and settings surface.

This aligns with ATAS's workstation hierarchy: persistent source awareness, compact controls, and explicit separation between connected and simulated lanes.

## Rejected: Exaggerated-minimalist landing-page treatment

The generic design-system query recommended a sparse, oversized marketing presentation. That conflicts with a dense multi-panel trading workstation, so only its accessibility and form-state guidance is retained.

## Rejected: Editable arbitrary provider URLs in the browser

Allowing arbitrary URLs would create an SSRF/credential boundary and invite secrets into local storage. This slice instead exposes fixed server-managed profiles and their environment configuration keys.

## Rejected: Present Rust prototypes as completed infrastructure

The product repository has no Rust workspace in its tracked mainline. The UI therefore names current adapters accurately and leaves the planned Rust runtime as an explicit next-stage boundary.
