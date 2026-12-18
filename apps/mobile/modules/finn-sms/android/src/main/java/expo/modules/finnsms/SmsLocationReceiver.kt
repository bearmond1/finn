package expo.modules.finnsms

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.provider.Telephony
import androidx.core.content.ContextCompat
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class SmsLocationReceiver : BroadcastReceiver() {
  private data class IncomingSms(
    val sender: String,
    val receivedAtMs: Long,
    val smsTimestampMs: Long,
    val bodySnippet: String
  )

  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return

    val messages = try {
      Telephony.Sms.Intents.getMessagesFromIntent(intent)
    } catch (_: Throwable) {
      null
    }
    if (messages.isNullOrEmpty()) return

    val receivedAtMs = System.currentTimeMillis()
    val grouped = LinkedHashMap<String, Pair<Long, StringBuilder>>()
    for (msg in messages) {
      val sender = msg.displayOriginatingAddress?.trim()
        ?: msg.originatingAddress?.trim()
        ?: ""
      if (sender.isEmpty()) continue
      val key = sender.lowercase()
      val existing = grouped[key]
      val bodyPart = msg.messageBody ?: ""
      val ts = if (msg.timestampMillis > 0L) msg.timestampMillis else receivedAtMs
      if (existing == null) {
        grouped[key] = Pair(ts, StringBuilder(bodyPart))
      } else {
        existing.second.append(bodyPart)
      }
    }

    val matched = ArrayList<IncomingSms>()
    for ((_, pair) in grouped) {
      // Find original cased sender from messages matching this group
      val firstMsg = messages.firstOrNull {
        val s = (it.displayOriginatingAddress ?: it.originatingAddress ?: "").trim()
        s.isNotEmpty() && SmsLocationStore.isWatchedSender(context, s) &&
          (grouped[s.lowercase()] === pair)
      } ?: continue
      val sender = (firstMsg.displayOriginatingAddress ?: firstMsg.originatingAddress ?: "").trim()
      if (!SmsLocationStore.isWatchedSender(context, sender)) continue
      matched.add(
        IncomingSms(
          sender = sender,
          receivedAtMs = receivedAtMs,
          smsTimestampMs = pair.first,
          bodySnippet = SmsLocationStore.normalizeBodySnippet(pair.second.toString())
        )
      )
    }

    if (matched.isEmpty()) return

    val hasFine = ContextCompat.checkSelfPermission(
      context,
      Manifest.permission.ACCESS_FINE_LOCATION
    ) == PackageManager.PERMISSION_GRANTED
    val hasCoarse = ContextCompat.checkSelfPermission(
      context,
      Manifest.permission.ACCESS_COARSE_LOCATION
    ) == PackageManager.PERMISSION_GRANTED
    if (!hasFine && !hasCoarse) return

    val appContext = context.applicationContext
    val pendingResult = goAsync()
    val executor = Executors.newSingleThreadExecutor()

    executor.execute {
      try {
        val loc = captureCurrentOrRecentLocation(appContext)
        if (loc != null) {
          val acc = if (loc.hasAccuracy()) loc.accuracy else null
          for (sms in matched) {
            SmsLocationStore.recordCapturedLocation(
              context = appContext,
              sender = sms.sender,
              receivedAtMs = sms.receivedAtMs,
              smsTimestampMs = sms.smsTimestampMs,
              bodySnippet = sms.bodySnippet,
              latitude = loc.latitude,
              longitude = loc.longitude,
              accuracy = acc
            )
          }
        }
      } catch (_: Throwable) {
        // Never crash BroadcastReceiver in background
      } finally {
        pendingResult.finish()
        executor.shutdown()
      }
    }
  }

  @SuppressLint("MissingPermission")
  private fun captureCurrentOrRecentLocation(context: Context): Location? {
    val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
    val nowMs = System.currentTimeMillis()
    val lastKnown = getBestLastKnownLocation(lm, nowMs)

    // Fast path: already have a fresh, accurate fix (<= 45s old, <= 65m accuracy, allowing small clock skew)
    if (lastKnown != null) {
      val ageMs = nowMs - lastKnown.time
      val accOk = !lastKnown.hasAccuracy() || lastKnown.accuracy <= 65f
      if (kotlin.math.abs(ageMs) <= 45_000L && accOk) {
        return lastKnown
      }
    }

    // Request a single fresh fix on Android 11+ (API 30+) with strict 4.5s timeout
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val provider = pickCurrentLocationProvider(lm)
      if (provider != null) {
        val resultRef = AtomicReference<Location?>(null)
        val latch = CountDownLatch(1)
        val signal = CancellationSignal()
        try {
          // Use direct inline executor so callback never deadlocks behind latch.await()
          lm.getCurrentLocation(provider, signal, java.util.concurrent.Executor { it.run() }) { loc ->
            resultRef.set(loc)
            latch.countDown()
          }
          if (!latch.await(4500L, TimeUnit.MILLISECONDS)) {
            signal.cancel()
          }
        } catch (_: Throwable) {
          signal.cancel()
        }
        val fresh = resultRef.get()
        if (fresh != null) {
          return fresh
        }
      }
    }

    // Fallback: accept lastKnown if reasonably recent (<= 30 minutes, allowing small GPS clock skew)
    if (lastKnown != null) {
      val ageMs = nowMs - lastKnown.time
      if (ageMs >= -60_000L && ageMs <= 30L * 60L * 1000L) {
        return lastKnown
      }
    }
    return null
  }

  @SuppressLint("MissingPermission")
  private fun getBestLastKnownLocation(lm: LocationManager, nowMs: Long): Location? {
    val candidates = ArrayList<String>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      candidates.add(LocationManager.FUSED_PROVIDER)
    }
    candidates.add(LocationManager.GPS_PROVIDER)
    candidates.add(LocationManager.NETWORK_PROVIDER)
    candidates.add(LocationManager.PASSIVE_PROVIDER)

    var best: Location? = null
    for (provider in candidates) {
      val loc = try {
        lm.getLastKnownLocation(provider)
      } catch (_: Throwable) {
        null
      } ?: continue

      if (best == null) {
        best = loc
        continue
      }
      val locAge = nowMs - loc.time
      val bestAge = nowMs - best.time
      val significantlyNewer = locAge + 30_000L < bestAge
      val similarAgeBetterAccuracy =
        kotlin.math.abs(locAge - bestAge) <= 30_000L &&
          loc.hasAccuracy() &&
          (!best.hasAccuracy() || loc.accuracy < best.accuracy)
      if (significantlyNewer || similarAgeBetterAccuracy) {
        best = loc
      }
    }
    return best
  }

  private fun pickCurrentLocationProvider(lm: LocationManager): String? {
    val providers = try {
      lm.allProviders
    } catch (_: Throwable) {
      emptyList()
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && providers.contains(LocationManager.FUSED_PROVIDER)) {
      return LocationManager.FUSED_PROVIDER
    }
    if (providers.contains(LocationManager.GPS_PROVIDER) && lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
      return LocationManager.GPS_PROVIDER
    }
    if (providers.contains(LocationManager.NETWORK_PROVIDER) && lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
      return LocationManager.NETWORK_PROVIDER
    }
    return null
  }
}
