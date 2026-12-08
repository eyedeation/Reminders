package uk.eyedeation.reminders.sms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After the phone restarts (or the app is updated), carry on sending texts if it was switched on. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (Gateway.enabled(context) && Gateway.key(context).isNotBlank()) {
            GatewayService.start(context)
        }
    }
}
