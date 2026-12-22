require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name             = 'PoseCamera'
  s.version          = package['version']
  s.summary          = package['description']
  s.description      = package['description']
  s.license          = 'MIT'
  s.author           = 'AI Strength Coach'
  s.homepage         = 'https://example.invalid/ai-strength-coach'
  s.platforms        = { :ios => '16.0' }
  s.swift_version    = '5.9'
  s.source           = { :git => 'https://example.invalid/ai-strength-coach.git', :tag => s.version.to_s }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # Pinned native pose runtime (Apache-2.0). See docs/adr/0002-mediapipe-model-and-native-capture.md
  s.dependency 'MediaPipeTasksVision', '1.0.1'

  s.source_files = '**/*.{h,m,mm,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_VERSION' => '5.9'
  }
end
