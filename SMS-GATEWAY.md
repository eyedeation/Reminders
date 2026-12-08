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

## 1. Build the app (once, on your PC)

Google Play doesn't allow apps like this (only an app chosen as the phone's main messaging app may send texts by
itself), so it is installed directly instead.

1. Install **Android Studio** (free): https://developer.android.com/studio
2. **File → Open** → choose the `android-sms-gateway` folder. Let it finish setting up (the first time downloads a lot).
   If it offers to upgrade the Android Gradle plugin, that's fine.
3. **Build → Build App Bundle(s) / APK(s) → Build APK(s)**. When it finishes, click **locate**. The file is
   `app/build/outputs/apk/debug/app-debug.apk`.

(For a long-lasting install, use **Build → Generate Signed App Bundle / APK** with your own key. Then updates
install over the top without losing the connection.)

## 2. Install it on the practice's phone

1. Copy `app-debug.apk` to the phone (e-mail it to yourself, a USB cable, or Google Drive) and open it.
2. Android asks to allow installing from that source. Allow it, then **Install**.
3. Open **Reminders SMS**. Allow it to **send SMS messages** and to **show notifications**. Tap
   **Keep running in the background** and choose **Allow** / **Unrestricted**.

## 3. Connect it to the practice

Either:

* **Easiest:** on the same phone, open the Reminders website, sign in as the Practice admin, go to **Settings →
  Texts → Connect THIS phone**. The app opens and connects itself.

Or:

* On a PC: **Settings → Set up the text phone**. A key is shown (it starts `rmsms_`). Type or paste it into the app's
  key box and tap **Save the key**.

The app then shows the practice name and "Connected", with a notification that stays while it is working. In the
website, Settings and **Due soon** show "Text phone connected". Use **Settings → Send a test → Text** to try it.

## If texts aren't going

* **Outbox** shows each text's state. "Not sent" gives the reason (no signal, no mobile number...). **Try again** queues it again.
* "Text phone last seen ..." on the website means the phone hasn't checked in for 30 minutes or more. Check it is on,
  has internet, and the app says "Connected". Some phones (Samsung, Xiaomi, Huawei...) close background apps unless the
  app's battery setting is **Unrestricted**: Settings → Apps → Reminders SMS → Battery.
* After a restart, the app starts by itself if it was switched on.
* "Licence not active" means the practice's Reminders licence has lapsed. Nothing is sent until it's renewed.
* Android may warn about "a large number of messages" the first time many go together. Choose **Always allow**.
* If the app is closed half-way through a text, that text may be sent again 15 minutes later (rare).
