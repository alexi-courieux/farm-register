# Architecture decision records

Short records of decisions contributors will later ask "why is it like this?" about. Use the `/write-adr` skill to add one.

| # | Decision | Status |
|---|---|---|
| [0001](0001-repo-structure.md) | Repository structure | Accepted |
| [0002](0002-module-architecture.md) | Core kernel plus modules, with plugin constraints from day one | Accepted |
| [0003](0003-module-contract-v1.md) | Module contract v1: what the dairy module needed, and running plugin code | Accepted |
| 0004 | Plugin licensing (reserved, Phase 8, needs legal review) | — |
| [0005](0005-permission-model.md) | Permission model | Accepted |
| [0006](0006-event-schemas-and-corrections.md) | Event schemas, codegen and corrections | Accepted |
| [0007](0007-native-app-storage.md) | Native apps keep the web storage for v0.1.0 | Accepted |
| [0008](0008-tag-ocr-tesseract.md) | Read printed ear tags on the device with Tesseract | Withdrawn |
| [0009](0009-sync-server.md) | Sync server: protocol, accounts and tenant isolation | Accepted |
| [0010](0010-client-sync.md) | Client sync: optional connection, accounts on the device, authors and rejected events | Accepted |
| [0011](0011-background-sync-android.md) | Background sync on Android runs the app's own sync in a hidden web view | Accepted |
| [0012](0012-farm-wide-reminder-marks.md) | Reminders marked done for the whole farm, as entries in the log | Accepted |
| [0013](0013-online-save-at-farm-creation.md) | Offer the online save at farm creation | Accepted |
| [0014](0014-account-tokens-android-keystore.md) | Account tokens kept with an Android Keystore key | Accepted |
| [0015](0015-passkeys-and-oidc-sign-in.md) | Passkeys and OIDC sign-in next to the emailed code | Accepted |
