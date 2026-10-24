---
name: interrogate
description: "Use for \"interrogate\", \"adversarial review\", \"multi-model review\", \"challenge this\", \"stress test this code\", \"find blind spots\", \"tear this apart\", or the independent review a risk-path PR needs before merge. Several reviewers on different models challenge the change; the lead sorts their findings."
---

# Interrogate

Spawn one reviewer per model to adversarially review a change. The adversarial signal comes from model diversity, not assigned personas. The deliverable is a synthesized verdict. Do NOT auto-apply changes.

## Step 1, Scope

Identify what to review from context:

- If the user points at specific files, a branch or a PR, use that.
- On a feature branch, `git diff origin/<default-branch>...HEAD` for the full changeset.
- If the user's message references recent work, gather the relevant files.

Write the diff to a scratch file and give reviewers its path plus the checkout to read surrounding code from. Don't inline it.

## Step 2, Intent

Before spawning reviewers, state the intent in one clear paragraph from the ticket, its design comments, commit messages, the PR description and the code. If the ticket fixes the design, point reviewers at it: a fixed design decision is not a finding unless it is unsafe.

## Step 3, Spawn Reviewers

Launch all reviewers in a single message with the Agent tool, `run_in_background: true`, labeled Reviewer A, B, and so on.

| Seat | How |
|------|-----|
| Reviewer A | Agent tool, `model: opus` |
| Reviewer B | Agent tool, `model: sonnet` |
| Reviewer C (optional) | Agent tool, `model: fable`, for large or high-stakes diffs |

Read `references/reviewer-prompt.md` and fill in the same template for every reviewer with the stated intent, the diff path, `references/rubric.md` and `references/code-quality-review.md`. Reviewers do not edit the repo or commit, but they may run tests and throwaway scripts in a scratch directory to prove a defect. A proven defect beats a suspected one.

Seats from other model families, when available, run alongside and go into the same synthesis:

- Claude Code's built-in `/code-review <target> high`. It finds a different set from the reviewers above.
- Codex's GitHub review, where the repo has it set up: it runs when a draft PR is marked ready, or comment `@codex review` on the PR. Its findings arrive as P1/P2 review comments.
- GitHub Copilot review on the PR (`request_copilot_review`, or add Copilot as a reviewer). Its comments arrive as PR review comments.
- Codex, on a machine where it is installed: the `codex-plugin-cc` plugin's `/codex:adversarial-review`, or `codex exec` with the same reviewer prompt. Use it when Claude wrote the change. When Codex wrote it, Codex reviewing its own work adds little.

If a seat is unavailable, run without it and say so.

## Step 4, Synthesize

As results come back, build a unified picture. Parse every reviewer's findings. Merge findings that describe the same issue differently, and note which models raised each one. Findings two or more models raised independently are the highest signal. Read a lone model's finding, but weight it accordingly. Note disagreements. If one model flags something and another explicitly says the opposite, that is context for the verdict.

## Step 5, Lead Judgment

You are the lead reviewer, a pragmatic senior engineer, not a neutral aggregator. Read `references/lead-judgment.md` for the full framework. Put every finding in one of four buckets, with the model(s) that raised it and a one-line rationale.

- **Act on**. Real issues affecting correctness, security, or maintainability given the actual goals. They would block a real PR.
- **Consider**. Legitimate, but you're not sure they outweigh the cost of addressing them now. Worth the user's attention.
- **Noted**. Technically valid but not actionable. Context-dependent, premature optimization, or low-impact at this stage.
- **Dismissed**. Wrong, nitpicky, or missing context, with a brief reason.

Automated PR comments (Copilot, Codex, CI bots) on the change go into the same buckets as one more reviewer. This step stays read-only like the rest: fixing what lands in Act On is a separate step for the change's author, after the verdict.

## Output Format

Post the verdict where the repo's rules want the review recorded (on a PR, as a PR comment). Keep it in this shape:

### Intent
> [The stated intent paragraph from Step 2]

### Reviewers
- Reviewer [label]: [model name], [N findings] (one bullet per reviewer)

### Act On
[Each: description, which models raised it, why it matters.]

### Consider
[Each: description, which models raised it, the tradeoff.]

### Noted
[Brief list.]

### Dismissed
[Each with a brief rationale.]

### Agreement Map
[Where models agreed and diverged, and what that pattern tells us.]
