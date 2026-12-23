# Pilot checklist: WhatsApp setup (owner)

Meta's screens and rules change often. Every step marked **verify in Meta documentation** is from general knowledge, not confirmed against Meta's current pages. Do the steps in order; business verification and template review run in parallel with development, so start now.

## 1. Meta business verification
1. Create or use a Meta Business portfolio (business.facebook.com) for the platform operator (not an individual school).
2. Start business verification in Business settings, Security Center. Have ready: legal business name, address, phone, website/domain, and registration or tax documents. Which documents are accepted: verify in Meta documentation.
3. Expect days to weeks. Note the date submitted. Messaging limits and some features depend on verification (verify in Meta documentation).

## 2. App and WhatsApp Business Account (WABA)
1. At developers.facebook.com create an app of the Business type and add the WhatsApp product.
2. Attach the app to the verified business portfolio.
3. Create or select a WhatsApp Business Account. Note the **WABA ID**.
4. Add a payment method to the WABA (needed for paid conversations/messages; pricing model: verify in Meta documentation).

## 3. Phone number registration
1. Choose a number that is not in use on any WhatsApp or WhatsApp Business app account, or delete that account first. It must receive an SMS or voice call for the verification code.
2. Add it in WhatsApp Manager, set the display name (a platform name; display name approval rules: verify in Meta documentation), verify the code.
3. Note the **Phone Number ID** (not the phone number itself).
4. Set a two-step verification PIN when registering via API (verify in Meta documentation) and store the PIN securely.

## 4. Permanent system user token
1. Business settings, Users, System users: add a system user (Admin role).
2. Assign assets: the app (full control) and the WABA (full control).
3. Generate a token for the app with permissions `whatsapp_business_messaging` and `whatsapp_business_management` and no expiry (verify the permission names and the "never expires" option in Meta documentation).
4. Copy the token once. Enter it with `npm run platform-owner` (`docs/deploy/README.md`, part 8), which stores it encrypted (never in the Android app, never in a plain table, never in chat or git). Rotate if exposed.

## 5. Webhook
1. Invent a long random **verify token** (this is your own string). Store as a secret.
2. Hosting must be decided first (open item in ARCHITECTURE-v2). The URL must be public HTTPS: `https://<api-host>/api/v1/webhooks/whatsapp`.
3. In the app dashboard, WhatsApp, Configuration: set callback URL and verify token. Meta sends a GET challenge; the API must echo it when the verify token matches.
4. Subscribe to the `messages` field (delivery statuses and incoming STOP replies). Verify field names in Meta documentation.
5. Confirm a test event arrives and the signature check passes.

## 6. App secret
1. App dashboard, Settings, Basic: copy the **App Secret**.
2. Store as a server secret. The API uses it to verify the `X-Hub-Signature-256` header on every webhook POST (verify header name in Meta documentation). Reject unsigned or mismatched requests.

## 7. Submit templates
1. Wait until `templates.md` Urdu text is signed off on `urdu-review-sheet.md`. Settle the open points listed in `templates.md` (outcome and term wording, name and language codes).
2. In WhatsApp Manager, Message templates, create each of the 8 (4 names x `en`, `ur`): category Utility, header Document with a sample PDF (no real data), body, samples for every variable, footer.
3. Submit. Review usually takes minutes to a day, sometimes longer (verify). Record approved / rejected / re-categorised per template.
4. If re-categorised to Marketing or rejected, reword to be transactional and resubmit. Approved text is locked; a change means a new template.
5. Record final template names and language codes in the platform settings (Super Admin).

## 8. Test numbers and first sends
1. Add 2 or 3 real phones you control (including one with a phone language set to Urdu) as test recipients. While the app is in development mode, Meta restricts recipients to numbers added in the API setup (verify in Meta documentation).
2. Use test students only (fake names, your own numbers) with `whatsapp_opt_in` set. Do not message real parents until the checks below pass.
3. Send the free-text/test message from the dashboard first to confirm the token and Phone Number ID work.

## 9. What to check in the first send
- [ ] Message arrives from the platform number showing the display name.
- [ ] School name appears in the text; the right school for the right student.
- [ ] Each variable is in the right slot (term, student, class, section, outcome, percentage).
- [ ] PDF opens, is the right student's, and Urdu text in it renders correctly.
- [ ] Urdu message reads correctly, right-to-left, and "78.50%" is not reversed.
- [ ] Status moves pending, sent, delivered, read in the app via webhook.
- [ ] Sending the same batch again creates no second message (idempotency key).
- [ ] A number without WhatsApp shows failed and waits for manual retry; retry reuses the same record.
- [ ] Reply STOP from a test phone: the student becomes opted out and is skipped next time.
- [ ] A student without opt-in or with an invalid number shows skipped.
- [ ] Template language follows the student's preferred language (one English, one Urdu test student).
- [ ] No token, app secret or full phone number appears in logs or audit entries.
- [ ] Stored PDF is private and is removed after the retention period (7 days).
- [ ] Check the WhatsApp Manager message/conversation analytics and cost against expectations.

## 10. Before real parents
- Schools have collected consent on the admission form.
- Quality rating of the number is monitored in WhatsApp Manager; messaging tier/limits and any per-day caps: verify in Meta documentation.
- Roll out to one school, one section, first.
