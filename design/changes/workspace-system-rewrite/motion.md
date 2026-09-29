# Workspace Motion Spec

## Foundation

- Project foundation: `../../../docs/design/MOTION.md`
- Foundation SHA-256: `453a4c0d2c079e4df09e36039ed8620634675e45a251fdca6a80ae52afa81f31`
- Primitive: `reveal.trim-line`
- Posture: minimal, operational, interruptible.

## Workspace Mutation Feedback

- Trigger: accepted split, dock, resize, tab move, or workspace switch.
- Purpose: show destination and preserve causality; never hide content.
- Duration: 80ms local continuity, maximum 200ms for panel continuity.
- Easing: ease-out.
- Channels: opacity and transform only; no layout animation, blur, bounce, or shadow travel.
- Interruption: latest valid mutation wins; cancel on a second mutation, viewport resize, focus change, or error.
- Reduced motion: immediate layout commit plus persistent destination outline and one announcement.

## Status Motion

- Data updates do not animate layout.
- High-frequency lanes use the kd-feed clock and bounded opacity emphasis only.
- LIVE/STALE/REPLAY/FIXTURE/ERROR/DISCONNECTED/LOCKED/REJECTED remain text-visible and persistent.

## Performance

- No per-panel timers.
- No independent render clock.
- No animation may trigger document reflow.
- Cleanup is required on unmount, workspace switch, restore failure, and reduced-motion change.
