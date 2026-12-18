package expo.modules.finnsms

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

object SmsLocationStore {
  private const val PREFS_NAME = "finn_sms_prefs"
  private const val KEY_WATCHED_SENDERS = "watched_senders"
  private const val KEY_CAPTURED_LOCATIONS = "captured_locations"
  private const val MAX_ENTRIES = 250
  private const val MAX_AGE_MS = 30L * 24L * 60L * 60L * 1000L

  private val lock = Any()

  fun normalizeBodySnippet(body: String): String {
    return body.replace(Regex("\\s+"), " ").trim().lowercase().take(120)
  }

  fun setWatchedSenders(context: Context, senders: List<String>) {
    synchronized(lock) {
      val normalized = senders
        .map { it.trim().lowercase() }
        .filter { it.isNotEmpty() }
        .toSet()
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      prefs.edit().putStringSet(KEY_WATCHED_SENDERS, normalized).apply()
    }
  }

  fun isWatchedSender(context: Context, address: String): Boolean {
    val clean = address.trim().lowercase()
    if (clean.isEmpty()) return false
    synchronized(lock) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val set = prefs.getStringSet(KEY_WATCHED_SENDERS, emptySet()) ?: emptySet()
      return set.contains(clean)
    }
  }

  fun recordCapturedLocation(
    context: Context,
    sender: String,
    receivedAtMs: Long,
    smsTimestampMs: Long,
    bodySnippet: String,
    latitude: Double,
    longitude: Double,
    accuracy: Float?
  ) {
    if (!latitude.isFinite() || !longitude.isFinite()) return
    synchronized(lock) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val raw = prefs.getString(KEY_CAPTURED_LOCATIONS, "[]") ?: "[]"
      val existing = try {
        JSONArray(raw)
      } catch (_: Throwable) {
        JSONArray()
      }

      val cutoff = System.currentTimeMillis() - MAX_AGE_MS
      val kept = ArrayList<JSONObject>(existing.length() + 1)
      for (i in 0 until existing.length()) {
        val obj = existing.optJSONObject(i) ?: continue
        if (obj.optLong("receivedAtMs", 0L) >= cutoff) {
          kept.add(obj)
        }
      }

      val entry = JSONObject().apply {
        put("sender", sender.trim())
        put("receivedAtMs", receivedAtMs)
        put("smsTimestampMs", smsTimestampMs)
        put("bodySnippet", bodySnippet)
        put("latitude", latitude)
        put("longitude", longitude)
        if (accuracy != null) {
          put("accuracy", accuracy.toDouble())
        } else {
          put("accuracy", JSONObject.NULL)
        }
      }
      kept.add(entry)

      val startIdx = if (kept.size > MAX_ENTRIES) kept.size - MAX_ENTRIES else 0
      val out = JSONArray()
      for (i in startIdx until kept.size) {
        out.put(kept[i])
      }
      prefs.edit().putString(KEY_CAPTURED_LOCATIONS, out.toString()).commit()
    }
  }

  fun getCapturedLocations(context: Context): List<Map<String, Any?>> {
    synchronized(lock) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val raw = prefs.getString(KEY_CAPTURED_LOCATIONS, "[]") ?: "[]"
      val arr = try {
        JSONArray(raw)
      } catch (_: Throwable) {
        JSONArray()
      }

      val cutoff = System.currentTimeMillis() - MAX_AGE_MS
      val list = ArrayList<Map<String, Any?>>(arr.length())
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val receivedAtMs = obj.optLong("receivedAtMs", 0L)
        if (receivedAtMs < cutoff) continue
        val lat = obj.optDouble("latitude", Double.NaN)
        val lon = obj.optDouble("longitude", Double.NaN)
        if (!lat.isFinite() || !lon.isFinite()) continue
        val accVal: Double? = if (obj.isNull("accuracy")) {
          null
        } else {
          val a = obj.optDouble("accuracy", Double.NaN)
          if (a.isFinite()) a else null
        }
        list.add(
          mapOf(
            "sender" to obj.optString("sender", ""),
            "receivedAtMs" to receivedAtMs.toDouble(),
            "smsTimestampMs" to obj.optLong("smsTimestampMs", receivedAtMs).toDouble(),
            "bodySnippet" to obj.optString("bodySnippet", ""),
            "latitude" to lat,
            "longitude" to lon,
            "accuracy" to accVal
          )
        )
      }
      return list
    }
  }
}
