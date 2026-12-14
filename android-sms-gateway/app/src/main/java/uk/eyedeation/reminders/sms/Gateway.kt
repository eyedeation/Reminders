package uk.eyedeation.reminders.sms

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Settings, the status shown on screen, and calls to the Reminders database.
 *
 * The phone signs in with its key only (no staff login), like Virtual Waiter's print bridge:
 *   rm_sms_next(key)            -> the texts waiting to go (marked as "sending")
 *   rm_sms_done(key, id, ok)    -> how each one went
 */
object Gateway {
    // The same Supabase project and public key as the Reminders website (js/config.js).
    // "Connect THIS phone" on the website fills these in, so they rarely need changing.
    const val DEFAULT_URL = "https://qbofismwnhpugckwelir.supabase.co"
    const val DEFAULT_ANON = "sb_publishable_-NJbvcRmiAE92DwY03j8aQ_kP66uxjA"

    fun prefs(c: Context): SharedPreferences = c.getSharedPreferences("gateway", Context.MODE_PRIVATE)
    fun url(c: Context): String = (prefs(c).getString("url", DEFAULT_URL) ?: DEFAULT_URL).trimEnd('/')
    fun anon(c: Context): String = prefs(c).getString("anon", DEFAULT_ANON) ?: DEFAULT_ANON
    fun key(c: Context): String = prefs(c).getString("key", "") ?: ""
    fun enabled(c: Context): Boolean = prefs(c).getBoolean("enabled", false)

    fun setStatus(c: Context, text: String) {
        prefs(c).edit().putString("status", text).putLong("statusAt", System.currentTimeMillis()).apply()
    }

    /** Keep the last 40 lines of what happened, newest first. */
    fun log(c: Context, line: String) {
        val p = prefs(c)
        val time = SimpleDateFormat("dd MMM HH:mm:ss", Locale.UK).format(Date())
        val old = (p.getString("log", "") ?: "").lines().filter { it.isNotBlank() }.take(39)
        p.edit().putString("log", (listOf("$time  $line") + old).joinToString("\n")).apply()
    }

    /** Count the texts sent today. */
    fun countSent(c: Context) {
        val p = prefs(c)
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.UK).format(Date())
        val n = if (p.getString("sentDay", "") == today) p.getInt("sentCount", 0) else 0
        p.edit().putString("sentDay", today).putInt("sentCount", n + 1).apply()
    }

    fun sentToday(c: Context): Int {
        val p = prefs(c)
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.UK).format(Date())
        return if (p.getString("sentDay", "") == today) p.getInt("sentCount", 0) else 0
    }

    /**
     * Swap a connection code (from the practice's set-up link) for this phone's own key.
     * Saves the key and switches sending on. Returns the practice name. Runs on a background thread.
     */
    fun pair(c: Context, code: String, info: String): String {
        val reply = JSONObject(rpc(c, "rm_sms_pair", JSONObject().put("p_code", code).put("p_info", info)))
        val error = reply.optString("error", "")
        if (error.isNotBlank()) throw RuntimeException(error)
        val key = reply.getString("key")
        val practice = reply.optString("practice", "")
        prefs(c).edit().putString("key", key).putString("practice", practice).putBoolean("enabled", true).apply()
        return practice
    }

    /** Call a database function (Supabase RPC) with the public key. Returns the reply as text. */
    fun rpc(c: Context, name: String, body: JSONObject): String {
        val conn = URL("${url(c)}/rest/v1/rpc/$name").openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 20_000
            conn.readTimeout = 30_000
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("apikey", anon(c))
            // an old-style anon key (a JWT) also goes in Authorization; the new sb_publishable_ keys don't
            if (anon(c).startsWith("eyJ")) conn.setRequestProperty("Authorization", "Bearer ${anon(c)}")
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            if (code !in 200..299) {
                val msg = try { JSONObject(text).optString("message", text) } catch (e: Exception) { text }
                throw RuntimeException(if (msg.isBlank()) "HTTP $code" else msg)
            }
            return text
        } finally {
            conn.disconnect()
        }
    }
}
