import AVFoundation
import ExpoModulesCore
import MediaPipeTasksVision
import UIKit

/**
 * Live camera preview + MediaPipe Pose Landmarker (LIVE_STREAM) + optional
 * silent recording via AVCaptureMovieFileOutput.
 *
 * Frames flow: AVCaptureVideoDataOutput (BGRA pixel buffer) -> MPImage ->
 * PoseLandmarker.detect(videoFrame:timestampInMilliseconds:) with at most one
 * inference in flight and ~15 Hz throttling -> compact landmark dictionaries
 * emitted to JS. Pixel buffers never cross the bridge.
 */
public final class PoseCameraView: ExpoView, AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureFileOutputRecordingDelegate {
  let onPose = EventDispatcher()
  let onStatus = EventDispatcher()
  let onError = EventDispatcher()

  private let session = AVCaptureSession()
  private let sessionQueue = DispatchQueue(label: "dev.asc.posecamera.session")
  private let videoQueue = DispatchQueue(label: "dev.asc.posecamera.video", qos: .userInitiated)
  private let previewLayer = AVCaptureVideoPreviewLayer()
  private let overlayLayer = CAShapeLayer()
  private let videoOutput = AVCaptureVideoDataOutput()
  private let movieOutput = AVCaptureMovieFileOutput()

  private var poseLandmarker: PoseLandmarker?
  private var modelPath: String = ""
  private var active: Bool = false
  private var configured = false
  private var inferenceBusy = false
  private var lastInferenceMs: Double = 0
  private var recordingStartDate: Date?
  private var recordingStopPromise: Promise?
  private var isRecording = false
  private var captureTimestampMs: Int = 0

  public var showSkeleton: Bool = true
  public var side: String = "RIGHT"

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .black
    previewLayer.session = session
    previewLayer.videoGravity = .resizeAspectFill
    layer.addSublayer(previewLayer)
    overlayLayer.fillColor = UIColor.clear.cgColor
    overlayLayer.strokeColor = UIColor(red: 0.78, green: 1.0, blue: 0.24, alpha: 0.9).cgColor
    overlayLayer.lineWidth = 3
    layer.addSublayer(overlayLayer)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    previewLayer.frame = bounds
    overlayLayer.frame = bounds
    updateVideoRotation()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      teardown()
    } else {
      updateVideoRotation()
    }
  }

  public func setModelPath(_ path: String) {
    let clean = path.replacingOccurrences(of: "file://", with: "")
    if clean == modelPath { return }
    modelPath = clean
    if !clean.isEmpty {
      configureIfNeeded()
    }
  }

  public func setActive(_ value: Bool) {
    active = value
    emitStatus()
  }

  private func emitStatus(_ message: String? = nil) {
    var payload: [String: Any?] = [
      "permission": AVCaptureDevice.authorizationStatus(for: .video) == .authorized ? "granted" : "undetermined",
      "running": configured,
      "modelReady": poseLandmarker != nil,
      "recording": isRecording
    ]
    if let message = message { payload["message"] = message }
    onStatus(payload)
  }

  private func emitError(_ message: String) {
    onError(["message": message])
  }

  private func updateVideoRotation() {
    let angle: CGFloat
    let orientation: AVCaptureVideoOrientation
    let interfaceOrientation = window?.windowScene?.interfaceOrientation ?? .portrait
    switch interfaceOrientation {
    case .landscapeLeft:
      angle = 0
      orientation = .landscapeRight
    case .landscapeRight:
      angle = 180
      orientation = .landscapeLeft
    case .portraitUpsideDown:
      angle = 270
      orientation = .portraitUpsideDown
    default:
      angle = 90
      orientation = .portrait
    }
    if let connection = previewLayer.connection, connection.isVideoRotationAngleSupported(angle) {
      connection.videoRotationAngle = angle
    } else if let connection = previewLayer.connection, connection.isVideoOrientationSupported {
      connection.videoOrientation = orientation
    }
    if let connection = videoOutput.connection(with: .video) {
      if connection.isVideoRotationAngleSupported(angle) {
        connection.videoRotationAngle = angle
      } else if connection.isVideoOrientationSupported {
        connection.videoOrientation = orientation
      }
    }
  }

  private func configureIfNeeded() {
    if configured || modelPath.isEmpty { return }
    guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else {
      emitStatus("Camera permission has not been granted.")
      return
    }
    guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
          let input = try? AVCaptureDeviceInput(device: device) else {
      emitError("camera_unavailable: No rear camera is available on this device.")
      return
    }
    do {
      let options = PoseLandmarkerOptions()
      options.baseOptions.modelAssetPath = modelPath
      options.runningMode = .liveStream
      options.numPoses = 1
      options.minPoseDetectionConfidence = 0.5
      options.minPosePresenceConfidence = 0.5
      options.minTrackingConfidence = 0.5
      options.liveStreamResultHandler = { [weak self] result, _, timestampMs in
        self?.handleResult(result, timestampMs: Int(timestampMs))
      }
      options.liveStreamErrorHandler = { [weak self] error in
        self?.inferenceBusy = false
        self?.emitError("pose_inference_error: \(error.localizedDescription)")
      }
      poseLandmarker = try PoseLandmarker(options: options)
    } catch {
      emitError("model_load_failed: \(error.localizedDescription)")
      return
    }

    session.beginConfiguration()
    session.sessionPreset = .hd1280x720
    if session.canAddInput(input) { session.addInput(input) }
    videoOutput.alwaysDiscardsLateVideoFrames = true
    videoOutput.videoSettings = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ]
    videoOutput.setSampleBufferDelegate(self, queue: videoQueue)
    if session.canAddOutput(videoOutput) { session.addOutput(videoOutput) }
    session.commitConfiguration()
    configured = true

    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      if !self.session.isRunning { self.session.startRunning() }
      DispatchQueue.main.async {
        self.updateVideoRotation()
        self.emitStatus()
      }
    }
  }

  private func teardown() {
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      if self.session.isRunning { self.session.stopRunning() }
    }
    if isRecording {
      movieOutput.stopRecording()
      isRecording = false
    }
    poseLandmarker = nil
    configured = false
  }

  // MARK: - AVCaptureVideoDataOutputSampleBufferDelegate

  public func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    guard active, !inferenceBusy, let landmarker = poseLandmarker else { return }
    let nowMs = CACurrentMediaTime() * 1000.0
    if nowMs - lastInferenceMs < 66.0 { return }
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    lastInferenceMs = nowMs
    inferenceBusy = true
    let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
    let tsMs = Int(max(0, CMTimeGetSeconds(pts) * 1000.0))
    let mpImage = MPImage(pixelBuffer: pixelBuffer)
    captureTimestampMs = tsMs
    landmarker.detect(videoFrame: mpImage, timestampInMilliseconds: tsMs)
  }

  private func handleResult(_ result: PoseLandmarkerResult, timestampMs: Int) {
    inferenceBusy = false
    // Frame dimensions are taken from the preview layer's presentation size in pixels
    // (the capture connection rotates pixel buffers to the upright orientation).
    let scale = window?.screen.scale ?? UIScreen.main.scale
    let uprightW = Int((previewLayer.bounds.width > 0 ? previewLayer.bounds.width * scale : 1280).rounded())
    let uprightH = Int((previewLayer.bounds.height > 0 ? previewLayer.bounds.height * scale : 720).rounded())
    var landmarks: [[String: Any]] = []
    var points: [CGPoint] = []
    if let pose = result.landmarks.first {
      for (index, lm) in pose.enumerated() {
        var item: [String: Any] = [
          "id": index,
          "x": Double(lm.x),
          "y": Double(lm.y),
          "z": Double(lm.z)
        ]
        if let visibility = lm.visibility { item["visibility"] = min(1.0, max(0.0, Double(truncating: visibility))) }
        if let presence = lm.presence { item["presence"] = min(1.0, max(0.0, Double(truncating: presence))) }
        landmarks.append(item)
        points.append(CGPoint(x: CGFloat(lm.x) * previewLayer.bounds.width, y: CGFloat(lm.y) * previewLayer.bounds.height))
      }
    }
    renderOverlay(points: points)

    let rotationDeg: Int
    if let connection = videoOutput.connection(with: .video) {
      rotationDeg = Int(connection.videoRotationAngle.rounded())
    } else {
      rotationDeg = 0
    }
    let payload: [String: Any?] = [
      "timestampNs": Int64(timestampMs) * 1_000_000,
      "width": uprightW,
      "height": uprightH,
      "rotationDeg": rotationDeg,
      "subjectId": landmarks.isEmpty ? nil : "subject-1",
      "landmarks": landmarks
    ]
    onPose(payload)
  }

  private func renderOverlay(points: [CGPoint]) {
    guard showSkeleton, points.count >= 33 else {
      overlayLayer.path = nil
      return
    }
    let connections: [(Int, Int)] = [
      (11, 12), (11, 13), (13, 15), (12, 14), (14, 16),
      (11, 23), (12, 24), (23, 24), (23, 25), (25, 27), (24, 26), (26, 28),
      (27, 31), (28, 32)
    ]
    let path = UIBezierPath()
    for (a, b) in connections where a < points.count && b < points.count {
      path.move(to: points[a])
      path.addLine(to: points[b])
    }
    DispatchQueue.main.async {
      self.overlayLayer.path = path.cgPath
    }
  }

  // MARK: - Recording

  public func startRecording(path: String) throws {
    guard configured else { throw NSError(domain: "PoseCamera", code: 1, userInfo: [NSLocalizedDescriptionKey: "Camera is not ready"]) }
    if isRecording { throw NSError(domain: "PoseCamera", code: 2, userInfo: [NSLocalizedDescriptionKey: "Recording already in progress"]) }
    let clean = path.replacingOccurrences(of: "file://", with: "")
    let url = URL(fileURLWithPath: clean)
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    session.beginConfiguration()
    if !session.outputs.contains(movieOutput) && session.canAddOutput(movieOutput) {
      session.addOutput(movieOutput)
      if let connection = movieOutput.connection(with: .video) {
        let angle: CGFloat = 90
        if connection.isVideoRotationAngleSupported(angle) {
          connection.videoRotationAngle = angle
        } else if connection.isVideoOrientationSupported {
          connection.videoOrientation = .portrait
        }
      }
    }
    session.commitConfiguration()
    recordingStartDate = Date()
    isRecording = true
    movieOutput.startRecording(to: url, recordingDelegate: self)
    emitStatus()
  }

  public func stopRecording(promise: Promise) {
    if !isRecording {
      promise.resolve(nil)
      return
    }
    recordingStopPromise = promise
    movieOutput.stopRecording()
  }

  public func fileOutput(
    _ output: AVCaptureFileOutput,
    didFinishRecordingTo outputFileURL: URL,
    from connections: [AVCaptureConnection],
    error: Error?
  ) {
    isRecording = false
    let durationMs = Int(Date().timeIntervalSince(recordingStartDate ?? Date()) * 1000)
    recordingStartDate = nil
    let promise = recordingStopPromise
    recordingStopPromise = nil
    DispatchQueue.main.async {
      if let error = error {
        promise?.reject("ERR_RECORDING", error.localizedDescription)
      } else {
        promise?.resolve(["path": outputFileURL.path, "durationMs": durationMs])
      }
      self.emitStatus()
    }
  }
}
