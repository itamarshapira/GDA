# GDA — Engineering Rules

## Hardware and Protocol Compatibility

- Treat existing hardware-tested behavior as the baseline.
- Do not change working protocol behavior merely to improve consistency or readability unless verified evidence justifies a change.
- Preserve existing byte order, timing, encoding, and communication sequences unless verified evidence justifies a change.
- Do not treat code comments or documentation as proof of actual hardware behavior.
- When uncertain, report the discrepancy and request verification before modifying established behavior.
- Distinguish simulated tests from physical-device validation.

## Verified BLE Behavior

The Source Alert Status characteristic (`0x2A3F`) uses:

- Read: Big Endian (BE).
- Notify: Little Endian (LE).

This difference has been verified on physical hardware. Do not standardize these decoding paths.

## Code Changes

- Keep changes focused on the requested task.
- Preserve existing working functionality.
- Avoid unnecessary refactoring, dependencies, and abstractions.
- Clearly report assumptions, limitations, and validation results.
- Do not commit or push without explicit approval.

## Code Reuse and DRY Principle

Follow the DRY (Don't Repeat Yourself) principle.

- Inspect existing functions, services, utilities, and components before introducing new implementations.
- Prefer reusing existing functionality over duplicating it.
- When additional functionality is required, prefer a minimal, backward-compatible extension of an existing function.
- Do not rewrite or duplicate a working function merely to improve consistency, readability, or coding style.
- Create a separate implementation only when there is a clear technical or architectural justification.
- Preserving verified hardware behavior and backward compatibility takes precedence over eliminating duplication.
- Do not introduce abstractions solely to satisfy the DRY principle.
- Explicitly explain why a new function was necessary, which existing alternatives were considered, and why they were rejected.

## Post-Implementation Report

After every implementation, bug fix, or code modification, provide a structured engineering report covering:

1. **Summary** — What was implemented or fixed.
2. **Modified files** — Exact file paths and affected functions.
3. **Before and after** — How the previous implementation behaved and what changed.
4. **Technical reasoning** — Why each significant change was necessary and why this approach was chosen.
5. **Execution flow** — How the modified logic works and interacts with other components.
6. **Code snippets** — Include relevant code changes to support understanding and independent review.
7. **Validation** — Describe which tests were actually performed and their results.
8. **Assumptions and limitations** — Clearly distinguish verified facts, assumptions, and behavior that still requires physical-device testing.
9. **Additional changes** — Explicitly disclose any changes or decisions that were not directly requested.

Keep the report clear, educational, and proportional to the complexity of the task. Avoid unnecessary repetition.

The goal is not only to deliver working code, but also to ensure that the developer can understand, review, maintain, and explain the implementation independently.

### Behavioral and Engineering Decisions

Explicitly document every significant behavioral or engineering decision introduced during implementation, especially decisions not explicitly requested by the developer.

For each decision, explain:

- The scenario or condition being handled.
- The previous behavior.
- The new behavior.
- Why this behavior was selected.
- Which reasonable alternatives were considered.
- Potential consequences, risks, and trade-offs.
- Whether the decision is supported by actual evidence or is based on an assumption.

Pay particular attention to decisions involving:

- Error handling and malformed data.
- Ignoring, retrying, or terminating operations.
- Subscription lifecycle and automatic recovery.
- Timeouts, delays, and retry limits.
- State invalidation and fallback behavior.
- Protocol validation and binary decoding.
- User-visible behavior during failures.
- Reusing, extending, or duplicating existing functions.

For example, if a BLE notification contains an unexpected number of bytes, explicitly explain whether the implementation ignores the notification, logs a warning, retries, clears the current status, or terminates the subscription, and why.

Do not silently introduce significant behavioral changes. If an unspecified decision could materially affect existing functionality, hardware compatibility, reliability, or safety, request approval before implementing it.
