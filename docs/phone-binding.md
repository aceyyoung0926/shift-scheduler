# Phone binding codes (打卡手機, #42): REMOVED

The old 打卡手機 page (店長 issues a one-time 綁定碼, approves requests written to a
`PhoneBindings` tab) is gone from this app (2026-12-15). punch-clock dropped binding codes
(its migration v8 deletes `binding_codes`; `docs/phone-binding.md` there): a colleague now taps
their own name, sets a PIN and takes a photo, and an approver decides on the **手機核准**
page. That flow is `binding-approval.md` and uses only `BindingRequests`, `BindingDecisions`,
`BoundDevices` and `DeviceRevocations`.

## Obsolete Sheet tabs

The app no longer creates, reads or writes them; `setupSheets` does not recreate them.
They are left in the Sheet untouched, so **`BindingCodes` and `PhoneBindings` can be deleted
by hand** (BindingCodes held only code hashes; PhoneBindings held old request / decision rows).
The Rules row `綁定碼有效（分鐘）` is also obsolete and can be deleted by hand; the app ignores it.

Removed with the page: actions `phoneBindings`, `issueBindingCode`, `decidePhoneBinding`;
the `RandomSource` port and the pure SHA-256 helper that only existed to hash codes.
