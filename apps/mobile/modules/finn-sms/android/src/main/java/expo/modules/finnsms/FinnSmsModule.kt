package expo.modules.finnsms

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FinnSmsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun ensureReadSmsPermission() {
    val granted = ContextCompat.checkSelfPermission(
      context,
      Manifest.permission.READ_SMS
    ) == PackageManager.PERMISSION_GRANTED
    if (!granted) {
      throw CodedException("ERR_SMS_PERMISSION", "READ_SMS permission is not granted.", null)
    }
  }

  private data class ThreadAccumulator(
    val threadId: String,
    val address: String,
    var messageCount: Int,
    var unreadCount: Int,
    val latestDateMs: Double,
    val latestBody: String,
    val sampleBodies: MutableList<String>
  )

  override fun definition() = ModuleDefinition {
    Name("FinnSms")

    AsyncFunction("listThreads") { maxScan: Int ->
      ensureReadSmsPermission()
      val safeLimit = maxScan.coerceIn(100, 6000)
      val uri = Uri.parse("content://sms/inbox")
      val projection = arrayOf("_id", "thread_id", "address", "body", "date", "read")

      val grouped = LinkedHashMap<String, ThreadAccumulator>()

      context.contentResolver.query(
        uri,
        projection,
        null,
        null,
        "date DESC"
      )?.use { cursor ->
        val idxThread = cursor.getColumnIndex("thread_id")
        val idxAddr = cursor.getColumnIndex("address")
        val idxBody = cursor.getColumnIndex("body")
        val idxDate = cursor.getColumnIndex("date")
        val idxRead = cursor.getColumnIndex("read")

        var scanned = 0
        while (cursor.moveToNext() && scanned < safeLimit) {
          scanned++
          val rawThreadId = if (idxThread >= 0 && !cursor.isNull(idxThread)) cursor.getString(idxThread) ?: "" else ""
          val rawAddress = if (idxAddr >= 0 && !cursor.isNull(idxAddr)) cursor.getString(idxAddr) ?: "" else ""
          val body = if (idxBody >= 0 && !cursor.isNull(idxBody)) cursor.getString(idxBody) ?: "" else ""
          val dateMs = if (idxDate >= 0 && !cursor.isNull(idxDate)) cursor.getLong(idxDate).toDouble() else 0.0
          val isRead = if (idxRead >= 0 && !cursor.isNull(idxRead)) cursor.getInt(idxRead) != 0 else true

          val trimmedAddr = rawAddress.trim()
          val displayAddr = if (trimmedAddr.isNotEmpty()) trimmedAddr else "Unknown"
          val key = if (trimmedAddr.isNotEmpty()) {
            "addr:${trimmedAddr.uppercase()}"
          } else {
            "thread:$rawThreadId"
          }

          val existing = grouped[key]
          if (existing == null) {
            grouped[key] = ThreadAccumulator(
              threadId = rawThreadId,
              address = displayAddr,
              messageCount = 1,
              unreadCount = if (isRead) 0 else 1,
              latestDateMs = dateMs,
              latestBody = body,
              sampleBodies = mutableListOf(body)
            )
          } else {
            existing.messageCount += 1
            if (!isRead) existing.unreadCount += 1
            if (existing.sampleBodies.size < 4) {
              existing.sampleBodies.add(body)
            }
          }
        }
      }

      grouped.values.map { acc ->
        mapOf(
          "threadId" to acc.threadId,
          "address" to acc.address,
          "messageCount" to acc.messageCount,
          "unreadCount" to acc.unreadCount,
          "latestDateMs" to acc.latestDateMs,
          "latestBody" to acc.latestBody,
          "sampleBodies" to acc.sampleBodies
        )
      }
    }

    AsyncFunction("listMessages") { threadId: String, address: String, sinceDateMs: Double, limit: Int ->
      ensureReadSmsPermission()
      val safeLimit = limit.coerceIn(1, 3000)
      val minDate = sinceDateMs.toLong().coerceAtLeast(0L)
      val uri = Uri.parse("content://sms/inbox")
      val projection = arrayOf("_id", "thread_id", "address", "body", "date", "date_sent")

      val targetAddr = address.trim()
      val targetThread = threadId.trim()
      val results = ArrayList<Map<String, Any?>>()

      context.contentResolver.query(
        uri,
        projection,
        "date >= ?",
        arrayOf(minDate.toString()),
        "date DESC"
      )?.use { cursor ->
        val idxId = cursor.getColumnIndex("_id")
        val idxThread = cursor.getColumnIndex("thread_id")
        val idxAddr = cursor.getColumnIndex("address")
        val idxBody = cursor.getColumnIndex("body")
        val idxDate = cursor.getColumnIndex("date")
        val idxDateSent = cursor.getColumnIndex("date_sent")

        while (cursor.moveToNext() && results.size < safeLimit) {
          val rowThread = if (idxThread >= 0 && !cursor.isNull(idxThread)) cursor.getString(idxThread)?.trim() ?: "" else ""
          val rowAddr = if (idxAddr >= 0 && !cursor.isNull(idxAddr)) cursor.getString(idxAddr)?.trim() ?: "" else ""

          val addrMatches = targetAddr.isNotEmpty() && rowAddr.equals(targetAddr, ignoreCase = true)
          val threadMatches = targetAddr.isEmpty() && targetThread.isNotEmpty() && rowThread == targetThread
          val exactThreadAndEmptyAddr = targetThread.isNotEmpty() && rowThread == targetThread && rowAddr.equals(targetAddr, ignoreCase = true)

          if (addrMatches || threadMatches || exactThreadAndEmptyAddr) {
            val idStr = if (idxId >= 0 && !cursor.isNull(idxId)) cursor.getLong(idxId).toString() else ""
            val body = if (idxBody >= 0 && !cursor.isNull(idxBody)) cursor.getString(idxBody) ?: "" else ""
            val dateMs = if (idxDate >= 0 && !cursor.isNull(idxDate)) cursor.getLong(idxDate).toDouble() else 0.0
            val dateSentMs = if (idxDateSent >= 0 && !cursor.isNull(idxDateSent)) cursor.getLong(idxDateSent).toDouble() else dateMs

            results.add(
              mapOf(
                "id" to idStr,
                "threadId" to rowThread,
                "address" to rowAddr,
                "body" to body,
                "dateMs" to dateMs,
                "dateSentMs" to dateSentMs
              )
            )
          }
        }
      }

      // Return in chronological order (oldest -> newest) so balance deltas & reversal pairing work sequentially
      results.asReversed()
    }

    AsyncFunction("setWatchedSenders") { senders: List<String> ->
      SmsLocationStore.setWatchedSenders(context.applicationContext, senders)
    }

    AsyncFunction("getCapturedLocations") {
      SmsLocationStore.getCapturedLocations(context.applicationContext)
    }
  }
}
