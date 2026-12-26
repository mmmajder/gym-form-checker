# Desktop rep-count baseline

The [BigThree100 dataset](https://digital-media-lab.uni-bremen.de/BigThree100/) supplies the set IDs and reference counts (SetID and #Reps in each lift's labeling CSV). Its terms allow private use and non-commercial research. Commercial use requires prior written permission. Keep videos and extracted poses outside the repository.

This convenience sample uses ten sets per exercise, favoring short available first sets and Standard deadlifts. Some participants appear in multiple exercises. All clips use the right half of the split screen, showing the lifter's left side. The full clip is evaluated, including setup and racking. No per-clip trimming or selection based on detection results is applied to the reported run.

## Reproduce

Use a fresh directory containing the original constant-frame-rate MP4s named by [set ID](bigthree100.json), e.g. P2SQ1.mp4. From the repository root after pnpm install and pnpm setup:models, run the following with Python 3.9–3.12 and Node 22+. The baseline used macOS arm64, Python 3.9 and Node 25.

```sh
python3 -m venv /tmp/pose-env
/tmp/pose-env/bin/python -m pip install mediapipe==0.10.21 opencv-contrib-python==4.11.0.86
clips=/path/to/selected-clips
/tmp/pose-env/bin/python scripts/extract-poses.py --right-half "$clips"/*.mp4
node --import tsx scripts/benchmark-video.mts docs/bigthree100.json "$clips" > "$clips/report.json"
```

For single-camera clips omit the crop flag and provide your own label file. Extraction writes one adjacent .poses.json file per clip and refuses to replace existing files. Reuse them to test engine changes. Use a fresh directory for new extractions.

MediaPipe Lite runs in VIDEO mode on the desktop at approximately 15 samples/s with the longer edge capped at 960 pixels. Frame times come from the frame index and video FPS. The script calls the mobile file analysis function directly. Native decoding, device performance and live capture require separate testing.

## Results at 3fbc85b

| Lift                  | Sets | Reference reps | Counted reps | Exact sets | Calibrated | Mean absolute count error |
| --------------------- | ---: | -------------: | -----------: | ---------: | ---------: | ------------------------: |
| BACK_SQUAT            |   10 |            131 |           33 |          1 |          9 |                       9.8 |
| FLAT_BENCH            |   10 |            116 |           20 |          0 |          7 |                       9.6 |
| CONVENTIONAL_DEADLIFT |   10 |             95 |           64 |          0 |         10 |                       3.1 |
| ALL                   |   30 |            342 |          117 |          1 |         26 |                       7.5 |

All sets contribute to the mean absolute error, including calibration failures. Equal counts can hide missed and extra reps. There are no independently marked phase times here. The JSON report includes predicted timestamps for review. These results measure set counts only.

Of 17,710 sampled frames, 12 had no detected pose. A returned pose can still have unreliable joints. Four clips failed calibration and seven more never started a set after calibration.

| Set     | Reference | Counted | Calibrated | Started | Partial attempts |
| ------- | --------: | ------: | ---------- | ------- | ---------------: |
| P1SQ1   |        35 |      15 | True       | True    |                0 |
| P1BP1   |        20 |       0 | True       | False   |                0 |
| P40DL1  |        10 |       9 | True       | True    |                1 |
| P2SQ1   |        10 |       0 | True       | False   |                0 |
| P2BP1   |        10 |       9 | True       | True    |                1 |
| P2DL1   |         9 |       7 | True       | True    |                0 |
| P5SQ1   |        10 |       0 | False      | False   |                0 |
| P5BP1   |         5 |       4 | True       | True    |                1 |
| P5DL1   |        10 |       9 | True       | True    |                0 |
| P21SQ1  |        12 |       3 | True       | True    |                0 |
| P21BP1  |        12 |       0 | False      | False   |                0 |
| P21DL1  |         8 |       2 | True       | True    |                0 |
| P36SQ1  |        10 |       5 | True       | True    |                0 |
| P36BP1  |        12 |       0 | False      | False   |                0 |
| P36DL1  |        10 |       9 | True       | True    |                0 |
| P43SQ1  |        12 |       0 | True       | False   |                0 |
| P43BP1  |        12 |       0 | True       | False   |                0 |
| P43DL1  |         8 |       7 | True       | True    |                0 |
| P86SQ1  |        10 |       0 | True       | False   |                0 |
| P86BP1  |        11 |       7 | True       | True    |                1 |
| P86DL1  |        11 |       5 | True       | True    |                0 |
| P90SQ1  |        10 |       0 | True       | False   |                0 |
| P90BP1  |        10 |       0 | True       | True    |                1 |
| P90DL1  |        11 |      10 | True       | True    |                0 |
| P100SQ1 |        12 |       0 | True       | True    |                1 |
| P100BP1 |        12 |       0 | False      | False   |                0 |
| P100DL1 |        12 |       1 | True       | True    |                0 |
| P30SQ1  |        10 |      10 | True       | True    |                0 |
| P39BP1  |        12 |       0 | True       | False   |                0 |
| P46DL1  |         6 |       5 | True       | True    |                1 |
