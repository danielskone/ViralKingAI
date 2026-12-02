# Temporary: transcribe a reference ad's audio (CPU only) and print it to the log.
import modal

app = modal.App("tmp-transcribe")
image = modal.Image.debian_slim(python_version="3.11").apt_install("ffmpeg").pip_install("faster-whisper==1.1.1", "requests")


@app.function(image=image, cpu=4, memory=4096, timeout=900)
def transcribe(audio: bytes) -> str:
    from faster_whisper import WhisperModel
    open("/tmp/a.ogg", "wb").write(audio)
    m = WhisperModel("small.en", device="cpu", compute_type="int8")
    segs, _ = m.transcribe("/tmp/a.ogg", vad_filter=False)
    return "\n".join(f"[{s.start:5.1f}-{s.end:5.1f}] {s.text.strip()}" for s in segs)


@app.local_entrypoint()
def main():
    for name in ("ugc", "tv"):
        print(f"TRANSCRIPT {name} START")
        print(transcribe.remote(open(f"tmp/{name}.ogg", "rb").read()))
        print(f"TRANSCRIPT {name} END")
