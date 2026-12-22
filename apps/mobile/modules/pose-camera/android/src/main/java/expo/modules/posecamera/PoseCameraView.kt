package expo.modules.posecamera

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.ViewGroup
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Native camera preview + MediaPipe Pose Landmarker (LIVE_STREAM) + optional
 * silent video recording via CameraX.
 *
 * Frame flow: CameraX ImageAnalysis (YUV -> Bitmap) -> upright rotation ->
 * MPImage -> detectAsync (single inference in flight, <= 15 Hz) -> compact
 * landmark list emitted to JS. Pixel buffers never cross the bridge.
 */
@SuppressLint("ViewConstructor")
class PoseCameraView(context: android.content.Context, appContext: AppContext) : ExpoView(context, appContext) {
  val onPose by EventDispatcher<Map<String, Any?>>()
  val onStatus by EventDispatcher<Map<String, Any?>>()
  val onError by EventDispatcher<Map<String, Any?>>()

  private val previewView = PreviewView(context)
  private val mainHandler = Handler(Looper.getMainLooper())
  private val analysisExecutor: ExecutorService = Executors.newSingleThreadExecutor()
  private val recordingExecutor: ExecutorService = Executors.newSingleThreadExecutor()

  private var cameraProvider: ProcessCameraProvider? = null
  private var videoCapture: VideoCapture<Recorder>? = null
  private var landmarker: PoseLandmarker? = null
  private var modelPath: String = ""
  private var active: Boolean = false
  private var showSkeleton: Boolean = true
  private var side: String = "RIGHT"

  private val inferenceBusy = AtomicBoolean(false)
  private val pendingFrame = AtomicReference<PendingFrame?>(null)
  private var lastSubmittedNs = 0L
  private var lastErrorAtMs = 0L

  private var activeRecording: Recording? = null
  private var stopPromise: Promise? = null
  private var recordingStartedAtNs = 0L
  private var recordingPath: String? = null
  private var destroyed = false

  init {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    previewView.layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    previewView.implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    previewView.scaleType = PreviewView.ScaleType.FILL_CENTER
    addView(previewView)
  }

  fun setModelPath(path: String) {
    if (path == modelPath) return
    modelPath = path
    if (path.isNotEmpty()) {
      ensureCamera()
    }
  }

  fun setActive(value: Boolean) {
    val wasActive = active
    active = value
    if (value && !wasActive) {
      ensureLandmarker()
    }
    emitStatus()
  }

  fun setShowSkeleton(value: Boolean) {
    showSkeleton = value
  }

  fun setSide(value: String) {
    side = value
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    destroyed = false
    ensureCamera()
  }

  override fun onDetachedFromWindow() {
    cleanup()
    super.onDetachedFromWindow()
  }

  private fun emitStatus(message: String? = null) {
    val payload = HashMap<String, Any?>()
    payload["permission"] = if (hasCameraPermission()) "granted" else "undetermined"
    payload["running"] = cameraProvider != null && landmarker != null
    payload["modelReady"] = landmarker != null
    payload["recording"] = activeRecording != null
    if (message != null) payload["message"] = message
    onStatus(payload)
  }

  private fun hasCameraPermission(): Boolean =
    ContextCompat.checkSelfPermission(context, android.Manifest.permission.CAMERA) ==
      android.content.pm.PackageManager.PERMISSION_GRANTED

  private fun ensureLandmarker() {
    if (landmarker != null || modelPath.isEmpty() || destroyed) return
    try {
      landmarker = LandmarkerFactory.create(
        context = context,
        modelPath = modelPath,
        runningMode = RunningMode.LIVE_STREAM,
        resultListener = { result, _ ->
          val meta = pendingFrame.getAndSet(null)
          inferenceBusy.set(false)
          if (meta != null) {
            val payload = HashMap<String, Any?>()
            payload["timestampNs"] = meta.timestampNs
            payload["width"] = meta.width
            payload["height"] = meta.height
            payload["rotationDeg"] = meta.rotationDeg
            val landmarks = resultToLandmarkList(result)
            payload["subjectId"] = if (landmarks.isEmpty()) null else "subject-1"
            payload["landmarks"] = landmarks
            if (!destroyed) onPose(payload)
            meta.bitmap.recycle()
          }
        },
        errorListener = { error ->
          val meta = pendingFrame.getAndSet(null)
          inferenceBusy.set(false)
          meta?.bitmap?.recycle()
          reportError("pose_inference_error: ${error.message}")
        }
      )
      emitStatus()
    } catch (error: Throwable) {
      reportError("model_load_failed: ${error.message}")
    }
  }

  private fun reportError(message: String) {
    val now = SystemClock.elapsedRealtime()
    if (now - lastErrorAtMs < 1000) return
    lastErrorAtMs = now
    Log.w("PoseCamera", message)
    onError(mapOf("message" to message))
  }

  @androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
  private fun ensureCamera() {
    if (destroyed || cameraProvider != null || modelPath.isEmpty() || !isAttachedToWindow) return
    val lifecycleOwner = appContext.currentActivity as? LifecycleOwner
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      if (destroyed || !isAttachedToWindow) return@addListener
      try {
        val provider = future.get()
        cameraProvider = provider
        val preview = Preview.Builder().build().also {
          it.setSurfaceProvider(previewView.surfaceProvider)
        }
        val analysis = ImageAnalysis.Builder()
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .setTargetResolution(android.util.Size(1280, 720))
          .build()
        analysis.setAnalyzer(analysisExecutor) { image -> analyzeImage(image) }
        val recorder = Recorder.Builder()
          .setQualitySelector(
            QualitySelector.from(Quality.HD, FallbackStrategy.lowerQualityOrHigherThan(Quality.HD))
          )
          .build()
        val capture = VideoCapture.withOutput(recorder)
        videoCapture = capture
        provider.unbindAll()
        if (lifecycleOwner != null) {
          provider.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis, capture)
        } else {
          provider.bindToLifecycle(
            (context as? LifecycleOwner) ?: return@addListener,
            CameraSelector.DEFAULT_BACK_CAMERA,
            preview,
            analysis,
            capture
          )
        }
        if (active) ensureLandmarker()
        emitStatus()
      } catch (error: Throwable) {
        reportError("camera_start_failed: ${error.message}")
      }
    }, ContextCompat.getMainExecutor(context))
  }

  private fun analyzeImage(image: ImageProxy) {
    try {
      if (!active || destroyed) return
      val lm = landmarker ?: return
      val nowNs = SystemClock.elapsedRealtimeNanos()
      if (nowNs - lastSubmittedNs < SAMPLE_INTERVAL_NS) return
      if (!inferenceBusy.compareAndSet(false, true)) return
      lastSubmittedNs = nowNs
      val rotation = image.imageInfo.rotationDegrees
      val raw: Bitmap = image.toBitmap()
      val upright = raw.upright(rotation)
      if (upright !== raw) raw.recycle()
      pendingFrame.set(PendingFrame(nowNs, rotation, upright.width, upright.height, upright))
      val timestampMs = nowNs / 1_000_000L
      lm.detectAsync(mpImageOf(upright), timestampMs)
    } catch (error: Throwable) {
      val meta = pendingFrame.getAndSet(null)
      inferenceBusy.set(false)
      meta?.bitmap?.recycle()
      reportError("frame_processing_failed: ${error.message}")
    } finally {
      image.close()
    }
  }

  /* --------------------------- recording --------------------------- */

  fun startRecording(path: String) {
    if (activeRecording != null) throw IllegalStateException("Recording already in progress")
    val capture = videoCapture ?: throw IllegalStateException("Camera is not ready")
    val file = File(path.removePrefix("file://"))
    file.parentFile?.mkdirs()
    val options = FileOutputOptions.Builder(file).build()
    recordingStartedAtNs = SystemClock.elapsedRealtimeNanos()
    recordingPath = file.absolutePath
    val pending = capture.output
      .prepareRecording(context, options)
      .start(ContextCompat.getMainExecutor(context)) { event ->
        when (event) {
          is VideoRecordEvent.Status -> Unit
          is VideoRecordEvent.Finalize -> {
            val promise = stopPromise
            stopPromise = null
            activeRecording = null
            val outPath = recordingPath
            recordingPath = null
            if (event.hasError() && promise != null) {
              promise.reject("ERR_RECORDING", "Recording failed with code ${event.error}", null)
            } else if (promise != null) {
              val durationMs = event.recordingStats.recordedDurationNanos / 1_000_000L
              promise.resolve(mapOf("path" to (outPath ?: file.absolutePath), "durationMs" to durationMs))
            }
            emitStatus()
          }
          else -> Unit
        }
      }
    activeRecording = pending
    emitStatus()
  }

  fun stopRecording(promise: Promise) {
    val recording = activeRecording
    if (recording == null) {
      promise.resolve(null)
      return
    }
    if (stopPromise != null) {
      promise.reject("ERR_RECORDING_BUSY", "A stop request is already pending", null)
      return
    }
    stopPromise = promise
    recording.stop()
  }

  private fun cleanup() {
    destroyed = true
    activeRecording?.close()
    activeRecording = null
    stopPromise?.resolve(null)
    stopPromise = null
    pendingFrame.getAndSet(null)?.bitmap?.recycle()
    inferenceBusy.set(false)
    mainHandler.removeCallbacksAndMessages(null)
    try {
      landmarker?.close()
    } catch (_: Throwable) {
    }
    landmarker = null
    try {
      cameraProvider?.unbindAll()
    } catch (_: Throwable) {
    }
    cameraProvider = null
    videoCapture = null
  }

  private data class PendingFrame(
    val timestampNs: Long,
    val rotationDeg: Int,
    val width: Int,
    val height: Int,
    val bitmap: Bitmap
  )

  companion object {
    const val SAMPLE_INTERVAL_NS = 66_000_000L // ~15 Hz
  }
}
