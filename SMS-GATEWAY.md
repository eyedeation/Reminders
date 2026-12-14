# Sending texts from an Android phone ("Reminders SMS")

Texts are sent from an ordinary Android phone kept at the practice, using its own SIM card, with no SMS company in between.
The small app in `android-sms-gateway` checks every minute for texts waiting to go, sends each one from the
phone, and reports back to the Outbox whether it went.

* Clients see the phone's number, so use the practice's mobile number (or a SIM just for this).
* The texts cost whatever the SIM's plan charges. Many UK plans include unlimited texts. A few plans forbid automated
  or bulk texting, so check the plan's fair-use terms.
* The phone needs Android 8 or newer, a signal, internet (Wi-Fi is fine), and to be **left on and plugged in**.
* The phone signs in with a key that only lets it collect and report texts for its practice. It can't read clients,
  and a new key from Settings stops the old one working.

## How a practice sets up its phone (nobody needs to visit)

1. The practice admin (on a PC) goes to **Settings → Texts → Set up the text phone**. A set-up link and a QR code
   appear, e.g. `https://remind.eyedeation.com/phone.html?c=K7MP4QX2`. **E-mail it** sends it to whoever has the phone
   (or EyeDeation can make the link and send it).
2. On the Android phone, they open the link in Chrome. The page (`phone.html`) walks them through it, with the
   usual warnings explained (Chrome's "might be harmful", "install unknown apps", Samsung's Auto Blocker, Play Protect):
   **Download** → **Install** → allow texts → **Connect this phone**.
3. "Connect this phone" opens the app with the code (`rmsms://pair?code=...`); the app swaps it for its own key
   (`rm_sms_pair`, update 7). The page changes to **✓ Connected** by itself. Nobody signs in on the phone.

* A link works **once** and lasts **7 days**. Making a new one replaces an unused one.
* The phone connected now keeps working until the new phone uses its code.
* If the "Connect" button does nothing, the app can take the code typed in (it is shown on the page and in Settings).
* The phone's key is never shown to anyone. If the phone is lost, set up a different phone: the old one stops when
  the new one connects.

Google Play doesn't allow apps like this (only an app chosen as the phone's main messaging app may send texts by
itself), so practices download it from this website instead: `download/Reminders-SMS.apk`.

## Putting a new copy of the app on the website (EyeDeation)

The copy on the website must always be signed with **the same key**, so phones can install updates over the top
and stay connected. Make the key once and keep it safe.

**Once - make the signing key:**

1. Android Studio → open the `android-sms-gateway` folder → **Build → Generate Signed App Bundle or APK** → **APK** → Next.
2. **Create new...** Key store path: somewhere **outside** the ReminderApp WEB folder, e.g.
   `C:\Software Development\Eyedeation\Keys\reminders-sms.jks`. Choose a password (the same one for the key is fine),
   alias `reminders-sms`, and your name / EyeDeation under Certificate. OK.
3. **Back up the .jks file and its password** (e.g. in your password manager). Without them, phones would have to
   uninstall the app and connect again to get an update.

**Each new version:**

1. In `android-sms-gateway/app/build.gradle.kts` add 1 to `versionCode` and change `versionName` (e.g. 2 → 3, "1.1" → "1.2").
2. **Build → Generate Signed App Bundle or APK → APK**, choose the key, **release**, **Create**.
3. Copy `android-sms-gateway/app/release/app-release.apk` to `download/Reminders-SMS.apk` (replace the old one).
4. Run **FinishWork.bat**. Netlify puts it on the website a minute later.

Phones don't update themselves: to update one, open `remind.eyedeation.com/phone.html` on it, download and install
again (it keeps its connection), or send the practice a new set-up link.

(A copy installed straight from Android Studio with the ▶ button is signed with Android Studio's own test key: before
installing the website copy on that phone, uninstall it, then connect again.)

## What the phone needs

* Android 8 or newer, a SIM with texts, internet (Wi-Fi is fine), **left on and plugged in**.
* In the app: permission to **send SMS** and **show notifications**, and **Keep running in the background** → Allow.
* After a restart, the app starts by itself if it was switched on.

## If texts aren't going

* **Outbox** shows each text's state. "Not sent" gives the reason (no signal, no mobile number...). **Try again** queues it again.
* "Text phone last seen ..." on the website means the phone hasn't checked in for 30 minutes or more. Check it is on,
  has internet, and the app says "Connected". Some phones (Samsung, Xiaomi, Huawei...) close background apps unless the
  app's battery setting is **Unrestricted**: Settings → Apps → Reminders SMS → Battery.
* After a restart, the app starts by itself if it was switched on.
* "Licence not active" means the practice's Reminders licence has lapsed. Nothing is sent until it's renewed.
* Android may warn about "a large number of messages" the first time many go together. Choose **Always allow**.
* If the app is closed half-way through a text, that text may be sent again 15 minutes later (rare).
