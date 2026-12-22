package expo.modules.posecamera

import android.Manifest
import android.media.MediaMetadataRetriever
import android.os.Build
import android.os.SystemClock
import com.google.mediapipe.tasks.vision.core.RunningMode
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Expo module entry point.
 *
 * - requestCameraPermission(): native runtime permission request.
 * - analyzeVideoAsync(path, {trimStartMs, trimEndMs, sampleHz}): sequential
 *   file analysis at 15 Hz (default) using MediaMetadataRetriever frame
 *   extraction + MediaPipe Pose Landmarker VIDEO mode. Runs off the JS thread,
 *   emits onAnalysisProgress, supports cancelVideoAnalysis().
 * - PoseCameraView: live preview + LIVE_STREAM inference + optional recording.
 */
class PoseCameraModule : Module() {
  private val analysisExecutor = Executors.newSingleThreadExecutor()
  private val cancelRequested = AtomicBoolean(false)
  private val analysisRunning = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("PoseCamera")
    Events("onAnalysisProgress")

    Function("isAvailable") { true }

    AsyncFunction("requestCameraPermission") { promise: Promise ->
      val permissions = appContext.permissions
      if (permissions == null) {
        promise.resolve(mapOf("status" to "denied", "granted" to false))
      } else {
        Permissions.askForPermissionsWithPermissionsManager(permissions, promise, Manifest.permission.CAMERA)
      }
    }

    Function("cancelVideoAnalysis") {
      cancelRequested.set(true)
    }

    // The bundled model file path is resolved in JS (expo-asset) and shared by
    // the view and the file analyzer.
    Function("setModelPath") { path: String ->
      modelPathHolder = path
    }

    AsyncFunction("analyzeVideoAsync") { path: String, options: Map<String, Any?>, promise: Promise ->
      if (!analysisRunning.compareAndSet(false, true)) {
        promise.reject("ERR_ANALYSIS_BUSY", "A video analysis is already running.", null)
        return@AsyncFunction
      }
      cancelRequested.set(false)
      val trimStartMs = (options["trimStartMs"] as? Number)?.toLong() ?: 0L
      val trimEndRaw = (options["trimEndMs"] as? Number)?.toLong()
      val sampleHz = ((options["sampleHz"] as? Number)?.toInt() ?: 15).coerceIn(1, 30)
      val cleanPath = path.removePrefix("file://")

      analysisExecutor.execute {
        try {
          val result = analyzeFile(cleanPath, trimStartMs, trimEndRaw, sampleHz)
          promise.resolve(result)
        } catch (error: Throwable) {
          promise.reject("ERR_VIDEO_ANALYSIS", error.message ?: "Video analysis failed", error)
        } finally {
          analysisRunning.set(false)
        }
      }
    }

    View(PoseCameraView::class) {
      Events("onPose", "onStatus", "onError")

      Prop("modelPath") { view: PoseCameraView, path: String ->
        view.setModelPath(path)
      }
      Prop("active") { view: PoseCameraView, value: Boolean ->
        view.setActive(value)
      }
      Prop("showSkeleton") { view: PoseCameraView, value: Boolean ->
        view.setShowSkeleton(value)
      }
      Prop("side") { view: PoseCameraView, value: String ->
        view.setSide(value)
      }
      Prop("exercise") { _: PoseCameraView, _: String ->
        // Reserved for per-exercise framing; landmark detection is exercise-agnostic.
      }
      AsyncFunction("startRecording") { view: PoseCameraView, path: String ->
        view.startRecording(path)
      }
      AsyncFunction("stopRecording") { view: PoseCameraView, promise: Promise ->
        view.stopRecording(promise)
      }
    }

    OnDestroy {
      cancelRequested.set(true)
      analysisExecutor.shutdownNow()
    }
  }

  private fun analyzeFile(
    path: String,
    trimStartMs: Long,
    trimEndMsRaw: Long?,
    sampleHz: Int
  ): Map<String, Any?> {
    val file = File(path)
    require(file.exists()) { "Video file not found" }
    val retriever = MediaMetadataRetriever()
    var landmarker: com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker? = null
    try {
      retriever.setDataSource(file.absolutePath)
      val durationMs = retriever
        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        ?.toLongOrNull() ?: 0L
      val rawWidth = retriever
        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
        ?.toIntOrNull() ?: 0
      val rawHeight = retriever
        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
        ?.toIntOrNull() ?: 0
      val rotation = retriever
        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)
        ?.toIntOrNull() ?: 0
      val hasVideo = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == "yes"
      require(hasVideo && rawWidth > 0 && rawHeight > 0 && durationMs > 0) {
        "The selected file has no decodable video track."
      }

      val trimmedStart = trimStartMs.coerceIn(0L, maxOf(0L, durationMs - 1))
      val trimmedEnd = (trimEndMsRaw ?: durationMs).coerceIn(trimmedStart + 1, durationMs)
      val windowMs = trimmedEnd - trimmedStart
      val stepMs = maxOf(1L, (1000.0 / sampleHz).toLong())
      val rotationNormalized = ((rotation % 360) + 360) % 360
      val rotatedDims = rotationNormalized == 90 || rotationNormalized == 270

      // Bound the working resolution for consistent inference cost on midrange devices.
      val maxDimension = 960
      val longSide = maxOf(rawWidth, rawHeight).toFloat()
      val scale = if (longSide > maxDimension) maxDimension / longSide else 1f
      val dstW = maxOf(2, (rawWidth * scale).toInt() and 0x7FFFFFFE)
      val dstH = maxOf(2, (rawHeight * scale).toInt() and 0x7FFFFFFE)
      val uprightW = if (rotatedDims) dstH else dstW
      val uprightH = if (rotatedDims) dstW else dstH

      landmarker = LandmarkerFactory.create(
        context = appContext.reactContext ?: throw IllegalStateException("React context unavailable"),
        modelPath = modelPathHolder,
        runningMode = RunningMode.VIDEO
      )

      val frames = ArrayList<Map<String, Any?>>()
      val warnings = ArrayList<String>()
      var sampled = 0
      var missingFrames = 0
      var t = trimmedStart
      var relativeMs = 0L
      val startedAt = SystemClock.elapsedRealtime()
      var lastProgressEmit = 0L

      while (t < trimmedEnd) {
        if (cancelRequested.get()) {
          return mapOf(
            "frames" to frames,
            "durationMs" to windowMs,
            "width" to uprightW,
            "height" to uprightH,
            "rotationDeg" to rotationNormalized,
            "warnings" to warnings,
            "cancelled" to true
          )
        }
        val frame = try {
          retriever.getScaledFrameAtTime(t * 1000L, MediaMetadataRetriever.OPTION_CLOSEST, dstW, dstH)
        } catch (_: Throwable) {
          null
        }
        if (frame == null) {
          missingFrames += 1
        } else {
          val upright = frame.upright(rotationNormalized)
          if (upright !== frame) frame.recycle()
          val mpImage = mpImageOf(upright)
          // Presentation timestamp relative to trim start; monotonic by construction.
          val result = landmarker.detectForVideo(mpImage, relativeMs)
          val payload = HashMap<String, Any?>()
          payload["timestampNs"] = relativeMs * 1_000_000L
          payload["width"] = upright.width
          payload["height"] = upright.height
          payload["rotationDeg"] = rotationNormalized
          val landmarks = resultToLandmarkList(result)
          payload["subjectId"] = if (landmarks.isEmpty()) null else "subject-1"
          payload["landmarks"] = landmarks
          frames.add(payload)
          upright.recycle()
          sampled += 1
        }
        t += stepMs
        relativeMs += stepMs

        val now = SystemClock.elapsedRealtime()
        if (now - lastProgressEmit >= 150) {
          lastProgressEmit = now
          val progress = ((t - trimmedStart).toDouble() / windowMs.toDouble()).coerceIn(0.0, 1.0)
          sendEvent(
            "onAnalysisProgress",
            mapOf("progress" to progress, "sampledFrames" to sampled)
          )
        }
      }

      if (missingFrames > 0) {
        warnings.add("$missingFrames frame(s) could not be extracted and were skipped.")
      }
      val elapsed = SystemClock.elapsedRealtime() - startedAt
      if (sampled == 0) {
        warnings.add("No frames could be decoded from the selected range.")
      }
      sendEvent("onAnalysisProgress", mapOf("progress" to 1.0, "sampledFrames" to sampled))
      return mapOf(
        "frames" to frames,
        "durationMs" to windowMs,
        "width" to uprightW,
        "height" to uprightH,
        "rotationDeg" to rotationNormalized,
        "warnings" to warnings,
        "cancelled" to false,
        "elapsedMs" to elapsed
      )
    } finally {
      try {
        landmarker?.close()
      } catch (_: Throwable) {
      }
      try {
        retriever.release()
      } catch (_: Throwable) {
      }
    }
  }

  // Set via setModelPath(path) before analyzeVideoAsync.
  @Volatile
  private var modelPathHolder: String = ""
}
