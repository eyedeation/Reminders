package uk.eyedeation.reminders.sms

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/**
 * The one screen: is this phone connected to a practice, is it sending, and the
 * buttons to connect it, allow texts and keep it running.
 */
class MainActivity : Activity() {

    private val navy = Color.parseColor("#14213D")
    private val orange = Color.parseColor("#FF6B35")
    private lateinit var practiceView: TextView
    private lateinit var statusView: TextView
    private lateinit var sentView: TextView
    private lateinit var logView: TextView
    private lateinit var onOff: Button
    private lateinit var allow: Button
    private lateinit var battery: Button
    private lateinit var keyBox: EditText
    private val ui = Handler(Looper.getMainLooper())
    private val refresher = object : Runnable {
        override fun run() { refresh(); ui.postDelayed(this, 2000) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = "Reminders SMS"
        setContentView(build())
        handleSetupLink(intent)
        askPermissions()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleSetupLink(intent)
    }

    override fun onResume() { super.onResume(); ui.post(refresher) }
    override fun onPause() { super.onPause(); ui.removeCallbacks(refresher) }

    // ---------------------------------------------------------------- the screen

    private fun build(): ScrollView {
        val pad = dp(16)
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad) }
        fun text(size: Float, bold: Boolean = false, color: Int = Color.DKGRAY) = TextView(this).apply {
            textSize = size; setTextColor(color); if (bold) setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(4), 0, dp(4))
        }
        fun button(label: String, main: Boolean = false, click: () -> Unit) = Button(this).apply {
            text = label; isAllCaps = false
            if (main) { setBackgroundColor(navy); setTextColor(Color.WHITE) }
            setOnClickListener { click() }
            layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(8) }
        }

        col.addView(text(22f, true, navy).apply { text = "Reminders SMS" })
        col.addView(text(14f).apply { text = "Sends your practice's reminder texts from this phone. Keep it plugged in, switched on and with signal." })

        practiceView = text(18f, true, navy)
        statusView = text(15f)
        sentView = text(15f, true, orange)
        col.addView(practiceView); col.addView(statusView); col.addView(sentView)

        onOff = button("", true) {
            val p = Gateway.prefs(this)
            if (Gateway.enabled(this)) {
                p.edit().putBoolean("enabled", false).apply()
                GatewayService.stop(this)
            } else {
                if (Gateway.key(this).isBlank()) { toast("Connect it to the practice first (below)."); return@button }
                p.edit().putBoolean("enabled", true).apply()
                GatewayService.start(this)
            }
            refresh()
        }
        col.addView(onOff)

        allow = button("Allow this app to send texts") { askPermissions() }
        col.addView(allow)
        battery = button("Keep running in the background (battery: unrestricted)") { askBattery() }
        col.addView(battery)

        col.addView(text(16f, true, navy).apply { text = "\nConnect to the practice"; })
        col.addView(text(14f).apply {
            text = "Go back to the set-up page from your practice's link and tap \"Connect this phone\". " +
                "Or type the connection code from that page here:"
        })
        keyBox = EditText(this).apply {
            hint = "e.g. K7MP-4QX2"; setSingleLine()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
        }
        col.addView(keyBox)
        col.addView(button("Connect") {
            val k = keyBox.text.toString().trim()
            when {
                k.startsWith("rmsms_") -> connect(null, null, k)
                k.replace(Regex("[^A-Za-z0-9]"), "").length == 8 -> pairCode(k)
                else -> toast("The connection code has 8 letters and numbers, like K7MP-4QX2.")
            }
        })

        col.addView(text(16f, true, navy).apply { text = "\nWhat has happened" })
        logView = text(12f).apply { typeface = Typeface.MONOSPACE; gravity = Gravity.START }
        col.addView(logView)
        col.addView(text(12f).apply { text = "\nReminders SMS ${appVersion()} · EyeDeation" })

        return ScrollView(this).apply { addView(col) }
    }

    private fun refresh() {
        val p = Gateway.prefs(this)
        val on = Gateway.enabled(this)
        val practice = p.getString("practice", "") ?: ""
        practiceView.text = if (Gateway.key(this).isBlank()) "Not connected to a practice yet"
            else if (practice.isBlank()) "Connected (waiting for the first check)" else practice
        statusView.text = if (on) p.getString("status", "Starting...") else "Switched off - texts are NOT being sent"
        sentView.text = "${Gateway.sentToday(this)} text(s) sent today"
        onOff.text = if (on) "Stop sending texts" else "Start sending texts"
        allow.visibility = if (missingPermissions().isEmpty()) android.view.View.GONE else android.view.View.VISIBLE
        val pm = getSystemService(PowerManager::class.java)
        battery.visibility = if (pm.isIgnoringBatteryOptimizations(packageName)) android.view.View.GONE else android.view.View.VISIBLE
        logView.text = p.getString("log", "") ?: ""
    }

    // ---------------------------------------------------------------- connecting

    /** rmsms://pair?code=K7MP4QX2 (the set-up page) or rmsms://setup?url=...&anon=...&key=... (older links). */
    private fun handleSetupLink(i: Intent?) {
        val data: Uri = i?.data ?: return
        if (data.scheme != "rmsms") return
        if (data.host == "pair") {
            val code = data.getQueryParameter("code") ?: ""
            if (code.isBlank()) toast("That link has no connection code in it.") else pairCode(code)
            return
        }
        if (data.host != "setup") return
        val key = data.getQueryParameter("key") ?: ""
        if (!key.startsWith("rmsms_")) { toast("That link has no key in it."); return }
        connect(data.getQueryParameter("url"), data.getQueryParameter("anon"), key)
    }

    private fun connect(url: String?, anon: String?, key: String) {
        val e = Gateway.prefs(this).edit().putString("key", key).putBoolean("enabled", true).putString("practice", "")
        if (!url.isNullOrBlank() && url.startsWith("https://")) e.putString("url", url)
        if (!anon.isNullOrBlank()) e.putString("anon", anon)
        e.apply()
        Gateway.log(this, "Connected with a new key")
        restartSending()
        toast("Connected - texts will be sent from this phone.")
        askPermissions()
    }

    /** Swap a connection code for this phone's key (over the internet, so not on the screen's thread). */
    private fun pairCode(code: String) {
        toast("Connecting...")
        val info = "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} · app ${appVersion()}"
        Thread {
            try {
                val practice = Gateway.pair(this, code, info)
                runOnUiThread {
                    Gateway.log(this, "Connected to $practice")
                    if (::keyBox.isInitialized) keyBox.setText("")
                    restartSending()
                    toast("Connected to $practice - its reminder texts will be sent from this phone.")
                    askPermissions()
                    refresh()
                }
            } catch (e: Exception) {
                val msg = e.message ?: "Could not connect - check this phone has internet."
                runOnUiThread { toast(msg); Gateway.log(this, "Could not connect: $msg") }
            }
        }.start()
    }

    private fun restartSending() {
        GatewayService.stop(this)
        ui.postDelayed({ GatewayService.start(this) }, 500)
    }

    private fun appVersion(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: ""
    } catch (e: Exception) { "" }

    // ---------------------------------------------------------------- permissions

    private fun missingPermissions(): List<String> {
        val want = mutableListOf(Manifest.permission.SEND_SMS)
        if (Build.VERSION.SDK_INT >= 33) want.add(Manifest.permission.POST_NOTIFICATIONS)
        return want.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
    }

    private fun askPermissions() {
        val missing = missingPermissions()
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 1)
    }

    private fun askBattery() {
        try {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            toast("Without permission to send texts, this phone can't send the reminders.")
        }
        refresh()
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_LONG).show()
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
}
