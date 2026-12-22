import AVFoundation
import ExpoModulesCore

public final class PoseCameraModule: Module {
  private var modelPath: String = ""
  private let analyzer = PoseFileAnalyzer()

  public func definition() -> ModuleDefinition {
    Name("PoseCamera")
    Events("onAnalysisProgress")

    Function("isAvailable") { () -> Bool in
      return true
    }

    Function("setModelPath") { (path: String) in
      self.modelPath = path
      self.analyzer.modelPath = path
    }

    AsyncFunction("requestCameraPermission") { (promise: Promise) in
      switch AVCaptureDevice.authorizationStatus(for: .video) {
      case .authorized:
        promise.resolve(["status": "granted", "granted": true])
      case .notDetermined:
        AVCaptureDevice.requestAccess(for: .video) { granted in
          promise.resolve(["status": granted ? "granted" : "denied", "granted": granted])
        }
      default:
        promise.resolve(["status": "denied", "granted": false])
      }
    }

    AsyncFunction("analyzeVideoAsync") { (path: String, options: [String: Any], promise: Promise) in
      weak var weakSelf = self
      self.analyzer.analyze(
        path: path,
        options: options,
        onProgress: { event in
          weakSelf?.sendEvent("onAnalysisProgress", event)
        },
        completion: { result in
          switch result {
          case .success(let payload):
            promise.resolve(payload)
          case .failure(let error):
            promise.reject("ERR_VIDEO_ANALYSIS", error.localizedDescription)
          }
        }
      )
    }

    Function("cancelVideoAnalysis") {
      self.analyzer.cancel()
    }

    View(PoseCameraView.self) {
      Events("onPose", "onStatus", "onError")

      Prop("modelPath") { (view: PoseCameraView, path: String) in
        view.setModelPath(path)
      }
      Prop("active") { (view: PoseCameraView, active: Bool) in
        view.setActive(active)
      }
      Prop("showSkeleton") { (view: PoseCameraView, show: Bool) in
        view.showSkeleton = show
      }
      Prop("side") { (view: PoseCameraView, side: String) in
        view.side = side
      }
      Prop("exercise") { (_: PoseCameraView, _: String) in
        // Landmark detection is exercise-agnostic; framing/validation lives in JS + domain engine.
      }

      AsyncFunction("startRecording") { (view: PoseCameraView, path: String) in
        try view.startRecording(path: path)
      }

      AsyncFunction("stopRecording") { (view: PoseCameraView, promise: Promise) in
        view.stopRecording(promise: promise)
      }
    }

    OnDestroy {
      self.analyzer.cancel()
    }
  }
}
