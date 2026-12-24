# Releasing the Android app

For the owner of the app. Facts about Google's rules were read on 23 December 2026; the pages are linked, and Google changes them, so look again before you start.

## 1. Decide before the first upload

These cannot be changed afterwards, or only with trouble.

| What | Now | Why it matters |
|---|---|---|
| App id | `com.school.sms` | Fixed for ever once uploaded, and must be unique in the whole Play Store. Use one with a name you own, for example `pk.yourschool.app`. It is `applicationId` in `android/app/build.gradle.kts`; nothing else has to change. |
| App name | "School Rabta" for now (`app_name` in `app/src/main/res/values*/strings.xml`) | Shown under the icon and in the store. Can be changed later, so keep the app id free of it. |
| Server address | none | Built into the app. A new address needs a new release, so use a domain of your own, not the address of a hosting company. |
| Kind of developer account | none | See part 4. |

## 2. The signing key

The key proves that an update comes from you. Make it once, on your own computer, and never put it in git, chat or email:

```
keytool -genkeypair -v -keystore school-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

Keep the file and its password in two safe places. Then write `android/keystore.properties` (git ignores this file and `*.jks`):

```
storeFile=/path/to/school-upload.jks
storePassword=...
keyAlias=upload
keyPassword=...
```

The test versions from 3 on are signed with one lasting key, which the owner keeps outside this repository. A version signed with another key cannot be installed over them: Android asks to remove the app first. So never share a debug or demo build with testers, because its key belongs to the computer that built it.

Without this file a release is built unsigned, and neither a phone nor the store takes it.
With Play App Signing, Google holds the key that phones check, and yours only signs uploads; a lost upload key can then be replaced. If you also hand out the app outside the store with your own key, phones cannot switch from one to the other without removing the app.

## 3. Build it

Needs JDK 17 and the Android SDK 36 (Android Studio brings both). In `android/`:

1. `./gradlew assembleDemo`, install `app/build/outputs/apk/demo/app-demo.apk` on an emulator with the demo server and go through sign-in, attendance, scanning, marks and sending. This is the release build, shrunk in the same way; shrinking can break what works in a debug build.
2. Raise `versionCode` by one in `app/build.gradle.kts`, for every upload, and set `versionName`.
3. For the store: `./gradlew bundleRelease -PschoolApiUrl=https://api.yourschool.org/api/v1/` makes `app/build/outputs/bundle/release/app-release.aab`.
   For a phone without the store: `assembleRelease` with the same address makes `app/build/outputs/apk/release/app-release.apk`.
4. Keep `app/build/outputs/mapping/release/mapping.txt` of each release. Without it, crash reports cannot be read.

Removing the app from a phone also removes attendance on it that was not uploaded yet. An update keeps it.

## 4. How it reaches the phones

- **Google Play, organization account.** Fits a school or company.
- **Google Play, personal account.** An account made after 13 November 2023 must first run a closed test: at least 12 testers who stay in it for 14 days without a break; then you apply for production, and the answer usually takes up to seven days ([Google](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en)). The page speaks only of personal accounts.
- **Without the store.** Hand out the APK yourself. Google is introducing developer verification for apps installed on certified phones, also outside the store: from 30 September 2026 in Brazil, Indonesia, Singapore and Thailand, and worldwide during 2027 ([Google](https://developer.android.com/developer-verification)). A date for Pakistan is not given there. Accounts for sharing with up to 50 devices exist without a fee.

For the pilot, internal testing on Google Play or handing out the APK is enough.

## 5. Store checklist

Done in the app:
- [x] Targets Android 16 (API 36), required for new apps and updates since 31 August 2026 ([Google](https://developer.android.com/google/play/requirements/target-sdk))
- [x] Its native libraries are built for 16 KB memory pages
- [x] Only https in a release; signs in again when the sign-in ends; no backup of its data to the cloud
- [x] Both languages are in every download, because the language is chosen in the app
- [x] Permissions: internet, network state and camera (only for scanning cards); the rest belongs to the background upload of attendance

To do by the owner:
- [ ] The decisions of part 1, the key of part 2
- [ ] Privacy policy on a public web page. Required also for the data safety form ([Google](https://support.google.com/googleplay/android-developer/answer/10787469)). It must say what the school keeps about children and parents, why, for how long, and whom to ask for deletion. Have someone who knows the law read it.
- [ ] Data safety form. An app that is only in internal testing is exempt. What the app sends to the server: names, WhatsApp numbers, birth dates and the father's CNIC number of students' families, marks, attendance, homework, staff names and emails. All of it is encrypted on the way (https). Hosting, Supabase and WhatsApp process it for the school; check with their terms whether that counts as sharing.
- [ ] App access: give Google's reviewers an account that works, in a school with made-up children. Never a real one.
- [ ] Target audience: adults (staff). Children do not use the app.
- [ ] Account deletion: Google's rule is for apps in which people make an account ([Google](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en)). Here the admin makes the accounts; the page does not name this case, so answer the form's question as it is and offer a contact for deletion in the privacy policy.
- [ ] Content rating, category (Education), contact email
- [ ] Texts, icon 512x512, banner 1024x500 and screenshots. `SCREENS=1 ./gradlew :app:testDebugUnitTest` draws every screen with made-up names, in both languages, to `app/build/screens/`.

## 6. Test before it goes to teachers

- [ ] The release file itself on a real phone, against the real server: sign in as admin, teacher and gate phone
- [ ] Printed cards with the phone's own camera, in daylight and in a dark corridor
- [ ] An older phone (the app allows Android 8 and newer)
- [ ] Attendance without internet, then again with it
- [ ] One result, one notice and one diary to your own number (`docs/meta/pilot-checklist.md`)
