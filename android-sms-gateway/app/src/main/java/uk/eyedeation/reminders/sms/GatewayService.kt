package uk.eyedeation.reminders.sms

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.telephony.SmsManager
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Collections
import java.util.Date
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Runs in the background (with a notification, so Android keeps it going).
 * Every minute: collect the texts waiting for this practice, send each from this
 * phone's SIM, and report back whether it went.
 */
class GatewayService : Service() {

    companion object {
        const val ACTION_STOP = "uk.eyedeation.reminders.sms.STOP"
        private const val CHANNEL = "gateway"
        private const val NOTE_ID = 1
        private const val CHECK_EVERY_SECONDS = 60L
        private const val GAP_BETWEEN_TEXTS_MS = 4_000L       // be gentle with the network and Android's own limits
        private const val BATCH = 5

        fun start(c: Context) {
            val i = Intent(c, GatewayService::class.java)
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
        }

        fun stop(c: Context) {
            c.startService(Intent(c, GatewayService::class.java).setAction(ACTION_STOP))
        }
    }

    @Volatile private var running = false
    private var worker: Thread? = null
    private var wake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Sending texts", NotificationManager.IMPORTANCE_LOW))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            running = false
            worker?.interrupt()
            wake?.let { if (it.isHeld) it.release() }
            Gateway.setStatus(this, "Stopped - texts are not being sent")
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        goForeground("Starting...")
        if (!running) {
            running = true
            wake = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RemindersSms:loop").apply {
                    setReferenceCounted(false)
                    acquire()
                }
            worker = Thread({ loop() }, "reminders-sms").apply { isDaemon = true; start() }
            Gateway.log(this, "Started")
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        worker?.interrupt()
        wake?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    // ---------------------------------------------------------------- notification

    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("Reminders SMS")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
    }

    private fun goForeground(text: String) {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTE_ID, notification(text), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTE_ID, notification(text))
        }
    }

    private fun updateNotification(text: String) {
        getSystemService(NotificationManager::class.java).notify(NOTE_ID, notification(text))
    }

    // ---------------------------------------------------------------- the loop

    private fun loop() {
        while (running) {
            var more = false
            try {
                more = checkOnce()
            } catch (e: InterruptedException) {
                break
            } catch (e: Exception) {
                val msg = e.message ?: e.javaClass.simpleName
                Gateway.setStatus(this, "Problem: $msg (trying again in a minute)")
                Gateway.log(this, "Problem: $msg")
                updateNotification("Problem - trying again in a minute")
            }
            if (!more) {
                try { Thread.sleep(CHECK_EVERY_SECONDS * 1000) } catch (e: InterruptedException) { break }
            }
        }
    }

    /** One check. Returns true if there may be more texts waiting straight away. */
    private fun checkOnce(): Boolean {
        val key = Gateway.key(this)
        if (key.isBlank()) {
            Gateway.setStatus(this, "Not connected - open the app and connect it to the practice")
            updateNotification("Not connected to a practice")
            return false
        }
        if (checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            // don't collect texts we can't send
            Gateway.setStatus(this, "Not allowed to send texts - open the app and tap \"Allow texts\"")
            updateNotification("Needs permission to send texts")
            return false
        }

        val info = "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} · app ${appVersion()}"
        val reply = JSONObject(Gateway.rpc(this, "rm_sms_next",
            JSONObject().put("p_key", key).put("p_info", info).put("p_limit", BATCH)))
        val practice = reply.optString("practice", "")
        Gateway.prefs(this).edit().putString("practice", practice).apply()

        if (!reply.optBoolean("licensed", true)) {
            Gateway.setStatus(this, "$practice: the Reminders licence is not active, so no texts are sent")
            updateNotification("Licence not active")
            return false
        }

        val texts = reply.optJSONArray("messages") ?: JSONArray()
        for (i in 0 until texts.length()) {
            if (!running) break
            val t = texts.getJSONObject(i)
            val id = t.getLong("id")
            val to = t.getString("to")
            updateNotification("Sending a text to $to")
            val error = sendSms(to, t.getString("body"))
            report(id, error)
            if (error == null) {
                Gateway.countSent(this)
                Gateway.log(this, "Sent to $to")
            } else {
                Gateway.log(this, "NOT sent to $to: $error")
            }
            Thread.sleep(GAP_BETWEEN_TEXTS_MS)
        }

        val time = SimpleDateFormat("HH:mm", Locale.UK).format(Date())
        Gateway.setStatus(this, "Connected to $practice · last checked $time")
        updateNotification("Connected to $practice · ${Gateway.sentToday(this)} sent today")
        return texts.length() >= BATCH
    }

    /** Tell the database how a text went (a few tries, in case the internet drops for a moment). */
    private fun report(id: Long, error: String?) {
        val body = JSONObject().put("p_key", Gateway.key(this)).put("p_message", id)
            .put("p_ok", error == null).put("p_error", error ?: "")
        var last: Exception? = null
        repeat(3) { attempt ->
            try {
                Gateway.rpc(this, "rm_sms_done", body)
                return
            } catch (e: Exception) {
                last = e
                Thread.sleep(5_000L * (attempt + 1))
            }
        }
        Gateway.log(this, "Could not report text $id: ${last?.message}")
    }

    // ---------------------------------------------------------------- sending one text

    /** Send a text from this phone. Returns null if it went, otherwise what went wrong. */
    private fun sendSms(to: String, text: String): String? {
        val sms: SmsManager = if (Build.VERSION.SDK_INT >= 31) {
            getSystemService(SmsManager::class.java)
        } else {
            @Suppress("DEPRECATION") SmsManager.getDefault()
        }
        val parts = sms.divideMessage(text)
        val action = "uk.eyedeation.reminders.sms.SENT." + System.nanoTime()
        val done = CountDownLatch(parts.size)
        val errors = Collections.synchronizedList(mutableListOf<String>())
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                if (resultCode != Activity.RESULT_OK) errors.add(describe(resultCode))
                done.countDown()
            }
        }
        val filter = IntentFilter(action)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        else @Suppress("UnspecifiedRegisterReceiverFlag") registerReceiver(receiver, filter)

        try {
            val sent = ArrayList<PendingIntent>()
            for (k in parts.indices) {
                sent.add(PendingIntent.getBroadcast(this, k, Intent(action).setPackage(packageName),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT))
            }
            if (parts.size == 1) sms.sendTextMessage(to, null, text, sent[0], null)
            else sms.sendMultipartTextMessage(to, null, parts, sent, null)
            if (!done.await(90, TimeUnit.SECONDS)) return "No answer from the phone network (timed out)"
            return if (errors.isEmpty()) null else errors.distinct().joinToString("; ")
        } catch (e: InterruptedException) {
            throw e
        } catch (e: Exception) {
            return e.message ?: "Could not send"
        } finally {
            try { unregisterReceiver(receiver) } catch (e: Exception) { /* already gone */ }
        }
    }

    private fun describe(code: Int): String = when (code) {
        SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "The phone network did not accept it"
        SmsManager.RESULT_ERROR_NO_SERVICE -> "No mobile signal"
        SmsManager.RESULT_ERROR_RADIO_OFF -> "Mobile network is off (aeroplane mode?)"
        SmsManager.RESULT_ERROR_NULL_PDU -> "The text could not be made"
        else -> "Error $code"
    }

    private fun appVersion(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "?"
    } catch (e: Exception) { "?" }
}
