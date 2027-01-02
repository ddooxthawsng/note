package com.thangdo.noteapp

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

class MainActivity : TauriActivity() {
  override val handleBackNavigation: Boolean = true
  private val updateInProgress = AtomicBoolean(false)
  private var currentWebView: WebView? = null

  private fun applySystemBarAppearance() {
    val nightMask = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
    val isNight = nightMask == Configuration.UI_MODE_NIGHT_YES
    val bgColor = if (isNight) Color.parseColor("#0F172A") else Color.parseColor("#F8F7F4")
    window.decorView.setBackgroundColor(bgColor)
    findViewById<View>(android.R.id.content)?.setBackgroundColor(bgColor)
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.isAppearanceLightStatusBars = !isNight
    controller.isAppearanceLightNavigationBars = !isNight
  }

  private fun isAllowedDownloadUrl(rawUrl: String): Boolean {
    return try {
      val uri = Uri.parse(rawUrl)
      if (!"https".equals(uri.scheme, ignoreCase = true)) return false
      val host = (uri.host ?: "").lowercase()
      val path = uri.path ?: ""
      if (host == "github.com") {
        path.startsWith("/ddooxthawsng/note/")
      } else {
        host == "objects.githubusercontent.com" ||
          host == "release-assets.githubusercontent.com" ||
          host.endsWith(".githubusercontent.com")
      }
    } catch (_: Exception) {
      false
    }
  }

  private fun emitUpdateEvent(
    state: String,
    percent: Int,
    downloadedMb: Double = 0.0,
    totalMb: Double = 0.0,
    message: String = ""
  ) {
    val payload = JSONObject()
      .put("state", state)
      .put("percent", percent)
      .put("downloadedMb", downloadedMb)
      .put("totalMb", totalMb)
      .put("message", message)
      .toString()
    runOnUiThread {
      currentWebView?.evaluateJavascript(
        "window.__faroApkUpdateEvent && window.__faroApkUpdateEvent($payload);",
        null
      )
    }
  }

  private fun isValidApkFile(file: File): Boolean {
    if (!file.exists() || file.length() <= 1_000_000L) return false
    val magic = ByteArray(4)
    FileInputStream(file).use { input ->
      if (input.read(magic) != 4) return false
    }
    return magic[0] == 0x50.toByte() &&
      magic[1] == 0x4B.toByte() &&
      magic[2] == 0x03.toByte() &&
      magic[3] == 0x04.toByte()
  }

  private fun launchApkInstaller(apkFile: File) {
    val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apkFile)
    val installIntent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, "application/vnd.android.package-archive")
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    startActivity(installIntent)
  }

  private fun downloadApkWithRedirects(initialUrl: String, outFile: File) {
    var currentUrl = initialUrl
    var redirects = 0
    while (redirects <= 5) {
      if (!isAllowedDownloadUrl(currentUrl)) {
        throw SecurityException("URL chuyển hướng không hợp lệ.")
      }
      val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 15_000
        readTimeout = 30_000
        setRequestProperty("User-Agent", "FARO-Android-Updater/${BuildConfig.VERSION_NAME}")
        setRequestProperty("Accept", "application/octet-stream,*/*")
      }
      try {
        val code = conn.responseCode
        if (code in 301..303 || code == 307 || code == 308) {
          val location = conn.getHeaderField("Location")
            ?: throw IllegalStateException("Thiếu Location khi chuyển hướng tải APK.")
          currentUrl = URL(URL(currentUrl), location).toString()
          redirects += 1
          continue
        }
        if (code !in 200..299) {
          throw IllegalStateException("Tải APK thất bại (HTTP $code).")
        }
        val totalBytes = conn.contentLengthLong
        val totalMb = if (totalBytes > 0L) totalBytes.toDouble() / (1024.0 * 1024.0) else 0.0
        var downloaded = 0L
        var lastEmitMs = 0L
        val buffer = ByteArray(32 * 1024)
        conn.inputStream.use { input ->
          FileOutputStream(outFile).use { output ->
            while (true) {
              val read = input.read(buffer)
              if (read == -1) break
              output.write(buffer, 0, read)
              downloaded += read
              val now = System.currentTimeMillis()
              if (now - lastEmitMs >= 200L) {
                lastEmitMs = now
                val pct = if (totalBytes > 0L) {
                  ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                } else {
                  0
                }
                val dlMb = downloaded.toDouble() / (1024.0 * 1024.0)
                emitUpdateEvent("downloading", pct, dlMb, totalMb, "Đang tải APK...")
              }
            }
            output.flush()
          }
        }
        val dlMb = downloaded.toDouble() / (1024.0 * 1024.0)
        emitUpdateEvent("downloading", 100, dlMb, if (totalMb > 0.0) totalMb else dlMb, "Đang kiểm tra tệp APK...")
        return
      } finally {
        conn.disconnect()
      }
    }
    throw IllegalStateException("Quá nhiều lần chuyển hướng khi tải APK.")
  }

  private inner class FaroAndroidUpdaterBridge {
    @JavascriptInterface
    fun getVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun openExternalUrl(url: String): Boolean {
      return try {
        val uri = Uri.parse(url)
        if (!"https".equals(uri.scheme, ignoreCase = true)) return false
        runOnUiThread {
          val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          startActivity(intent)
        }
        true
      } catch (_: Exception) {
        false
      }
    }

    @JavascriptInterface
    fun downloadAndInstall(url: String, tagName: String): String {
      if (!isAllowedDownloadUrl(url)) {
        return "ERR_INVALID_URL"
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
        runOnUiThread {
          val intent = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:$packageName")
          ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          startActivity(intent)
        }
        return "NEED_INSTALL_PERMISSION"
      }
      if (!updateInProgress.compareAndSet(false, true)) {
        return "BUSY"
      }
      val safeTag = tagName.ifBlank { "latest" }
      Thread {
        val updatesDir = File(cacheDir, "updates").apply { mkdirs() }
        val tmpFile = File(updatesDir, "faro-update.apk.tmp")
        val targetFile = File(updatesDir, "faro-update.apk")
        try {
          if (tmpFile.exists()) tmpFile.delete()
          emitUpdateEvent("downloading", 0, 0.0, 0.0, "Đang tải bản $safeTag...")
          downloadApkWithRedirects(url, tmpFile)
          if (!isValidApkFile(tmpFile)) {
            throw IllegalStateException("Tệp APK tải về không hợp lệ hoặc bị lỗi.")
          }
          if (targetFile.exists()) targetFile.delete()
          if (!tmpFile.renameTo(targetFile)) {
            tmpFile.copyTo(targetFile, overwrite = true)
            tmpFile.delete()
          }
          emitUpdateEvent("installing", 100, 0.0, 0.0, "Đang mở trình cài đặt Android...")
          runOnUiThread {
            try {
              launchApkInstaller(targetFile)
            } catch (err: Exception) {
              emitUpdateEvent("error", 0, 0.0, 0.0, err.message ?: "Không mở được trình cài đặt APK.")
            }
          }
        } catch (err: Exception) {
          if (tmpFile.exists()) tmpFile.delete()
          emitUpdateEvent("error", 0, 0.0, 0.0, err.message ?: "Lỗi tải bản cập nhật APK.")
        } finally {
          updateInProgress.set(false)
        }
      }.start()
      return "STARTED"
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    currentWebView = webView
    webView.addJavascriptInterface(FaroAndroidUpdaterBridge(), "FaroAndroidUpdater")
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applySystemBarAppearance()

    val contentView = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(contentView)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applySystemBarAppearance()
  }
}
