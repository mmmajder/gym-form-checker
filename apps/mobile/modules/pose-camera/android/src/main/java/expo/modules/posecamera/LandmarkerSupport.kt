package expo.modules.posecamera

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarkerResult
import java.io.File
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Shared MediaPipe Pose Landmarker factory used by both the live camera view
 * (LIVE_STREAM) and the video-file analyzer (VIDEO). The same bundled
 * `pose_landmarker_lite.task` asset is loaded from the app-private path passed
 * by JS as a raw model buffer (Android's asset path API only resolves APK
 * assets, not Metro-bundled files).
 */
internal object LandmarkerFactory {
  const val MIN_DETECTION_CONFIDENCE = 0.5f
  const val MIN_PRESENCE_CONFIDENCE = 0.5f
  const val MIN_TRACKING_CONFIDENCE = 0.5f

  /** Reads the .task file into a direct ByteBuffer as required by setModelBuffer. */
  fun readModelBuffer(path: String): ByteBuffer {
    val file = File(path.removePrefix("file://"))
    require(file.exists()) { "Pose model not found at $path" }
    val bytes = FileInputStream(file).use { it.readBytes() }
    val buffer = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
    buffer.put(bytes)
    buffer.rewind()
    return buffer
  }

  fun create(
    context: Context,
    modelPath: String,
    runningMode: RunningMode,
    resultListener: ((PoseLandmarkerResult, MPImage) -> Unit)? = null,
    errorListener: ((RuntimeException) -> Unit)? = null
  ): PoseLandmarker {
    val baseOptions = BaseOptions.builder()
      .setModelAssetBuffer(readModelBuffer(modelPath))
      .setDelegate(Delegate.CPU)
      .build()
    val builder = PoseLandmarker.PoseLandmarkerOptions.builder()
      .setBaseOptions(baseOptions)
      .setRunningMode(runningMode)
      .setNumPoses(1)
      .setMinPoseDetectionConfidence(MIN_DETECTION_CONFIDENCE)
      .setMinPosePresenceConfidence(MIN_PRESENCE_CONFIDENCE)
      .setMinTrackingConfidence(MIN_TRACKING_CONFIDENCE)
    if (runningMode == RunningMode.LIVE_STREAM) {
      builder.setResultListener { result, input -> resultListener?.invoke(result, input) }
      builder.setErrorListener { error -> errorListener?.invoke(error) }
    }
    return PoseLandmarker.createFromOptions(context, builder.build())
  }
}

/** Rotates a bitmap to the upright canonical image plane and optionally bounds its size. */
internal fun Bitmap.upright(rotationDeg: Int, maxDimension: Int = 1280): Bitmap {
  val matrix = Matrix()
  val normalized = ((rotationDeg % 360) + 360) % 360
  if (normalized != 0) matrix.postRotate(normalized.toFloat())
  val longest = maxOf(width, height)
  if (longest > maxDimension) {
    val scale = maxDimension.toFloat() / longest.toFloat()
    matrix.postScale(scale, scale)
  }
  if (normalized == 0 && longest <= maxDimension) return this
  return Bitmap.createBitmap(this, 0, 0, width, height, matrix, true)
}

/** Maps one MediaPipe landmark to the compact JS bridge shape (no pixels). */
internal fun landmarkMap(x: Float, y: Float, z: Float, visibility: Float?, presence: Float?): HashMap<String, Any> {
  val map = HashMap<String, Any>(6)
  map["x"] = x
  map["y"] = y
  map["z"] = z
  if (visibility != null) map["visibility"] = visibility.coerceIn(0f, 1f)
  if (presence != null) map["presence"] = presence.coerceIn(0f, 1f)
  return map
}

internal fun resultToLandmarkList(result: PoseLandmarkerResult): List<Map<String, Any>> {
  val poses = result.landmarks()
  if (poses.isEmpty()) return emptyList()
  val pose = poses[0]
  val out = ArrayList<Map<String, Any>>(pose.size)
  for ((index, lm) in pose.withIndex()) {
    val item = landmarkMap(
      lm.x(),
      lm.y(),
      lm.z(),
      lm.visibility().orElse(null),
      lm.presence().orElse(null)
    )
    item["id"] = index
    out.add(item)
  }
  return out
}

internal fun frameFromBitmap(bitmap: Bitmap, timestampNs: Long, rotationDeg: Int): Map<String, Any?> = mapOf(
  "timestampNs" to timestampNs,
  "width" to bitmap.width,
  "height" to bitmap.height,
  "rotationDeg" to rotationDeg,
  "subjectId" to null,
  "landmarks" to emptyList<Map<String, Any>>()
)

internal fun mpImageOf(bitmap: Bitmap): MPImage = BitmapImageBuilder(bitmap).build()
