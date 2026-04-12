import argparse
import json
import os
import sys

from faster_whisper import WhisperModel


def write_srt(segments, output_path: str) -> None:
    with open(output_path, "w", encoding="utf-8") as handle:
        for index, segment in enumerate(segments, start=1):
            start = format_timestamp(segment.start)
            end = format_timestamp(segment.end)
            text = (segment.text or "").strip()
            handle.write(f"{index}\n{start} --> {end}\n{text}\n\n")


def format_timestamp(seconds: float) -> str:
    total_millis = max(0, int(seconds * 1000))
    hours = total_millis // 3_600_000
    minutes = (total_millis % 3_600_000) // 60_000
    secs = (total_millis % 60_000) // 1000
    millis = total_millis % 1000
    return f"{hours:02}:{minutes:02}:{secs:02},{millis:03}"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--model", default="medium")
    parser.add_argument("--language", default=None)
    args = parser.parse_args()

    device = "cpu"
    compute_type = "int8"
    model = WhisperModel(args.model, device=device, compute_type=compute_type)
    segments, info = model.transcribe(
        args.input,
        language=args.language,
        task="transcribe",
        vad_filter=True,
        beam_size=5,
    )
    segment_list = list(segments)
    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    write_srt(segment_list, args.output)
    print(json.dumps({"output": args.output, "detected_language": getattr(info, "language", None)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())