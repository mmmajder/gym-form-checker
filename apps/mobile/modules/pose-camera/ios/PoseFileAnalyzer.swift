import AVFoundation
import CoreGraphics
import Foundation
import MediaPipeTasksVision
import UIKit

/**
 * Native 15 Hz video-file pose extraction on iOS.
 *
 * The selected clip is decoded only on device with AVAssetImageGenerator
 * (preferred transform applied, bounded to <= 960 px long side). Frames inside
 * the requested trim window are sampled on a monotonic presentation-time grid
 * and passed to MediaPipe Pose Landmarker in VIDEO mode. Only compact landmark
 * frames cross the bridge; pixel buffers never leave this file.
 *
 * This class is written against the pinned MediaPipeTasksVision 1.0.1 API but
 * has not been compiled or run in this environment (no Xcode/simulator/device
 * available — see docs/blockers.md). Treat it as unverified until built on a Mac
 * with Xcode.
 */
final class PoseFileAnalyzer {
  var modelPath: String = ""

  private let queue = DispatchQueue(label: "dev.asc.posefileanalyzer", qos: .userInitiated)
  private let cancelFlag = CancelFlag()

  func cancel() {
    cancelFlag.set()
  }

  func analyze(
    path: String,
    options: [String: Any],
    onProgress: @escaping ([String: Any]) -> Void,
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    cancelFlag.reset()
    let cleanPath = path.replacingOccurrences(of: "file://", with: "")
    let trimStartMs = max(0, (options["trimStartMs"] as? NSNumber)?.doubleValue ?? 0)
    let trimEndRaw = (options["trimEndMs"] as? NSNumber)?.doubleValue
    let sampleHz = min(30, max(1, (options["sampleHz"] as? NSNumber)?.intValue ?? 15))
    let model = modelPath

    queue.async { [cancelFlag] in
      do {
        let payload = try self.runAnalysis(
          cleanPath: cleanPath,
          modelPath: model,
          trimStartMs: trimStartMs,
          trimEndMsRaw: trimEndRaw,
          sampleHz: sampleHz,
          cancel: cancelFlag,
          onProgress: onProgress
        )
        completion(.success(payload))
      } catch {
        completion(.failure(error))
      }
    }
  }

  private func makeError(_ message: String, code: Int = 1) -> NSError {
    NSError(domain: "PoseFileAnalyzer", code: code, userInfo: [NSLocalizedDescriptionKey: message])
  }

  private func runAnalysis(
    cleanPath: String,
    modelPath: String,
    trimStartMs: Double,
    trimEndMsRaw: Double?,
    sampleHz: Int,
    cancel: CancelFlag,
    onProgress: @escaping ([String: Any]) -> Void
  ) throws -> [String: Any] {
    let url = URL(fileURLWithPath: cleanPath)
    guard FileManager.default.fileExists(atPath: cleanPath) else {
      throw makeError("Video file not found at the selected path.")
    }
    guard !modelPath.isEmpty, FileManager.default.fileExists(atPath: modelPath) else {
      throw makeError("The bundled pose model has not been prepared yet.")
    }

    let asset = AVURLAsset(url: url)
    let durationSeconds = CMTimeGetSeconds(asset.duration)
    guard durationSeconds.isFinite, durationSeconds > 0 else {
      throw makeError("The selected file has no decodable video track.")
    }
    let durationMs = durationSeconds * 1000.0

    guard let track = asset.tracks(withMediaType: .video).first else {
      throw makeError("The selected file has no decodable video track.")
    }
    let naturalSize = track.naturalSize
    guard naturalSize.width > 0, naturalSize.height > 0 else {
      throw makeError("The selected file has no usable video dimensions.")
    }

    let rotationDeg = rotationDegrees(from: track.preferredTransform)
    let rotated = rotationDeg == 90 || rotationDeg == 270
    let uprightNaturalW = Int((rotated ? naturalSize.height : naturalSize.width).rounded())
    let uprightNaturalH = Int((rotated ? naturalSize.width : naturalSize.height).rounded())
    let maxDimension: CGFloat = 960
    let longSide = CGFloat(max(uprightNaturalW, uprightNaturalH))
    let scale = longSide > maxDimension ? maxDimension / longSide : 1
    let uprightW = max(2, Int((CGFloat(uprightNaturalW) * scale).rounded()))
    let uprightH = max(2, Int((CGFloat(uprightNaturalH) * scale).rounded()))

    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = .zero
    // AVAssetImageGenerator maximumSize is expressed in the asset's transformed space.
    generator.maximumSize = CGSize(
      width: CGFloat(rotated ? uprightH : uprightW),
      height: CGFloat(rotated ? uprightW : uprightH)
    )

    let landmarkOptions = PoseLandmarkerOptions()
    landmarkOptions.baseOptions.modelAssetPath = modelPath
    landmarkOptions.runningMode = .video
    landmarkOptions.numPoses = 1
    landmarkOptions.minPoseDetectionConfidence = 0.5
    landmarkOptions.minPosePresenceConfidence = 0.5
    landmarkOptions.minTrackingConfidence = 0.5
    let landmarker = try PoseLandmarker(options: landmarkOptions)

    let trimmedStart = min(max(0, trimStartMs), max(0, durationMs - 1))
    let trimmedEnd = min(max(trimmedStart + 1, trimEndMsRaw ?? durationMs), durationMs)
    let windowMs = max(1, trimmedEnd - trimmedStart)
    let stepMs = max(1.0, 1000.0 / Double(sampleHz))

    var frames: [[String: Any]] = []
    var warnings: [String] = []
    var missingFrames = 0
    var sampled = 0
    var t = trimmedStart
    var relativeMs = 0.0
    var lastProgressEmit = 0.0
    let startedAt = Date()

    while t < trimmedEnd {
      if cancel.isSet {
        return [
          "frames": frames,
          "durationMs": windowMs,
          "width": uprightW,
          "height": uprightH,
          "rotationDeg": rotationDeg,
          "warnings": warnings,
          "cancelled": true,
        ]
      }
      let cmTime = CMTime(seconds: t / 1000.0, preferredTimescale: 600)
      var actualTime = CMTime.zero
      var cgImage: CGImage?
      do {
        cgImage = try generator.copyCGImage(at: cmTime, actualTime: &actualTime)
      } catch {
        cgImage = nil
      }
      if let cgImage = cgImage {
        let uiImage = UIImage(cgImage: cgImage)
        let mpImage = MPImage(image: uiImage)
        let result = try landmarker.detect(
          videoFrame: mpImage,
          timestampInMilliseconds: Int(relativeMs.rounded())
        )
        let landmarks = Self.landmarksToPayload(result)
        var payload: [String: Any] = [
          "timestampNs": Int64(relativeMs.rounded()) * 1_000_000,
          "width": cgImage.width,
          "height": cgImage.height,
          "rotationDeg": rotationDeg,
          "landmarks": landmarks,
        ]
        if !landmarks.isEmpty {
          payload["subjectId"] = "subject-1"
        } else {
          payload["subjectId"] = NSNull()
        }
        frames.append(payload)
        sampled += 1
      } else {
        missingFrames += 1
      }

      t += stepMs
      relativeMs += stepMs

      let now = Date().timeIntervalSince(startedAt)
      if now - lastProgressEmit >= 0.15 {
        lastProgressEmit = now
        let progress = min(1.0, max(0.0, (t - trimmedStart) / windowMs))
        onProgress(["progress": progress, "sampledFrames": sampled])
      }
    }

    if missingFrames > 0 {
      warnings.append("\(missingFrames) frame(s) could not be extracted and were skipped.")
    }
    if sampled == 0 {
      warnings.append("No frames could be decoded from the selected range.")
    }
    onProgress(["progress": 1.0, "sampledFrames": sampled])
    return [
      "frames": frames,
      "durationMs": windowMs,
      "width": uprightW,
      "height": uprightH,
      "rotationDeg": rotationDeg,
      "warnings": warnings,
      "cancelled": false,
    ]
  }

  private func rotationDegrees(from transform: CGAffineTransform) -> Int {
    let angle = atan2(transform.b, transform.a) * 180.0 / .pi
    let normalized = Int(angle.rounded()) % 360
    let positive = normalized < 0 ? normalized + 360 : normalized
    // Snap to multiples of 90 for canonical bridge values.
    let snapped = Int((Double(positive) / 90.0).rounded()) * 90
    return snapped % 360
  }

  private static func landmarksToPayload(_ result: PoseLandmarkerResult) -> [[String: Any]] {
    guard let pose = result.landmarks.first else { return [] }
    var out: [[String: Any]] = []
    out.reserveCapacity(pose.count)
    for (index, lm) in pose.enumerated() {
      var item: [String: Any] = [
        "id": index,
        "x": Double(lm.x),
        "y": Double(lm.y),
        "z": Double(lm.z),
      ]
      if let visibility = lm.visibility {
        item["visibility"] = min(1.0, max(0.0, Double(truncating: visibility)))
      }
      if let presence = lm.presence {
        item["presence"] = min(1.0, max(0.0, Double(truncating: presence)))
      }
      out.append(item)
    }
    return out
  }
}

/// Thread-safe cooperative cancellation flag shared with the JS cancel function.
private final class CancelFlag {
  private let lock = NSLock()
  private var flagged = false

  var isSet: Bool {
    lock.lock()
    defer { lock.unlock() }
    return flagged
  }

  func set() {
    lock.lock()
    flagged = true
    lock.unlock()
  }

  func reset() {
    lock.lock()
    flagged = false
    lock.unlock()
  }
}
