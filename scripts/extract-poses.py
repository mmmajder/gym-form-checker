"""Extract a local video as FILE samples for the mobile motion engine."""
import argparse
import hashlib
import json
import math
from pathlib import Path

import cv2
import mediapipe as mp

root = Path(__file__).resolve().parents[1]
model = json.loads((root / 'assets/models/manifest.json').read_text())['models'][0]
asset = (root / model['localPath']).read_bytes()
if hashlib.sha256(asset).hexdigest() != model['sha256']:
    raise ValueError('Unexpected model hash. Run pnpm setup:models.')

vision = mp.tasks.vision
options = vision.PoseLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_buffer=asset),
    running_mode=vision.RunningMode.VIDEO,
    num_poses=1,
)


def extract(path, split_screen):
    video = cv2.VideoCapture(str(path))
    try:
        fps = video.get(cv2.CAP_PROP_FPS)
        if not video.isOpened() or not math.isfinite(fps) or fps <= 0:
            raise ValueError(f'Cannot open {path}')
        index = 0
        target = 0
        with vision.PoseLandmarker.create_from_options(options) as detector:
            while video.grab():
                time_ms = round(index * 1000 / fps)
                index += 1
                if time_ms < round(target * 1000 / 15):
                    continue
                target = math.floor(time_ms * 15 / 1000 + 0.01) + 1
                ok, frame = video.retrieve()
                if not ok:
                    raise ValueError(f'Cannot decode frame {index} of {path}')
                if split_screen:
                    frame = frame[:, frame.shape[1] // 2:]
                height, width = frame.shape[:2]
                scale = min(1, 960 / max(width, height))
                if scale < 1:
                    frame = cv2.resize(frame, (int(width * scale), int(height * scale)))
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                poses = detector.detect_for_video(image, time_ms).pose_landmarks
                yield dict(sampleId=index - 1, sourceTimeMs=time_ms, source='FILE',
                           frameWidth=image.width, frameHeight=image.height,
                           subjectId='subject-1' if poses else None,
                           modelVersion=model['modelVersion'],
                           landmarks=[dict(id=i, x=p.x, y=p.y, z=p.z,
                                           visibility=p.visibility, presence=p.presence)
                                      for i, p in enumerate(poses[0] if poses else [])])
        if not index or index < video.get(cv2.CAP_PROP_FRAME_COUNT) - 1:
            raise ValueError(f'Empty or incomplete video: {path}')
    finally:
        video.release()


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--right-half', action='store_true', help='Use the side camera in BigThree100')
parser.add_argument('videos', nargs='+', type=Path)
args = parser.parse_args()
for path in args.videos:
    output = path.with_suffix('.poses.json')
    samples = list(extract(path, args.right_half))
    with output.open('x') as stream:
        stream.write(json.dumps(samples, allow_nan=False, separators=(',', ':')))
    print(output, len(samples), flush=True)
