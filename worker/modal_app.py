"""ViralKing AI GPU worker.

Runs open-weight models on Modal GPUs (pay per second, scales to zero):
  - Script writer: Qwen2.5-7B-Instruct (Apache 2.0) turns an offer into scene prompts.
  - Video generator: Wan 2.2 TI2V-5B (Apache 2.0), text-to-video and image-to-video.

Flow: the web app inserts a `script` job into Supabase and POSTs its id to `submit`.
The script job writes scenes, then queues one `video` job per scene. Each video job
renders a clip, uploads it to the private `media` bucket and records an asset row.

Deploy:  modal deploy worker/modal_app.py
Secrets: modal secret create viralking-secrets SUPABASE_URL=... \
           SUPABASE_SERVICE_ROLE_KEY=... (WORKER_SHARED_SECRET no longer needed) \
           META_API_KEY=... (optional, Muse 2 clips) MUSE_MONTHLY_LIMIT=10 (optional, dollars)
"""

from __future__ import annotations

import io
import json
import os
import re
import time

import modal

APP_NAME = "viralking-ai"
LLM_ID = "Qwen/Qwen2.5-VL-7B-Instruct"  # sees the product photo, so scripts describe the real product
VIDEO_ID = "Wan-AI/Wan2.2-TI2V-5B-Diffusers"
# Apache 2.0. The 2511 edit model takes the avatar and the product as two separate pictures
# (no side-by-side board), which keeps the face and the product more exact.
EDIT_ID = os.environ.get("EDIT_MODEL", "Qwen/Qwen-Image-Edit-2511")
# 4-step distilled LoRA for the edit model: ~10x fewer model passes than 20 steps with CFG.
# Off by default since 2026-12-28: the 4-step Lightning LoRA made skin smooth and plastic. The full 20-step
# model costs ~30-50 s more GPU per video (one photo per video). EDIT_LORA=lightx2v/Qwen-Image-Edit-2511-Lightning reverts.
EDIT_LORA = os.environ.get("EDIT_LORA", "")
# Clothes parser (MIT): labels hair, face, arms, upper clothes, pants, shoes... per pixel. Used to prepare the
# try-on pictures, so the photo model never sees the product model's face, hair or jewelry, or either background.
PARSER_ID = os.environ.get("PARSER_MODEL", "mattmdjaga/segformer_b2_clothes")
TRYON_PREP = os.environ.get("TRYON_PREP", "1") != "0"
EDIT_STEPS = 20  # 20 is plenty for a product-in-hand photo
MODELS_DIR = "/models"

# Wan 2.2 TI2V-5B native resolution is 1280x704 (or 704x1280), 24 fps.
SIZES = {"9:16": (704, 1280), "16:9": (1280, 704), "1:1": (960, 960)}
FPS = 24
NUM_FRAMES = 121  # ~5 seconds; must be 8k+1
MAX_FRAMES = 241  # ~10 seconds, the longest a talking clip may run


def _spoken_words(line: str) -> int:
    """Roughly how many words the voice says, with prices and numbers read out ("$13.99" is 4)."""
    n = 0
    for tok in line.split():
        digits = re.sub(r"[^0-9.]", "", tok)
        n += 1 + (len([d for d in digits.split(".") if d]) * 2 - 1 if digits.strip(".") else 0)
    return n


def _clip_frames(line: str) -> int:
    """A talking clip long enough to say the whole line and finish with a beat of silence,
    so the last words (the call to action) are never cut off. 5 s minimum, 10 s maximum."""
    seconds = 0.8 + _spoken_words(line) / 2.5 + 1.0  # breath in, speech, a smile at the end
    frames = int(round(seconds * FPS / 8)) * 8 + 1
    return max(NUM_FRAMES, min(MAX_FRAMES, frames))
STEPS = int(os.environ.get("WAN_STEPS", "35"))  # 25 looked soft; 35 is sharper for ~+$0.10 a scene
VIDEO_TIMEOUT = 3600  # seconds Modal lets one clip run (photo edit + animation + voice)
RENDER_BUDGET = VIDEO_TIMEOUT - 240  # stop early so the job is marked failed, not left "running"
# Wan's own recommended negative prompt (the model was trained with it), plus English extras.
NEGATIVE = (
    "色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，"
    "JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，"
    "手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走, "
    "extra limbs, extra legs, leg rising into frame, object covering the face, "
    "blurry, low quality, distorted, deformed hands, extra fingers, watermark, text, logo artifacts, flicker, "
    "out of focus, blurry face, soft focus, face out of focus, background in focus while face is blurry, "
    "garbled letters, smeared details, low resolution, "
    "product bending, product stretching, product pulled apart, product breaking, product melting, "
    "product changing shape, product splitting in two, "
    "cinematic color grading, studio lighting, dramatic lighting, film look, glossy commercial, CGI, plastic skin"
)
# TV commercial style (Daniel's "Viral Attraction" reference, 2026-12-02) wants a polished, lit look with
# glowing graphics, so it drops the anti-commercial terms at the end of NEGATIVE.
NEGATIVE_TV = NEGATIVE.split(", cinematic color grading")[0]
# Added to every shot that has the product in it (Daniel, 2026-12-17: the creator pulled a neck
# massager apart instead of just talking about it). Video models love to "demo" a product by bending,
# stretching or opening it, which deforms it; this keeps it one solid, unchanged object in her hands.
PRODUCT_STEADY = (" The product stays one solid, rigid object with its exact shape, size and color the whole "
                  "time: they hold it calmly and steadily, show it to the camera and simply talk about it. "
                  "They never pull it apart, stretch, bend, twist, squeeze, open, unfold or take it apart, and it "
                  "never changes shape, splits or melts; their hands stay relaxed on it or make small gestures.")
# Added to every shot so the face (and lip sync) stays crisp instead of the camera focusing past it.
# It also pushes every shot toward the real-phone UGC look of Daniel's reference videos.
SHARP = (", shot on an iPhone, natural daylight, realistic skin texture, sharp focus on the face and the "
         "product, everything crisp and detailed, high resolution")
# Final full video is upscaled to 1080p for posting.
FULL_SIZES = {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080)}
# 720p: scaled down to 720 on the short side (TikTok UGC default). 2K and 4K: the same video upscaled (lanczos + sharpen) to 1440p or 2160p on the short side.
UPSCALE = {"720p": 720 / 1080, "2k": 1440 / 1080, "4k": 2160 / 1080}

app = modal.App(APP_NAME)
models = modal.Volume.from_name("viralking-models", create_if_missing=True)
secrets = [modal.Secret.from_name("viralking-secrets")]

gpu_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "fonts-dejavu-core")
    .pip_install(
        "torch==2.7.1",
        "torchvision==0.22.1",  # the photo model's image processor needs it
        "diffusers==0.35.2",
        "transformers==4.57.1",
        "accelerate==1.10.1",
        "sentencepiece",
        "ftfy",
        "imageio[ffmpeg]",
        "pillow",
        "numpy",
        "supabase==2.22.4",
        "huggingface_hub[hf_transfer]",
    )
    .env({"HF_HOME": MODELS_DIR, "HF_HUB_ENABLE_HF_TRANSFER": "1",
          "PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True"})
)
# Talking avatars: Kokoro-82M text-to-speech (Apache 2.0) + LatentSync 1.6 lip-sync (Apache 2.0).
# LatentSync pins its own older torch/diffusers, so it lives in its own image.
LS_DIR = "/opt/LatentSync"
LS_COMMIT = "a229c3948406bc2cf6eaf4873e662e70c6a04746"
talk_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "git", "libgl1", "libglib2.0-0", "espeak-ng", "build-essential")
    .pip_install("torch==2.5.1", "torchvision==0.20.1", index_url="https://download.pytorch.org/whl/cu121")
    .pip_install(
        "diffusers==0.32.2", "transformers==4.48.0", "decord==0.6.0", "accelerate==0.26.1",
        "einops==0.7.0", "omegaconf==2.3.0", "opencv-python==4.9.0.80", "mediapipe==0.10.11",
        "python_speech_features==0.6", "librosa==0.10.1", "scenedetect==0.6.1", "ffmpeg-python==0.2.0",
        "imageio==2.31.1", "imageio-ffmpeg==0.5.1", "face-alignment==1.4.1", "huggingface-hub==0.30.2",
        "numpy==1.26.4", "kornia==0.8.0", "insightface==0.7.3", "onnxruntime-gpu==1.21.0",
        "DeepCache==0.1.1", "soundfile", "kokoro==0.9.4", "hf_transfer", "matplotlib", "tqdm",
        "en_core_web_sm @ https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl",
    )
    .run_commands(f"git clone https://github.com/bytedance/LatentSync {LS_DIR} && cd {LS_DIR} && git checkout {LS_COMMIT}")
    .env({"HF_HOME": MODELS_DIR, "HF_HUB_ENABLE_HF_TRANSFER": "1", "PYTHONPATH": LS_DIR})
)
LIPSYNC_STEPS = int(os.environ.get("LIPSYNC_STEPS", "12"))  # was 20; mouths still look right
TALK_SECONDS = NUM_FRAMES / FPS  # one spoken line per ~5 s clip
CLIP_SECONDS = (8, 10)  # longer silent scenes a preset can ask for (LTX, like Studio's 8 and 10 s clips)

# Voice + video in one pass: LTX-2.3 (Lightricks, open weights, not gated) makes the picture AND the
# speech together, so mouths, voice and expressions match like real UGC. 8-step distilled checkpoint.
# Falls back to Wan + Kokoro + LatentSync if it fails. Set VOICE_ENGINE=classic in the secret to turn it off.
LTX_ID = "diffusers/LTX-2.3-Distilled-Diffusers"
LTX_STEPS = 8
# Two-stage render (LTX's own recipe): 8 steps at half size, a 2x latent upscaler, then 3 refine
# steps at full size. Sharper than one pass, and most steps run on a quarter of the pixels.
LTX_TWO_STAGE = os.environ.get("LTX_TWO_STAGE", "1") == "1"
# Final size of a talking clip per frame size the scene asks for (native 1080p when set).
LTX_OUT = {(704, 1280): (704, 1280), (1280, 704): (1280, 704), (960, 960): (960, 960)}
# Lightricks' own 2x spatial upscaler for LTX-2.3 (original checkpoint, loaded into diffusers' model).
UPSAMPLER_REPO = "Lightricks/LTX-2.3"
ltx_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "torch==2.9.1", "diffusers==0.43.0", "transformers==5.23.0", "accelerate", "sentencepiece",
        "av", "imageio[ffmpeg]", "pillow", "numpy", "huggingface_hub",
    )
    .env({"HF_HOME": MODELS_DIR, "PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True"})
)
# The photo model runs on the newer libraries too (QwenImageEditPlusPipeline, LoRA loading).
edit_image = ltx_image.pip_install("torchvision==0.24.1", "peft", "supabase==2.22.4")
VOICE_STYLE = {  # Kokoro voice id -> how LTX should make the voice sound
    "a": "a bright, upbeat, natural young American",
    "b": "a warm, natural British",
}


def _silent_prompt(prompt: str, product: bool = False) -> str:
    """Scene prompt for a clip with no speech (silent or narrator scenes), rendered by the fast LTX model."""
    clean = _keep_framing(re.sub(r"[\"“][^\"”]*[\"”]", "", prompt).strip())
    return (f"{clean.rstrip(' .')}{SHARP}.{PRODUCT_STEADY if product else ''}{SAME_LOOK}{HUMAN_MOTION} Nobody talks: mouths stay relaxed or softly smiling, no speaking, "
            "no lip movement. The audio is only quiet, soft room tone, with no voices and no music.")


CLOTHING_WORDS = re.compile(
    r"\b(sweater|sweatshirt|hoodie|cardigan|jumper|pullover|t-shirt|shirt|blouse|crop top|tank top|cami|dress|"
    r"skirt|pants|trousers|joggers|leggings|jeans|shorts|jacket|coat|blazer|vest|lounge ?set|two-piece|"
    r"matching set|outfit|tracksuit|romper|jumpsuit|bodysuit|loungewear|pajamas?|swimsuit|bikini|lingerie|bra)\b",
    re.I)


def _no_clothes(person: str) -> str:
    """A person description cut before any words about what they wear ("..., wearing a green dress")."""
    if not person:
        return ""
    cut = re.split(r",?\s+\b(?:wearing|dressed|in a|in an|with (?:a|an) (?:\w+ )?(?:dress|top|shirt|jacket))\b",
                   person, maxsplit=1)[0]
    return cut.rstrip(" ,.") + "."


def _is_clothing(product_desc: str) -> bool:
    """True when the product photo shows something worn on the body, so she wears it instead of holding it."""
    return bool(CLOTHING_WORDS.search(product_desc or ""))


# Image-to-video models re-invent the face when a prompt asks for a closer shot than the starting
# picture (Daniel, 2026-12-24: scene 2 was a "close-up" of a full-body photo and showed a different
# woman). Keep the picture's framing and say plainly that the person and outfit stay the same.
SAME_LOOK = (" The camera keeps the same framing as the starting picture the whole time, with no zoom in and "
             "no cut to a close-up. The person keeps exactly the same face, hair, skin and outfit as in the "
             "starting picture.")
# No "no text/captions" sentence here on purpose: naming text in an LTX prompt makes it draw garbled captions
# (2026-11-20 test, and Daniel's 2026-12-28 grey-set video showed "Tap the ink beiw..."). Text stays in NEGATIVE.


# Daniel, 2026-12-28: "make it move like a human". His favourite clip (the 8 s hoodie try-on) moved at real-life
# speed with relaxed, continuous motion. Added to every LTX clip so all videos move that way.
HUMAN_MOTION = (" Anyone in the shot moves like a real person filmed on a phone: relaxed and unhurried, at real-life speed, with "
                "natural weight shifts, breathing and small idle movements between actions, every move flowing "
                "smoothly into the next. No sudden jerks, no robotic, stiff, sped-up or slow-motion movement, "
                "no warping or morphing of the body or clothes. Real human skin with visible pores, natural texture "
                "and a little natural shine, lit by soft window light with gentle shadows; never smooth, waxy, "
                "airbrushed or plastic-looking skin.")

# "no text on screen" in a prompt still makes LTX draw text, so such phrases are cut before the video model.
_NO_TEXT = re.compile(
    r"[,;]?\s*\b(with )?no\s+(on[- ]screen\s+)?(text|captions?|subtitles?|words|letters|logos?)\b"
    r"(\s*(,|or|and)\s*(no\s+)?(on[- ]screen\s+)?(text|captions?|subtitles?|words|letters|logos?)\b)*"
    r"(\s+(anywhere\s+)?(on|in)\s+(the\s+)?(screen|frame|video|picture))?", re.I)


def _keep_framing(prompt: str) -> str:
    prompt = _NO_TEXT.sub("", prompt)
    prompt = re.sub(r"\s+([,.])", r"\1", re.sub(r"\.\s*\.", ".", prompt)).strip()
    return re.sub(r"\b(extreme |tight |medium |very )?close[- ]up( shot)?\b", "shot", prompt, flags=re.I)


def _strip_audio(video: bytes) -> bytes:
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as d:
        src, out = f"{d}/in.mp4", f"{d}/out.mp4"
        open(src, "wb").write(video)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-an", "-c:v", "copy", out], check=True)
        return open(out, "rb").read()


def _voice_prompt(prompt: str, line: str, voice: str, product: bool = False) -> str:
    """Scene prompt + the exact words, written the way LTX-2 captions describe sound."""
    male = len(voice) > 1 and voice[1] == "m"
    who, pron, poss = ("man", "He", "his") if male else ("woman", "She", "her")
    style = VOICE_STYLE.get(voice[:1], VOICE_STYLE["a"])
    line = line.strip().replace('"', "'")
    # Drop any sentence in the shot prompt that has its own spoken words, so only the line is said.
    clean = re.sub(r"[\"“][^\"”]*[\"”]", "", prompt)
    clean = re.sub(r"\b(says?|saying|said)\b([^.'\"]*?)'[^']*'", r"\1", clean)
    keep = [x for x in re.split(r"(?<=[.!?])\s+", clean.strip()) if not re.search(r"\b(says?|saying|said)\b", x)]
    prompt = _keep_framing(" ".join(keep) or prompt)
    return (
        f"{prompt.rstrip(' .')}{SHARP}.{PRODUCT_STEADY if product else ''}{SAME_LOOK}{HUMAN_MOTION} {pron} speaks directly to the camera the whole time in {style} {who}'s "
        f"voice, casual and excited like talking to a friend, saying: \"{line}\" {pron} says every word clearly "
        f"at an easy pace, finishes the whole sentence, then smiles at the camera. {poss.capitalize()} lips, jaw "
        f"and face move naturally in sync with every word. The audio is only {poss} clear, close phone-microphone "
        "voice in a quiet room, with no music and no other sounds."
    )


web_image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "fastapi[standard]", "supabase==2.22.4"
)
with web_image.imports():
    from fastapi import HTTPException, Request


def _sb():
    from supabase import create_client

    return create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])


def _claim(sb, job_id: str) -> dict | None:
    """Move a job from queued to running exactly once, so retries never run it twice."""
    res = (
        sb.table("generation_jobs")
        .update({"status": "running"})
        .eq("id", job_id)
        .eq("status", "queued")
        .execute()
    )
    return res.data[0] if res.data else None


def _finish(sb, job_id: str, *, output=None, error=None, gpu_seconds=None):
    sb.table("generation_jobs").update(
        {
            "status": "failed" if error else "succeeded",
            "output": output,
            "error": (error or None) and str(error)[:2000],
            "gpu_seconds": gpu_seconds,
        }
    ).eq("id", job_id).execute()


def _stage(sb, job_id: str, stage: str, t0: float):
    """Record how far a running job has got, so a slow or stuck step is visible in the database."""
    try:
        sb.table("generation_jobs").update(
            {"output": {"stage": stage, "seconds": round(time.time() - t0)}}
        ).eq("id", job_id).execute()
    except Exception as e:  # noqa: BLE001
        print(f"stage update failed: {e!r}", flush=True)
    print(f"[{job_id}] {stage} at {time.time() - t0:.0f}s", flush=True)


def _settle_project(sb, project_id: str):
    """When no jobs are left running, mark the project ready (or failed if nothing worked).
    The call that flips it out of "generating" also joins the scenes into one full video."""
    jobs = (
        sb.table("generation_jobs")
        .select("id, status, job_type, input, output, owner_id, created_at")
        .eq("project_id", project_id)
        .execute()
        .data
    )
    if any(j["status"] in ("queued", "running") for j in jobs):
        return
    ok = any(j["status"] == "succeeded" and j["job_type"] == "video" for j in jobs)
    # Only the one caller that actually changes the status gets rows back, so two scenes
    # finishing at the same moment can't both build the full video.
    flipped = (
        sb.table("projects").update({"status": "ready" if ok else "failed"})
        .eq("id", project_id).eq("status", "generating").execute().data
    )
    if not ok or not flipped:
        return
    try:
        _make_full_video(sb, flipped[0], jobs)
    except Exception as e:  # noqa: BLE001
        # The separate scene clips are still there, so never fail the project over this.
        print(f"joining the scenes failed: {e!r}", flush=True)


CAPTION_FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def _caption_lines(text: str, size: int, max_w: int, max_lines: int) -> list[str]:
    """Word-wrap a caption so every line fits max_w pixels at this font size."""
    try:
        from PIL import ImageFont
        font = ImageFont.truetype(CAPTION_FONT, size)
        width = lambda t: font.getlength(t)  # noqa: E731
    except Exception:  # noqa: BLE001
        width = lambda t: len(t) * size * 0.62  # noqa: E731
    lines: list[str] = []
    for word in text.split():
        if lines and width(lines[-1] + " " + word) <= max_w:
            lines[-1] += " " + word
        else:
            lines.append(word)
    return lines[:max_lines]


def _plain_caption(text: str) -> str:
    """The caption font has no emoji, so drop them (they would show as empty boxes)."""
    import re
    text = re.sub(r"[\U00010000-\U0010FFFF\u2600-\u27BF\uFE0F\u200D]", "", text or "")
    return re.sub(r"\s+", " ", text).strip()


def _burn_caption(video: bytes, title: str, sub: str, w: int, h: int) -> bytes:
    """Burn TikTok-style text onto the whole video: the big line (a hook such as "Girl, why are we
    not talking about this outfit?!") in bold white with a black outline near the top, wrapped to
    fit, and the small line (the call to action) in yellow lower down. Both stay clear of TikTok's
    own buttons on the right and its caption area at the bottom."""
    import subprocess
    import tempfile

    title, sub = _plain_caption(title)[:110], _plain_caption(sub)[:90]
    big, small = int(h * 0.036), int(h * 0.028)
    max_w = int(w * 0.78)
    t_lines = _caption_lines(title, big, max_w, 4)
    s_lines = _caption_lines(sub, small, max_w, 3) if sub else []
    with tempfile.TemporaryDirectory() as d:
        src, out = f"{d}/in.mp4", f"{d}/out.mp4"
        open(src, "wb").write(video)
        parts = []

        def add(lines, size, color, y0, tag):
            for i, line in enumerate(lines):
                f = f"{d}/{tag}{i}.txt"
                open(f, "w").write(line)
                parts.append(
                    f"drawtext=fontfile={CAPTION_FONT}:textfile={f}:fontsize={size}:fontcolor={color}:"
                    f"borderw={max(2, size // 12)}:bordercolor=black:x=(w-text_w)/2:y={y0 + int(i * size * 1.22)}")

        add(t_lines, big, "white", int(h * 0.13), "t")
        add(s_lines, small, "0xFFD23F", int(h * 0.64), "s")
        if not parts:
            return video
        subprocess.run(["ffmpeg", "-y", "-i", src, "-vf", ",".join(parts), "-c:v", "libx264", "-preset", "medium",
                        "-crf", "17", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out],
                       check=True, capture_output=True)
        return open(out, "rb").read()


def _make_full_video(sb, project: dict, jobs: list[dict]):
    """Join the latest run's scene clips, in order, into one video saved as an "export" asset."""
    scripts = sorted((j for j in jobs if j["job_type"] == "script" and j["status"] == "succeeded"),
                     key=lambda j: j["created_at"])
    if not scripts:
        return
    run_id = scripts[-1]["id"]
    scenes = sorted(
        (j for j in jobs if j["job_type"] == "video" and j["status"] == "succeeded"
         and (j.get("input") or {}).get("script_job_id") == run_id
         and (j.get("output") or {}).get("storage_path")),
        key=lambda j: j["input"].get("scene_index", 0),
    )
    if not scenes:
        return
    w, h = FULL_SIZES.get(project.get("aspect_ratio") or "9:16", FULL_SIZES["9:16"])
    run_inp = scripts[-1].get("input") or {}
    k = UPSCALE.get(run_inp.get("resolution") or "", 1.0)
    w, h = int(round(w * k / 2)) * 2, int(round(h * k / 2)) * 2
    clips = [sb.storage.from_("media").download(j["output"]["storage_path"]) for j in scenes]
    data = _join_clips(clips, w, h)
    if (run_inp.get("caption_title") or "").strip():
        try:
            data = _burn_caption(data, run_inp["caption_title"], run_inp.get("caption_sub") or "", w, h)
        except Exception as ce:  # noqa: BLE001
            print(f"on-screen caption failed, keeping the video without it: {ce!r}", flush=True)
    path = f"{project['owner_id']}/{project['id']}/generated/{run_id}-full.mp4"
    sb.storage.from_("media").upload(path, data, {"content-type": "video/mp4", "upsert": "true"})
    exists = sb.table("assets").select("id").eq("storage_path", path).execute().data
    if not exists:
        sb.table("assets").insert({
            "owner_id": project["owner_id"],
            "project_id": project["id"],
            "kind": "export",
            "storage_path": path,
            "file_name": "Full video.mp4",
            "mime_type": "video/mp4",
            "size_bytes": len(data),
        }).execute()


JOIN_FADE = 0.4  # seconds of cross-dissolve between scenes in a finished video


def _join_clips(clips: list[bytes], w: int, h: int) -> bytes:
    """Play the clips back to back as one mp4. Clips without sound get silence so the
    voice stays in sync across the cuts."""
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as d:
        parts = []
        for i, clip in enumerate(clips):
            src, out = f"{d}/in{i}.mp4", f"{d}/part{i}.mp4"
            open(src, "wb").write(clip)
            has_audio = subprocess.run(
                ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", src],
                capture_output=True, text=True,
            ).stdout.strip() != ""
            cmd = ["ffmpeg", "-y", "-i", src]
            if not has_audio:
                cmd += ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-shortest"]
            cmd += ["-map", "0:v:0", "-map", "0:a:0" if has_audio else "1:a:0",
                    "-vf", f"fps={FPS},scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos,"
                           f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,unsharp=5:5:0.4:5:5:0.0,noise=c0s=3:c0f=t,setsar=1,format=yuv420p",
                    "-af", "aresample=44100,aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11",
                    "-c:v", "libx264", "-preset", "medium" if w * h <= 1920 * 1080 else "veryfast", "-crf", "17",
                    "-c:a", "aac", "-b:a", "160k", out]
            subprocess.run(cmd, check=True, capture_output=True)
            parts.append(out)
        final = f"{d}/full.mp4"
        if len(parts) > 1:
            # Daniel, 2026-12-28: "smooth cuts transitions". Every scene starts from the same photo, so a
            # hard cut jumps back to the starting pose; a short cross-dissolve (picture and sound) hides it.
            try:
                durs = [float(subprocess.run(
                    ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p],
                    capture_output=True, text=True).stdout.strip()) for p in parts]
                graph, v, a, length = [], "[0:v]", "[0:a]", durs[0]
                for k in range(1, len(parts)):
                    td = min(JOIN_FADE, durs[k - 1] / 3, durs[k] / 3)
                    graph.append(f"{v}settb=AVTB[xa{k}];[{k}:v]settb=AVTB[xb{k}];"
                                 f"[xa{k}][xb{k}]xfade=transition=fade:duration={td:.3f}:offset={length - td:.3f}[v{k}]")
                    graph.append(f"{a}[{k}:a]acrossfade=d={td:.3f}[a{k}]")
                    length += durs[k] - td
                    v, a = f"[v{k}]", f"[a{k}]"
                cmd = ["ffmpeg", "-y"]
                for p in parts:
                    cmd += ["-i", p]
                cmd += ["-filter_complex", ";".join(graph), "-map", v, "-map", a,
                        "-c:v", "libx264", "-preset", "medium" if w * h <= 1920 * 1080 else "veryfast", "-crf", "17",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", final]
                subprocess.run(cmd, check=True, capture_output=True)
                return open(final, "rb").read()
            except Exception as je:  # noqa: BLE001
                print(f"cross-dissolve join failed, using plain cuts: {je!r}", flush=True)
        listing = f"{d}/list.txt"
        open(listing, "w").write("".join(f"file '{p}'\n" for p in parts))
        subprocess.run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", listing, "-c", "copy",
                        "-movflags", "+faststart", final], check=True, capture_output=True)
        return open(final, "rb").read()


# The editor's effects, named like Final Cut Pro's (the web app previews them with CSS in
# src/lib/editor-fx.ts). {w}/{h} are the output size; {n} keeps filter labels unique when effects stack.
_SEPIA = "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131"
_GLOW = "split[g{n}a][g{n}b];[g{n}b]gblur=sigma={s}[g{n}c];[g{n}a][g{n}c]blend=all_mode={m}"
EDIT_EFFECTS = {
    # Blur
    "blur": "gblur=sigma=6",
    "defocus": "gblur=sigma=3,eq=brightness=0.02",
    "directional": "avgblur=sizeX=18:sizeY=1",
    "softfocus": _GLOW.replace("{s}", "8").replace("{m}", "average"),
    "sharpen": "unsharp=5:5:1.0",
    # Color
    "colorboard": "eq=saturation=1.3:contrast=1.05",
    "bw": "hue=s=0",
    "broadcast": "eq=contrast=0.95:saturation=0.9",
    "colorize": "hue=s=0,colorbalance=rs=.25:gs=.05:bs=-.2:rm=.2:bm=-.15,eq=saturation=2",
    "huesat": "hue=h=10:s=1.5",
    "sepia": _SEPIA,
    "tint": "colorbalance=rs=-.15:gs=.02:bs=.2:rm=-.1:bm=.15",
    "warm": "colorbalance=rs=.08:gs=.02:bs=-.08,eq=saturation=1.15",
    "cool": "colorbalance=rs=-.06:bs=.08",
    # Color Presets
    "vivid": "eq=saturation=1.4:contrast=1.1",
    "teal": "colorbalance=rs=-.08:bs=.1:rh=.1:bh=-.08,eq=saturation=1.2:contrast=1.05",
    "fade": "eq=contrast=0.85:brightness=0.05:saturation=0.85",
    "bleach": "eq=saturation=0.4:contrast=1.3",
    "cinematic": "colorbalance=rs=-.08:bs=.1:rh=.1:bh=-.08,eq=saturation=1.2:contrast=1.12,vignette=PI/4",
    # Comic Looks
    "comic": "eq=contrast=1.5:saturation=1.6,unsharp=7:7:2",
    "comiccool": "eq=contrast=1.5:saturation=1.4,colorbalance=rs=-.05:bs=.15,unsharp=7:7:2",
    "comicink": "hue=s=0,eq=contrast=3:brightness=0.1,unsharp=7:7:2.5",
    "comicmono": "hue=s=0,eq=contrast=1.8,unsharp=7:7:2",
    "comicsepia": _SEPIA + ",eq=contrast=1.5,unsharp=7:7:2",
    "comicvintage": ("colorchannelmixer=.7:.4:.1:0:.2:.8:.1:0:.1:.3:.6,eq=contrast=1.4:saturation=1.2,"
                     "unsharp=7:7:1.5,noise=alls=10:allf=t"),
    # Distortion
    "pixel": "scale={pw}:{ph}:flags=neighbor,scale={w}:{h}:flags=neighbor",
    # Light
    "bright": "eq=brightness=0.08",
    "glow": _GLOW.replace("{s}", "14").replace("{m}", "screen:all_opacity=0.45"),
    "bloom": _GLOW.replace("{s}", "24").replace("{m}", "screen:all_opacity=0.8") + ",eq=contrast=0.92",
    "artificial": "colorbalance=rh=.12:gh=.05:bh=-.05,eq=brightness=0.04:saturation=1.1",
    "spotlight": "eq=brightness=0.05,vignette=angle=PI/2.5",
    # Looks
    "noir": "hue=s=0,eq=contrast=1.45:brightness=-0.03,vignette=PI/4",
    "dream": _GLOW.replace("{s}", "20").replace("{m}", "screen:all_opacity=0.6") + ",eq=saturation=1.15",
    "nightvision": ("hue=s=0,colorchannelmixer=.2:.2:.2:0:.5:.6:.3:0:.1:.1:.1,eq=brightness=0.05,"
                    "noise=alls=14:allf=t"),
    # Masks
    "vignette": "vignette=PI/4",
    "graduated": "format=yuv420p,geq=lum='lum(X,Y)*(0.55+0.45*min(1,Y/(H*0.6)))':cb='cb(X,Y)':cr='cr(X,Y)'",
    # Nostalgia
    "tv50s": "hue=s=0,eq=contrast=1.25,noise=alls=22:allf=t,vignette=PI/4",
    "agedfilm": _SEPIA + ",noise=alls=18:allf=t,eq=contrast=1.1,vignette=PI/4",
    "agedpaper": _SEPIA + ",eq=contrast=0.8:brightness=0.06",
    "super8": ("colorchannelmixer=.8:.3:.1:0:.2:.8:.1:0:.1:.2:.6,eq=saturation=1.3:contrast=1.1,gblur=sigma=0.8,"
               "noise=alls=12:allf=t,vignette=PI/4"),
    # Stylize
    "noise": "noise=alls=30:allf=t",
    "alien": "hue=h=90:s=1.5",
    "invert": "negate",
}

# Transitions into the next clip (ffmpeg xfade names; the editor only offers these).
EDIT_TRANSITIONS = {
    "hblur", "pixelize", "fade", "dissolve", "fadeblack", "fadegrays", "distance", "fadewhite",
    "smoothleft", "smoothright", "smoothup", "smoothdown", "slideleft", "slideright", "slideup", "slidedown",
    "squeezeh", "squeezev", "zoomin", "circlecrop", "rectcrop", "horzopen", "vertopen", "hlslice", "vuslice",
    "wipeleft", "wiperight", "wipeup", "wipedown", "diagtl", "wipetl", "circleopen", "circleclose", "radial",
}

_ROBOT = "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75"


def _pitch(f: float) -> str:
    """Change the voice's pitch but keep its timing (the audio is 44.1 kHz here)."""
    return f"asetrate={int(44100 * f)},aresample=44100,atempo={1 / f:.4f}"


# Audio effects, named like Final Cut's. The audio is 44.1 kHz stereo by the time these run.
EDIT_AUDIO = {
    # Distortion
    "bitcrusher": "acrusher=bits=6:mode=log:aa=1",
    "overdrive": "volume=3,asoftclip=type=tanh,volume=0.6",
    "radio": "highpass=f=300,lowpass=f=3000,acompressor=threshold=0.2:ratio=4,volume=1.4",
    "shortwave": "highpass=f=400,lowpass=f=2200,acrusher=bits=10:mode=log,volume=1.4",
    "phone": "highpass=f=500,lowpass=f=2400,volume=1.5",
    "television": "highpass=f=200,lowpass=f=5000",
    "lowtech": "lowpass=f=4000,acrusher=bits=8",
    # Echo
    "echo": "aecho=0.8:0.7:120:0.35",
    "stereodelay": "aecho=0.8:0.7:250|300:0.4|0.35",
    "multitap": "aecho=0.8:0.8:150|300|450|600:0.4|0.3|0.2|0.1",
    # EQ
    "eq": "anull",
    "bass": "bass=g=8",
    "lessbass": "bass=g=-10",
    "lesstreble": "treble=g=-10",
    "brighter": "treble=g=6",
    "removehigh": "lowpass=f=4000",
    "removelow": "highpass=f=150",
    "muffled": "lowpass=f=600",
    # Levels
    "loud": "dynaudnorm=f=200",
    "compressor": "acompressor=threshold=0.06:ratio=4:makeup=1.5",
    "limiter": "alimiter=limit=0.5",
    "noisegate": "agate=threshold=0.03",
    # Modulation
    "tremolo": "tremolo=f=6:d=0.6",
    "chorus": "chorus=0.7:0.9:55:0.4:0.25:2",
    "flanger": "flanger=delay=2:depth=3:speed=0.3:regen=40",
    "phaser": "aphaser=type=t:speed=0.5",
    "vibrato": "vibrato=f=6:d=0.5",
    # Spaces
    "smallroom": "aecho=0.8:0.5:20|35|50:0.3|0.2|0.1",
    "room": "aecho=0.8:0.6:40|70|110:0.35|0.25|0.15",
    "largeroom": "aecho=0.8:0.8:60|110|170|240:0.4|0.3|0.2|0.12",
    "hall": "aecho=0.8:0.8:90|180|320:0.4|0.3|0.2",
    "cathedral": "aecho=0.8:0.9:350|700|1050:0.5|0.3|0.15,lowpass=f=6000",
    # Specialized
    "rumble": "highpass=f=80",
    "humremove": "bandreject=f=60:w=4,bandreject=f=120:w=4",
    "deesser": "deesser",
    # Voice
    "clear": "highpass=f=90,treble=g=4,acompressor=threshold=0.1:ratio=3",
    "helium": _pitch(1.5),
    "chipmunk": _pitch(1.25),
    "deep": _pitch(0.85),
    "monster": _pitch(0.7),
    "robot": _ROBOT,
    "alienvoice": _pitch(1.2) + ",flanger=delay=2:depth=4:speed=0.5",
    "disguised": _pitch(0.9) + ",highpass=f=300,lowpass=f=3500",
    "transformer": _pitch(0.75) + "," + _ROBOT,
}


def _db(v: float) -> float:
    return 10 ** (v / 20)


def _pro_audio(fx: str, raw) -> str | None:
    """The pro effects' own settings (editor's audio-params.ts): a real compressor, limiter, gate or 7-band EQ.
    None when the clip has no settings for it (older timelines), so the fixed preset is used."""
    if not isinstance(raw, dict):
        return None

    def n(key: str, lo: float, hi: float, default: float) -> float:
        try:
            v = float(raw.get(key, default))
        except (TypeError, ValueError):
            v = default
        return min(hi, max(lo, v)) if v == v else default

    if n("bypass", 0, 1, 0) >= 1:
        return "anull"
    if fx in ("compressor", "loud"):
        knee, thr, ratio = n("knee", 0, 18, 9), n("threshold", -60, 0, -24), n("ratio", 1, 20, 4)
        makeup = n("makeup", 0, 30, 0) + ((-thr * (1 - 1 / ratio)) / 2 if n("autoGain", 0, 1, 0) >= 1 else 0)
        f = (f"acompressor=level_in={_db(n('inGain', -24, 24, 0)):.4f}:threshold={max(0.000976563, _db(thr)):.6f}"
             f":ratio={ratio:.2f}:attack={n('attack', 0.1, 200, 20):.2f}"
             f":release={n('release', 10, 2000, 250):.1f}:knee={min(8.0, max(1.0, _db(knee))):.4f}"
             f":makeup={min(64.0, _db(makeup)):.4f}:mix={n('mix', 0, 100, 100) / 100:.3f}"
             f":detection=rms:link=average")
        out = n("outGain", -24, 24, 0)
        if abs(out) >= 0.01:
            f += f",volume={out:.2f}dB"
        if n("limitOn", 0, 1, 0) >= 1:
            f += f",alimiter=limit={max(0.0625, _db(n('limit', -24, 0, -1))):.5f}:attack=1:release=50:level=0"
        return f
    if fx == "limiter":
        return (f"alimiter=level_in={_db(n('gain', 0, 24, 0)):.4f}:limit={max(0.0625, _db(n('ceiling', -24, 0, -1))):.5f}"
                f":attack={n('attack', 0.5, 20, 5):.2f}:release={n('release', 1, 1000, 50):.1f}:level=0")
    if fx == "noisegate":
        return (f"agate=threshold={_db(n('threshold', -80, 0, -40)):.6f}:range={_db(n('range', -80, 0, -40)):.6f}"
                f":ratio={n('ratio', 1.5, 20, 4):.2f}:attack={n('attack', 0.1, 100, 2):.2f}"
                f":release={n('release', 10, 2000, 200):.1f}:detection=rms:link=average")
    if fx in ("eq", "bass", "lessbass", "lesstreble", "brighter", "removehigh", "removelow", "muffled", "rumble"):
        parts = []
        if n("hpOn", 0, 1, 0) >= 1:
            parts.append(f"highpass=f={n('hpF', 20, 20000, 80):.1f}:p=2")
        if abs(n("lsG", -24, 24, 0)) >= 0.01:
            parts.append(f"lowshelf=f={n('lsF', 20, 20000, 120):.1f}:t=s:w=1:g={n('lsG', -24, 24, 0):.2f}")
        for b in ("b1", "b2", "b3"):
            g = n(b + "G", -24, 24, 0)
            if abs(g) >= 0.01:
                parts.append(f"equalizer=f={n(b + 'F', 20, 20000, 1000):.1f}:t=q:w={n(b + 'Q', 0.1, 10, 1):.3f}:g={g:.2f}")
        if abs(n("hsG", -24, 24, 0)) >= 0.01:
            parts.append(f"highshelf=f={n('hsF', 20, 20000, 8000):.1f}:t=s:w=1:g={n('hsG', -24, 24, 0):.2f}")
        if n("lpOn", 0, 1, 0) >= 1:
            parts.append(f"lowpass=f={n('lpF', 20, 20000, 16000):.1f}:p=2")
        out = n("out", -24, 24, 0)
        if abs(out) >= 0.01:
            parts.append(f"volume={out:.2f}dB")
        return ",".join(parts) or "anull"
    return None


def _edit_list(it: dict, many: str, one: str, known: dict) -> list[str]:
    """A clip's stacked effects (newer timelines) or its single one (older), known ids only, max 4."""
    raw = it.get(many)
    ids = raw if isinstance(raw, list) else ([it.get(one)] if it.get(one) else [])
    return [str(x) for x in ids if str(x) in known][:4]


def _edit_num(it: dict, key: str, lo: float, hi: float, default: float) -> float:
    try:
        v = float(it.get(key) if it.get(key) is not None else default)
    except (TypeError, ValueError):
        v = default
    return min(hi, max(lo, v))


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) < 1e6


def _render_edit(clips: list[tuple[bytes, dict]], w: int, h: int) -> bytes:
    """The editor's export: trim each clip, set its speed, zoom/pan/flip, color, look, text, fades,
    volume and audio effect, then join them with each clip's transition into the next."""
    import subprocess
    import tempfile

    # Storage takes files up to 50 MB, so cap the bitrate by the video's length (noisy looks like
    # 50s TV or Aged Film otherwise make huge files).
    total = sum(max(0.1, float(it.get("out") or 5) - float(it.get("in") or 0)) / _edit_num(it, "speed", 0.5, 2.0, 1.0)
                for _, it in clips)
    kbps = int(max(1500, min(12000, 40_000 * 8 / max(total, 1) - 200)))
    enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-maxrate", f"{kbps}k", "-bufsize", f"{kbps * 2}k"]

    with tempfile.TemporaryDirectory() as d:
        parts, durs = [], []
        for i, (clip, it) in enumerate(clips):
            src, out = f"{d}/in{i}.mp4", f"{d}/part{i}.mp4"
            open(src, "wb").write(clip)
            start = max(0.0, float(it.get("in") or 0))
            end = max(start + 0.1, float(it.get("out") or start + 5))
            speed = _edit_num(it, "speed", 0.5, 2.0, 1.0)
            dur = (end - start) / speed
            zoom = _edit_num(it, "zoom", 1.0, 2.0, 1.0)
            vol = _edit_num(it, "volume", 0.0, 2.0, 1.0)
            px, py = _edit_num(it, "panX", -1, 1, 0), _edit_num(it, "panY", -1, 1, 0)
            zw, zh = int(w * zoom / 2) * 2, int(h * zoom / 2) * 2
            vf = (f"setpts=(PTS-STARTPTS)/{speed:.3f},fps={FPS},"
                  f"scale={zw}:{zh}:force_original_aspect_ratio=increase:flags=lanczos,"
                  f"crop={w}:{h}:(iw-{w})*{(1 + px) / 2:.3f}:(ih-{h})*{(1 + py) / 2:.3f}")
            if it.get("flip"):
                vf += ",hflip"
            br, ct, sat = (_edit_num(it, "brightness", -0.3, 0.3, 0), _edit_num(it, "contrast", 0.5, 1.5, 1),
                           _edit_num(it, "saturation", 0.0, 2.0, 1))
            if (br, ct, sat) != (0, 1, 1):
                vf += f",eq=brightness={br:.3f}:contrast={ct:.3f}:saturation={sat:.3f}"
            for n, fx in enumerate(_edit_list(it, "effects", "effect", EDIT_EFFECTS)):
                vf += "," + EDIT_EFFECTS[fx].format(w=w, h=h, pw=max(2, w // 24), ph=max(2, h // 24), n=n)
            text = (it.get("text") or "").strip()[:60]
            if text:
                open(f"{d}/t{i}.txt", "w").write(text)
                vf += (f",drawtext=fontfile={CAPTION_FONT}:textfile={d}/t{i}.txt:fontsize={int(h * 0.04)}:"
                       f"fontcolor=white:box=1:boxcolor=black@0.55:boxborderw={int(h * 0.012)}:"
                       f"x=(w-text_w)/2:y=h*0.78")
            af = f"aresample=44100,aformat=channel_layouts=stereo,atempo={speed:.3f},volume={vol:.2f}"
            pro = it.get("audioParams") if isinstance(it.get("audioParams"), dict) else {}
            for fx in _edit_list(it, "audioFxs", "audioFx", EDIT_AUDIO):
                af += "," + (_pro_audio(fx, pro.get(fx)) or EDIT_AUDIO[fx])
            fi = min(_edit_num(it, "fadeIn", 0, 3, 0), dur / 2)
            fo = min(_edit_num(it, "fadeOut", 0, 3, 0), dur / 2)
            if fi > 0:
                vf += f",fade=t=in:st=0:d={fi:.2f}"
                af += f",afade=t=in:st=0:d={fi:.2f}"
            if fo > 0:
                vf += f",fade=t=out:st={dur - fo:.3f}:d={fo:.2f}"
                af += f",afade=t=out:st={dur - fo:.3f}:d={fo:.2f}"
            # Sound-only fades: the handles on the clip's waveform, like Final Cut's audio fade handles.
            afi = min(_edit_num(it, "audioFadeIn", 0, 30, 0), dur / 2)
            afo = min(_edit_num(it, "audioFadeOut", 0, 30, 0), dur / 2)
            if afi > 0:
                af += f",afade=t=in:st=0:d={afi:.2f}:curve=tri"
            if afo > 0:
                af += f",afade=t=out:st={dur - afo:.3f}:d={afo:.2f}:curve=tri"
            vf += ",setsar=1,format=yuv420p"
            af += ",aresample=44100,aformat=channel_layouts=stereo"
            has_audio = subprocess.run(
                ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", src],
                capture_output=True, text=True,
            ).stdout.strip() != ""
            cmd = ["ffmpeg", "-y", "-ss", f"{start:.3f}", "-to", f"{end:.3f}", "-i", src]
            if not has_audio:
                cmd += ["-f", "lavfi", "-t", f"{end - start:.3f}", "-i", "anullsrc=r=44100:cl=stereo"]
            cmd += ["-map", "0:v:0", "-map", "0:a:0" if has_audio else "1:a:0", "-vf", vf, "-af", af,
                    "-t", f"{dur:.3f}", *enc, "-c:a", "aac", "-b:a", "160k", out]
            r = subprocess.run(cmd, capture_output=True, text=True)
            if r.returncode != 0:
                raise RuntimeError(f"clip {i + 1}: {r.stderr[-400:]}")
            parts.append(out)
            durs.append(float(subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out],
                capture_output=True, text=True).stdout.strip() or dur))
        final = f"{d}/full.mp4"
        trans = [(it.get("transition") or "") for _, it in clips[:-1]]
        if not any(t in EDIT_TRANSITIONS for t in trans):
            listing = f"{d}/list.txt"
            open(listing, "w").write("".join(f"file '{p}'\n" for p in parts))
            subprocess.run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", listing, "-c", "copy",
                            "-movflags", "+faststart", final], check=True, capture_output=True)
            return open(final, "rb").read()
        # Join in one pass: xfade/acrossfade where a clip has a transition, a plain concat elsewhere.
        graph, v, a, length = [], "[0:v]", "[0:a]", durs[0]
        for k in range(1, len(parts)):
            _, it = clips[k - 1]
            t = trans[k - 1]
            nv, na = f"[v{k}]", f"[a{k}]"
            if t in EDIT_TRANSITIONS:
                td = min(_edit_num(it, "transitionDur", 0.2, 2.0, 0.6), durs[k - 1] / 2, durs[k] / 2)
                # concat and the inputs can differ in time base, which xfade refuses, so match them first.
                graph.append(f"{v}settb=AVTB[xa{k}];[{k}:v]settb=AVTB[xb{k}];"
                             f"[xa{k}][xb{k}]xfade=transition={t}:duration={td:.3f}:offset={length - td:.3f}{nv}")
                graph.append(f"{a}[{k}:a]acrossfade=d={td:.3f}{na}")
                length += durs[k] - td
            else:
                graph.append(f"{v}{a}[{k}:v][{k}:a]concat=n=2:v=1:a=1{nv}{na}")
                length += durs[k]
            v, a = nv, na
        cmd = ["ffmpeg", "-y"]
        for p in parts:
            cmd += ["-i", p]
        cmd += ["-filter_complex", ";".join(graph), "-map", v, "-map", a, *enc, "-c:a", "aac", "-b:a", "160k",
                "-movflags", "+faststart", final]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError(f"joining clips: {r.stderr[-400:]}")
        return open(final, "rb").read()


def _exact_lines(idea: str, n: int) -> list[str | None] | None:
    """If the customer put the spoken words in quotes, split exactly those words across the
    n scenes (whole sentences, balanced by length) so the avatar says them word for word.
    With fewer sentences than scenes, the first scenes get one sentence each and the rest
    are None (those scenes keep the script writer's own line)."""
    quotes = re.findall(r'[\u201c"]([^\u201d"]{12,})[\u201d"]', idea or "")
    if not quotes or n < 1:
        return None
    text = " ".join(q.strip() for q in quotes)
    sentences = [x.strip() for x in re.split(r"(?<=[.!?])\s+", text) if x.strip()]
    # A tiny sentence like "Wait!" rides with the next one instead of being a scene alone.
    merged: list[str] = []
    for x in sentences:
        if merged and len(merged[-1].split()) < 3:
            merged[-1] = f"{merged[-1]} {x}"
        else:
            merged.append(x)
    sentences = merged
    if not sentences:
        return None
    if len(sentences) <= n:
        return sentences + [None] * (n - len(sentences))
    total = sum(len(x.split()) for x in sentences)
    groups: list[list[str]] = [[] for _ in range(n)]
    done, g = 0, 0
    for k, sent in enumerate(sentences):
        # Move to the next scene once this one has its share, keeping a sentence for each later scene.
        while g < n - 1 and done >= total * (g + 1) / n and len(sentences) - k >= n - g - 1:
            g += 1
        groups[g].append(sent)
        done += len(sent.split())
    lines = [" ".join(x) for x in groups]
    return lines if all(lines) else None


def _append_card(video: bytes, card_png: bytes, w: int, h: int, seconds: float = 2.0) -> bytes:
    """Add a still card to the end of a clip, keeping the clip's sound if it has any."""
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as d:
        src, card, out = f"{d}/in.mp4", f"{d}/card.png", f"{d}/out.mp4"
        open(src, "wb").write(video)
        open(card, "wb").write(card_png)
        has_audio = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", src],
            capture_output=True, text=True,
        ).stdout.strip() != ""
        vf = f"fps={FPS},scale={w}:{h},setsar=1,format=yuv420p"
        cmd = ["ffmpeg", "-y", "-i", src, "-loop", "1", "-t", str(seconds), "-i", card]
        if has_audio:
            cmd += ["-f", "lavfi", "-t", str(seconds), "-i", "anullsrc=r=44100:cl=stereo",
                    "-filter_complex", f"[0:v]{vf}[a0];[1:v]{vf}[a1];[0:a]aresample=44100,aformat=channel_layouts=stereo[s0];"
                    "[a0][s0][a1][2:a]concat=n=2:v=1:a=1[v][a]", "-map", "[v]", "-map", "[a]", "-c:a", "aac"]
        else:
            cmd += ["-filter_complex", f"[0:v]{vf}[a0];[1:v]{vf}[a1];[a0][a1]concat=n=2:v=1:a=0[v]", "-map", "[v]"]
        cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out]
        subprocess.run(cmd, check=True, capture_output=True)
        return open(out, "rb").read()


# --------------------------------------------------------------------------- script


@app.cls(gpu=["L4", "A10G", "L40S", "A100-80GB", "H100"], image=gpu_image, volumes={MODELS_DIR: models}, secrets=secrets,
         timeout=600, scaledown_window=15)
class ScriptWriter:
    @modal.enter()
    def load(self):
        import torch
        from transformers import AutoProcessor, Qwen2_5_VLForConditionalGeneration

        # Keep photos small so the model fits on a 24 GB GPU.
        self.proc = AutoProcessor.from_pretrained(LLM_ID, min_pixels=256 * 28 * 28, max_pixels=640 * 28 * 28)
        self.model = Qwen2_5_VLForConditionalGeneration.from_pretrained(
            LLM_ID, torch_dtype=torch.bfloat16, device_map="cuda"
        )
        models.commit()

    def _chat(self, system: str, user: str, image=None, max_new_tokens: int = 1600, temperature: float = 0.8) -> str:
        content = ([{"type": "image"}] if image is not None else []) + [{"type": "text", "text": user}]
        msgs = [{"role": "system", "content": [{"type": "text", "text": system}]},
                {"role": "user", "content": content}]
        text = self.proc.apply_chat_template(msgs, add_generation_prompt=True, tokenize=False)
        batch = self.proc(text=[text], images=[image] if image is not None else None, return_tensors="pt").to("cuda")
        out = self.model.generate(**batch, max_new_tokens=max_new_tokens, temperature=temperature,
                                  top_p=0.9, do_sample=True)
        return self.proc.batch_decode(out[:, batch["input_ids"].shape[1]:], skip_special_tokens=True)[0]

    @modal.method()
    def enhance(self, idea: str, scenes: int = 3, talk: bool = True, style: str = "") -> str:
        """The Create box's Enhance prompt button: rewrite the customer's idea into a richer prompt
        they can read and edit before making the video."""
        look = ("a polished, premium TV commercial with a confident host in a bright modern office"
                if style == "tv" else "real, authentic UGC filmed on an iPhone (not AI-looking)")
        system = ("You improve prompts for an AI video ad generator. You keep the customer's idea, person, "
                  "product, setting and action, and make it vivid, specific and photo-realistic. "
                  "Reply with the improved prompt only: no title, no notes, no quotes around it.")
        user = (
            f"Customer's prompt: \"{idea.strip()}\"\n\n"
            f"Rewrite it as one improved prompt for a {scenes}-scene video (about {scenes * 5} seconds) in the "
            f"style of {look}. Rules: keep everything they asked for and never change their idea; "
            "write \"Scene 1:\", \"Scene 2:\" ... with one clear shot each; for every shot name the framing "
            "(close-up, medium shot), the camera (static tripod, handheld phone, slow push-in), the light "
            "(soft window daylight, golden hour), the person's look, outfit, expression and exact action, "
            "and the setting details; end with realism details (real skin texture, natural imperfections, "
            "sharp focus, true-to-life colors). "
            + ("If the customer wrote spoken words in quotes, keep those exact words in quotes in the same "
               "scene. If they wrote none, do not add any spoken words or quotes. " if talk else
               "The video is silent: no spoken words and no quotes. ")
            + "Under 230 words. Plain sentences only."
        )
        text = self._chat(system, user, max_new_tokens=500, temperature=0.6).strip()
        return text.strip().strip('"').strip()[:3000]

    def _describe(self, image) -> str:
        """Say exactly what the product in the customer's photo is, so nothing gets invented."""
        return self._chat(
            "You describe product photos for ad scripts. Be literal and specific.",
            "What exactly is the product in this photo? In 2-4 sentences give: what it is (and how many "
            "pieces if it is a set), its colors, prints or patterns, materials, and any text or brand on it. "
            "If it is clothing, also give the exact collar or neckline (for example a big fold-over collar, a "
            "hood, a crew neck), the closure (buttons, a zip, none), pockets, the fabric texture (for example "
            "curly sherpa, ribbed knit, smooth) and the fit and leg shape. Describe only the clothes, never the "
            "model wearing them. Do not guess anything you cannot see.",
            image=image, max_new_tokens=260, temperature=0.2,
        ).strip()

    @modal.method()
    def check(self, photo: bytes, outfit: str, person: str = "") -> str:
        """Checks a try-on photo: "ok", "outfit" (she still wears her own clothes; Daniel, 2026-12-29: the green
        dress the video then pulled off) or "person" (the photo shows the product photo's model instead of the
        avatar; 2026-12-29: brown wavy hair instead of Trinity's blonde curls). Unsure counts as ok."""
        from PIL import Image

        img = Image.open(io.BytesIO(photo)).convert("RGB")
        ask = lambda q: self._chat("You check try-on photos. Answer with one word: YES or NO.", q,  # noqa: E731
                                   image=img, max_new_tokens=4, temperature=0.01).strip().upper()
        wears = ask(f"The outfit: {outfit[:500]}\nIs the main person in this photo wearing this outfit on their body "
                    "(the same kind of top and bottom, the same color, the same collar or neckline and closure, and "
                    "the same fabric texture), and not their own different clothes?")
        print(f"try-on check, outfit: {wears!r}", flush=True)
        if wears.startswith("NO"):
            return "outfit"
        whole = ask("Is the whole person inside this photo, from the top of the hair down to the shoes, with "
                    "nothing cut off at the edges?")
        print(f"try-on check, framing: {whole!r}", flush=True)
        if whole.startswith("NO"):
            return "framing"
        if "hair" in person.lower():
            same = ask(f"The person should look like this: {person[:300]}\nDoes the main person in this photo have "
                       "this hair color, hair length and hair style, and this skin tone?")
            print(f"try-on check, person: {same!r}", flush=True)
            if same.startswith("NO"):
                return "person"
        return "ok"

    @modal.method()
    def product(self, photo: bytes) -> str:
        """The product description, for photo review runs queued before it named collars and closures."""
        from PIL import Image

        return self._describe(Image.open(io.BytesIO(photo)).convert("RGB"))

    @modal.method()
    def person(self, photo: bytes) -> str:
        """How the avatar looks without their clothes, for runs queued before scene rows carried it."""
        from PIL import Image

        return self._describe_person(Image.open(io.BytesIO(photo)).convert("RGB"), clothes=False)

    def _describe_person(self, image, clothes: bool = True) -> str:
        """One sentence on how the avatar looks, so every prompt shows the real person. Without clothes
        when the product is an outfit she will wear (her own clothes must not leak into the prompts)."""
        if not clothes:
            # Daniel, 2026-12-29: "a woman with light skin tone, wearing a long-sleeved dress and white sandals"
            # (no hair at all) told the photo model to dress her in her own clothes and the check had no hair to
            # compare. Ask only for hair and skin, and cut off anything about clothes that still comes back.
            out = self._chat(
                "You describe people in photos for video prompts. Be literal and specific.",
                "In one short sentence that starts with 'A woman with' or 'A man with', describe ONLY the main "
                "person's hair (color, length, and texture such as curly, wavy or straight) and skin tone. Never "
                "mention clothes, shoes, jewelry, pose or background. Do not guess ethnicity.",
                image=image, max_new_tokens=60, temperature=0.2,
            ).strip()
            return _no_clothes(out)
        return self._chat(
            "You describe people in photos for video prompts. Be literal and specific.",
            "Describe the main person in this photo in one sentence: apparent gender, age group, skin tone, "
            "hair color, length and style, and clothing. Do not guess ethnicity or anything you cannot see.",
            image=image, max_new_tokens=120, temperature=0.2,
        ).strip()

    def _write(self, title: str, offer: str, idea: str, subject: str, n: int, talk: bool = False,
               product_name: str = "", product_desc: str = "", person_desc: str = "", cta_line: str = "",
               narrator: bool = False, style: str = "", enhance: bool = True, minimal: bool = False) -> dict:
        ugc = subject != "product"  # a person is on screen: use the UGC creator style
        # Quoted spoken words go into the scenes word for word later (see _exact_lines), so the writer
        # doesn't need them. Leaving them in made it copy the quotes into its JSON unescaped, and the
        # reply couldn't be read ("Script model returned no scenes").
        idea = re.sub(r'[\u201c"]([^\u201d"]{12,})[\u201d"]', "their line", idea or "")
        tv = style == "tv" and ugc  # the TV look needs a person on screen (a host)
        if tv:
            # Learned from Daniel's "Viral Attraction" TV commercial reference (2026-12-02, 37 s, 16:9):
            # a confident spokesperson in a sharp outfit talks straight to camera in a bright modern office,
            # glowing light trails and floating screens animate around them, cuts every 2-3 s, then the
            # brand set in its own color, the product on screen, happy customers, and a logo end card.
            system = (
                "You write shot prompts for the Wan 2.2 AI video model in the style of a polished, premium TV "
                "commercial for a brand. Each prompt is one continuous 5-second shot. Style rules for EVERY "
                "shot: a confident, friendly spokesperson in a sharp, well-fitted outfit (blazer and blouse or "
                "shirt) standing and facing the camera; a bright, modern, high-end setting (open-plan glass "
                "office with soft bokeh, or a clean studio set washed in ONE warm brand color such as gold); "
                "bright, even, flattering commercial lighting with a soft rim light; smooth camera moves only "
                "(slow dolly-in, slow orbit, gentle crane), eye level; glowing light trails, floating glass "
                "screens, app cards and social icons swirl around them and react to their hand gestures; "
                "tack-sharp face and eyes, real skin texture, clean premium color, high production value, "
                "no readable text or logos drawn by the model. Reply with JSON only."
            )
            example = (
                "Medium shot, slow dolly-in, of a confident woman in her thirties with long wavy blonde hair, "
                "wearing a navy blazer over a light blue shirt, standing in a bright open-plan glass office "
                "with soft bokeh behind her. She smiles at the camera and raises one hand; a ring of glowing "
                "gold light trails and floating glass screens showing short videos swirls around her and "
                "follows her gesture. Bright, even commercial lighting with a soft rim light, tack-sharp face, "
                "realistic skin texture, premium TV commercial look."
            )
            recipe = (
                "Follow this shot order (it is how the best brand TV commercials are cut): scene 1 = HOOK, "
                "medium shot of the spokesperson in the bright office, she speaks to camera as glowing light "
                "trails start to circle her; scene 2 = THE PROBLEM AND THE PROMISE, floating screens and icons "
                "burst out around her as she gestures; middle scenes = THE SOLUTION, she stands on a clean set "
                "washed in one warm brand color and presents the product or service, which appears beside her "
                "(floating screens, the product on a desk, a calendar or dashboard on a monitor), or happy "
                "customers on video calls in a grid; last scene = CALL TO ACTION, she smiles and points to the "
                "camera with the product clearly in view, room on screen for the logo. Keep the same person "
                "and outfit in every scene. "
            )
        elif ugc and (not talk or narrator):
            # Silent videos with a person: learned from Daniel's lifestyle-commercial reference
            # (2026-12-01, a neck massager listing video). Calm, real people, problem -> relief,
            # hands-on detail shots, cuts every 1-3 s, everything tack sharp.
            system = (
                "You write shot prompts for the Wan 2.2 AI video model in the style of a premium, realistic "
                "lifestyle product video (the kind on a top Amazon listing): real, relatable people at home "
                "living a normal day, never posing for an ad. Each prompt is one continuous 5-second shot. Give the person one or two simple, natural moves per 5 seconds at real-life speed, flowing into each other, never a long list of quick actions. "
                "Style rules for EVERY shot: a bright, modern, tidy home in calm neutral tones (white walls, "
                "warm wood, grey or beige sofa, a green plant); soft natural window daylight; a locked-off tripod "
                "or a very slow push-in, eye level, 35-50mm lens; small natural human motion only (breathing, "
                "blinking, a slow exhale, settling into the sofa, a soft smile, resting their hands on the "
                "product); the person stays seated or standing in the same spot with a normal body: two arms, two "
                "legs, no limbs or objects suddenly appearing, no knee or leg rising into the frame; a product "
                "that is worn (like a neck massager) stays on the neck and shoulders, never held in front of "
                "the face; casual comfy clothes (long-sleeve tee, leggings, jeans); the product keeps its exact shape (never pulled apart, stretched, bent "
                "or opened up) and its texture, buttons, lights and stitching are clearly visible; everything in "
                "tack-sharp focus with deep depth of field, real skin texture and pores, natural colors, no "
                "beauty filter; never mention text, words, captions, subtitles or logos in a prompt (naming them makes the video model draw them). Reply with JSON only."
            )
            example = (
                "Medium shot on a tripod of a young woman with her hair in a messy bun, wearing a grey long-sleeve "
                "top and black leggings, leaning back on a beige sofa in a bright modern living room with a potted "
                "plant and soft window daylight. She settles the product onto her shoulders, rests her hands on it, "
                "closes her eyes, lets out a slow relaxed breath and her face softens into a calm smile. Very slow "
                "push-in, deep focus, tack-sharp detail, realistic skin texture, natural colors, lifestyle look."
            )
            recipe = (
                "Follow this shot order (it is how the best lifestyle product videos are cut): scene 1 = PROBLEM, "
                "the person feels the everyday pain or annoyance the product solves (rubs a sore neck, sighs at "
                "a mess, looks tired), a relatable small moment; scene 2 = FIRST USE, they put on or switch "
                "on the product, slow push-in toward their hands so the details, buttons and texture show; "
                "middle scenes = RELIEF and EVERYDAY LIFE, eyes closed and visibly relaxed, or using it while "
                "doing something normal in the same home (working on a laptop, reading on the sofa, lying in bed); "
                "last scene = PAYOFF, a genuine happy smile with the product clearly in view. Keep the same person, "
                "outfit and home in every scene; only the action, framing and camera distance change. "
            )
        elif ugc:
            # Learned from Daniel's 4 reference UGC videos (skin oil, tumbler, blender, handbag):
            # real creators filming themselves on a phone at home, not a polished commercial.
            system = (
                "You write shot prompts for the Wan 2.2 AI video model in the style of real TikTok UGC "
                "(user-generated content): a creator filming themselves on their phone at home. Each prompt "
                "is one continuous 5-second shot. Give the person one or two simple, natural moves per 5 seconds at real-life speed, flowing into each other, never a long list of quick actions. Style rules for EVERY shot: vertical iPhone video; the "
                "phone sits on a tripod or is held at arm's length, so the camera is static or only slightly "
                "handheld (never dolly, orbit, crane or tracking moves); a real, tidy, lived-in home that fits "
                "the product (bathroom vanity for skincare and beauty, walk-in closet or bedroom with a mirror "
                "for fashion and bags, bright kitchen counter for food and kitchen gadgets, cozy living room "
                "or desk otherwise); soft natural daylight from a window, no studio lights; casual, pretty, "
                "everyday outfit (tank top, cropped cardigan, sweats); a very expressive creator: wide eyes, "
                "raised eyebrows, an open-mouthed 'oh my gosh' face, big smiles, talking with their hands. "
                "The product is shown, not taken apart: held up steadily beside the face toward the lens so its "
                "details show, turned a little, pointed at, or worn or applied exactly the way it is normally "
                "used, while the creator talks about it. It always keeps its exact shape: never pull it apart, "
                "stretch, bend, twist, unfold or open it up. Face and product both in sharp focus, real skin texture; never mention text, words, captions, subtitles or logos in a prompt (naming them makes the video model draw them). "
                "Reply with JSON only."
            )
            example = (
                "Medium close-up, vertical iPhone video on a tripod, of a young woman with long wavy blonde "
                "hair in a white tank top standing at her bright bathroom vanity, soft window daylight. She "
                "leans toward the camera with wide eyes and an open-mouthed surprised smile, lifts a small "
                "amber glass dropper bottle up beside her cheek toward the lens, tilts it so the label shows, "
                "and talks excitedly with her other hand moving. Static camera, her face and the bottle in "
                "sharp focus, realistic skin texture, authentic TikTok UGC look."
            )
            recipe = (
                "Follow this shot order (it is how the best UGC ads are cut): scene 1 = HOOK, medium close-up, "
                "the creator leans in with a shocked or excited face and holds the product up beside their face; "
                "middle scenes = DEMO, a close shot of the product held steadily in their hand near the lens (or "
                "worn or applied the normal way) while they point at a feature and keep talking about it; "
                "last scene = PAYOFF, they step back a little into a medium shot showing the result or "
                "the look, hold the product up and smile at the camera. "
            )
        else:
            system = (
                "You are an award-winning commercial director writing shot prompts for the Wan 2.2 "
                "AI video model. Each prompt is one continuous 5-second shot. Write prompts like a "
                "cinematographer: name the subject and what they look like, the exact action, the "
                "setting, the camera move (slow dolly in, tracking shot, orbit, handheld), the lens "
                "and framing (close-up, medium shot, 35mm, deep focus), the lighting "
                "(golden hour, soft window light, neon) and the mood. Be literal and concrete; one "
                "main action per shot; never mention text, words, captions, subtitles or logos in a prompt (naming them makes the video model draw them). Reply with JSON only."
            )
            example = (
                "Slow dolly in on a matte lavender insulated tumbler standing on a sunlit marble kitchen "
                "counter, condensation beading on the steel, a hand reaches in and lifts it by the handle, "
                "soft morning window light, 50mm lens, deep focus, crisp detail, premium product commercial look."
            )
            recipe = ""
        if subject in ("product_model", "product_avatar"):
            who = ("the person from the customer's avatar photo" if subject == "product_avatar"
                   else "a fitting, attractive person")
            photo_rule = (
                "The customer uploaded a product photo. For scene 1 ALSO write \"first_frame\": your own "
                f"40-70 word image-editing instruction (start it with \"Make a photo of\") for a photorealistic "
                f"photo of {who} holding or using this exact product (keep its color, print, logo and details "
                "exactly the same; never put a face or a photo of a person on the product), "
                + ("styled like a frame from a polished TV commercial: the person standing in a bright modern "
                   "glass office, bright even commercial lighting, facing the camera with a confident warm smile and "
                   if tv else
                   "styled like a frame from a real TikTok UGC video: a casual phone photo at home in the room that suits the product, "
                   "soft window daylight, the person facing the camera with an excited expression and ") +
                "holding the product up beside their face, the front of the product facing the camera, framed from the "
                "waist up so the face is large and clear. If the product is worn or used on the body (clothing, "
                "jewelry, a neck or shoulder massager, headphones, a watch, a bag), show it ON the body exactly "
                "where it is really used (a neck massager draped around the back of the neck and resting on the "
                "shoulders, hands on its handles), never held up in front of the face or chest. Scene 1's \"prompt\" then describes that same person and setting and the "
                "motion that follows."
            ) + (" EVERY scene starts from that same photo, so every prompt describes the same person, outfit, "
                 "room and product, and only the action, expression and framing change from there.")
        elif subject == "avatar":
            photo_rule = (
                "Scene 1 starts from the customer's photo of a person (their avatar). Its prompt must "
                "describe that person performing the idea (action, expression, camera move, light); "
                "keep their look unchanged. Every later scene starts from the same photo, so describe the "
                "same person in each one."
            )
        elif subject == "product":
            photo_rule = (
                "The customer uploaded a product photo. Scene 1 starts from that exact photo, so its "
                "prompt must describe the product as the hero of the shot and the motion around it "
                "(camera move, light, subtle product movement); do not invent a different product."
            )
        else:
            photo_rule = "No photo was uploaded; describe every scene fully."
        sells = subject != "avatar" or bool(product_name)
        thing = f'the product ("{product_name}")' if product_name else "the product"
        # Scripts follow Daniel's 4 reference UGC videos (skin oil, tumbler, blender, handbag):
        # a personal-result hook, 2-3 concrete everyday benefits in casual speech, then a personal
        # verdict, said nonstop in about 13-15 seconds. A short, natural "link's below" closes it.
        cta_rule = (
            f"The LAST scene's line is a very short personal verdict (3-6 words) followed by EXACTLY this call "
            f"to action, word for word: \"{cta_line}\" (14 words max in total for that line, so it is said in full)."
            if cta_line and sells else
            f"The LAST scene's line is the personal verdict plus a soft, natural call to action for {thing}, "
            "said like a friend, not a salesperson, e.g. \"Honestly, I'm not going back, link's right below.\" "
            "or \"I literally take it everywhere now, the link's down there if you want one.\" "
            "With only 1 scene, that one line (still 10-14 words) is a quick personal hook plus the soft call to action."
            if sells else
            "The LAST scene's line is a personal verdict that ends with a soft call to action (follow or comment)."
        )
        if tv and not cta_line:
            cta_rule = (f"The LAST scene's line is a confident call to action for {thing} that says what to do "
                        "and ends with \"below today\" or \"today\", then a short closing promise (14 words max).")
        human_rule = (
            "Write the lines EXACTLY like these real UGC creator scripts (each one is said nonstop in about "
            "13-15 seconds):\n"
            "1) \"Okay, I cannot believe how good this is. I put two drops on at night and I woke up glowing, "
            "like actually glowing. My skin has never looked this good. Yeah, I am not going back.\"\n"
            "2) \"I've been using this tumbler every day lately and I didn't expect to like it this much. It "
            "keeps my water cold literally all day, which is kind of crazy, it fits in my car cup holder and "
            "the handle is actually super comfortable. I take it everywhere now.\"\n"
            "3) \"This blender has literally changed my morning routine. I throw in spinach, an orange, some "
            "fruit, and it's smooth in like thirty seconds, no chunks at all. Honestly, I'm obsessed.\"\n"
            "4) \"Okay, I just got this bag in the cherry color and it's even better in person. The leather "
            "holds its shape, it fits everything I need, and this clasp is so cute, it makes the whole outfit.\"\n"
            "The pattern: open with a personal result or surprise (\"I cannot believe how good this is\", "
            "\"I didn't expect to like it this much\", \"this has literally changed my...\"), then 2-3 concrete "
            "everyday benefits they noticed themselves (how it feels, how long it lasts, where it fits, how fast "
            "it works), then a personal verdict (\"I'm not going back\", \"I take it everywhere now\", "
            "\"I'm obsessed\"). First person, casual filler words (okay, literally, honestly, actually, like, "
            "which is kind of crazy), contractions, upbeat and a little breathless, talking the whole time. "
            "Never sound like an ad: no buzzwords (\"elevate\", \"game-changer\", \"must-have\", \"introducing\"), "
            "no prices or claims you can't see in the photo, no hashtags. Split the whole script across the "
            "scenes so it flows as one continuous take: scene 1 = the hook, middle scenes = the benefits, last "
            "scene = the verdict. Copy the style only: every word must be about THIS product and what you can "
            "see in its photo, never the example products."
        )
        if talk and narrator:
            # Learned from Daniel's massager reference: the people just live their day while a
            # warm narrator talks over the shots, one short line per shot.
            talk_rule = (
                "A warm, friendly narrator speaks over the video; the people on screen never talk or move their "
                "lips. For each scene also write \"line\": the voice-over for that shot, 6-11 words, said in "
                "about 4 seconds. Write it like a top Amazon product video: scene 1 asks a question about the "
                "everyday problem (\"Looking for relief from neck pain?\", \"Tired of cold coffee?\"); "
                "the next scene introduces the product by what it is; middle scenes each name ONE benefit you "
                "can see in that shot (\"Control the speed and power.\", \"Sink into a relaxing massage before "
                "bed.\") or a short \"No more ...\" line; the last scene is the call to action "
                "(\"Get yours or gift it to a loved one today.\"). Plain, confident, no hype words, no prices. "
                + cta_rule
            )
        elif talk and tv:
            talk_rule = (
                "The spokesperson TALKS to the camera in every scene like a TV commercial host: standing, "
                "facing the camera, medium shot from the waist up, confident warm smile, clear mouth, natural "
                "open-hand gestures, nothing covering the face. Every scene starts from the same photo of "
                "this person, so describe the SAME person (same face, hair and clothes) in every prompt. "
                "For each scene also write \"line\": exactly what they say, 10-14 words, so the voice fills "
                "the whole 5 seconds. Write it EXACTLY like this real TV commercial (Daniel's reference), one "
                "sentence per shot: \"Welcome to Viral Attraction. I'm Trinity. Here's how our interview "
                "process works.\" / \"First, complete our quick client intake form.\" / \"Then we'll "
                "schedule your interview at your business or anywhere convenient for you.\" / \"After filming, "
                "we turn your interview into one professional business video plus 20 engaging social clips.\" "
                "/ \"Book your strategy call below today. Let's make your business the next viral "
                "attraction.\" The pattern: scene 1 welcomes the viewer by brand name and promises to show how "
                "it works; the middle scenes walk through it step by step with \"First,\" \"Then,\" "
                "\"After that,\" each step a concrete thing the customer does or gets; the last scene is the "
                "call to action with \"below today\" plus a short closing promise that plays on the brand "
                "name. Warm, confident, clear host voice, no filler words, no slang, no prices or claims you "
                "can't see. Copy the style only: every word must be about THIS product or offer. " + cta_rule
            )
        elif talk and subject != "product":
            same_person = (
                " Every scene starts from the same photo of this person, so describe the SAME person "
                "(same face, hair and clothes) in every prompt; only the expression, gestures and camera "
                "move change." if subject in ("avatar", "product_avatar") else "")
            talk_rule = (
                "The person TALKS to the camera in every scene, like a real UGC creator filming on their "
                "phone. In each prompt, frame them facing the camera (medium close-up; for the last scene a "
                "medium shot from the waist up, never so far away that the face gets small), speaking with "
                "natural, lively expressions (wide eyes, raised eyebrows, big smiles, hand gestures), gentle head "
                "movement, mouth clearly visible, nothing covering the face, soft natural light." + same_person +
                " For each scene also write \"line\": exactly what they say out loud, 10-14 words, "
                "so the voice fills the whole 5 seconds. "
                + human_rule + " " + cta_rule
            )
        elif talk:
            talk_rule = (
                "A narrator speaks over the video. For each scene also write \"line\": the voice-over for "
                "that shot, 10-14 words. " + human_rule + " " + cta_rule
            )
        else:
            talk_rule = ""
        name_line = (f'Product name: "{product_name}" (if this looks like a file name such as IMG_1234 or '
                     '"Product from amazon.com", it is not a real name: call it "this" instead).'
                     if product_name else "")
        desc_line = (f"THE PRODUCT (from the customer's actual photo): {product_desc} Every prompt, line, "
                     "caption and first_frame must describe exactly this product with these colors and details. "
                     "Never call it anything else and never invent a different product."
                     if product_desc else "")
        if _is_clothing(product_desc) and ugc:
            # Daniel, 2026-12-29: the UGC recipe's "holds the product up beside their face" hook made her hold
            # the outfit (and, with the wrong start photo, pull her old clothes off). Clothing gets a try-on recipe.
            recipe = (
                "Follow this shot order for clothing: scene 1 = HOOK, a medium-wide shot of the creator already "
                "WEARING the whole outfit, she flips her hair or does a small turn and smiles at the camera; "
                "middle scenes = DETAIL, she smooths the fabric or points at one detail of the outfit she wears; "
                "last scene = PAYOFF, a slow turn to show the outfit from the side and a smile. She is dressed in "
                "the outfit from the first frame to the last, never dressing, undressing or holding clothes. "
            )
            if subject in ("product_model", "product_avatar"):
                photo_rule = (
                    "Scene 1 also needs \"first_frame\": an instruction for a photo of the person WEARING the "
                    "whole outfit in place of their own clothes, full body from head to shoes, hands empty and "
                    "relaxed, a casual iPhone photo at home in soft window daylight. Scene 1's \"prompt\" then "
                    "describes that same person, outfit and setting and the motion that follows. EVERY scene starts "
                    "from that same photo, so every prompt describes the same person, outfit and room."
                )
        if _is_clothing(product_desc):
            desc_line += (" THIS PRODUCT IS CLOTHING: in every scene and in first_frame the person is WEARING the "
                          "whole outfit (every piece of it) in place of their own clothes. Never hold it, lift it, "
                          "fold it or show it in the hands, even if the idea says to hold the product: instead "
                          "they show it on the body (a small turn, smoothing the fabric, pointing at a detail). "
                          "Never mention the person's own old clothes, and never name or invent any other clothes "
                          "(no tank top, sweats, jeans or dress): call them only \"the outfit\" or describe them "
                          "exactly as in THE PRODUCT above. Use the same camera framing in every "
                          "scene (a medium-wide shot that shows the outfit), never a close-up.")
        person_line = (f"THE PERSON (from the customer's avatar photo): {person_desc} Every prompt and first_frame "
                       "must describe exactly this person (same skin tone, hair and look). The example's person, "
                       "product and room are only an illustration: never copy them."
                       if person_desc else
                       "The example's person, product and room are only an illustration: never copy them.")
        keep_rule = ("" if enhance else
                     "\nENHANCE IS OFF: the customer wrote their own prompt. Use their words for each scene's "
                     "\"prompt\" almost exactly (same person, setting, action, outfit and camera); only fix grammar "
                     "and add the photo-realism details (lens, light, sharp focus, real skin texture). Never invent "
                     "a different idea, room or action. Leave out any words about text, captions or logos.")
        user = f"""Project: "{title}". Business / offer: "{offer or title}".
{desc_line}
{person_line}
Customer's idea for the video: "{idea or 'not given; choose a strong, scroll-stopping concept for this offer'}".
{photo_rule}
{recipe}{talk_rule}{keep_rule}

{name_line}
Write {n} scene(s) for a short social media ad that follows the customer's idea closely. It must sell:
the last scene shows the product clearly (in hand, worn, or as the hero of the shot) so the call to
action lands, and its caption is the call to action.
For each scene give:
- "prompt": 70-110 words that repeat the setting and the person's look in every scene, with NO spoken words
  or quotes in it (what they say goes only in "line"), in the style of this example: "{example}"
- "caption": on-screen text for that scene, max 8 words.
Also give "hook" (max 8 words) and "cta" (max 6 words): an urgent call to action that names the product
when a real name is known, e.g. "Get yours before they're gone" or "Tap the link, grab yours".
JSON shape: {{"hook": str, "cta": str, "scenes": [{{"prompt": str, "caption": str, "line": str (10-14 spoken words, when asked), "first_frame": str (scene 1 only, when asked)}}]}}"""
        needs_frame = subject in ("product_model", "product_avatar")
        scenes, data = [], {}
        for attempt in range(3):
            # The writer sometimes returns a 2-word line ("Shop now!"), which leaves seconds of silence
            # the video model fills with mumbling and made-up on-screen text, or copies our instructions
            # into first_frame. Ask again when that happens.
            try:
                text = self._chat(system, user, temperature=0.8 if attempt == 0 else 0.6)
                match = re.search(r"\{.*\}", text, re.S)
                data = json.loads(match.group(0) if match else text)
            except Exception as pe:  # noqa: BLE001
                print(f"script reply was not JSON (try {attempt + 1}): {pe!r}", flush=True)
                continue
            scenes = [s for s in data.get("scenes", []) if s.get("prompt")][:n]
            short = talk and any(len((s.get("line") or "").split()) < (5 if narrator else 8) for s in scenes)
            echoed = any(_echoed(s.get("first_frame")) for s in scenes)
            # Without first_frame there is no "person holding the product" photo, and the scene
            # would start from the bare product photo instead.
            missing = needs_frame and bool(scenes) and not (scenes[0].get("first_frame") or "").strip()
            # Minimal thinking: take the first usable script instead of asking again for a better one.
            if scenes and (minimal or (not short and not echoed and not missing)):
                break
            print(f"script try {attempt + 1} not usable (short line={short}, echoed={echoed}, "
                  f"no first_frame={missing})", flush=True)
        if not scenes and idea.strip():
            # Last resort: the customer's own scene-by-scene idea becomes the shot prompts.
            parts = [x.strip(" .") for x in re.split(r"\bScene\s*\d+\s*:", idea) if x.strip(" .")] or [idea.strip()]
            extra = " ".join(x for x in (person_desc, product_desc) if x)
            scenes = [{"prompt": f"{re.sub(r'says? their line', 'talks to the camera.', x)}. {extra}".strip(),
                       "caption": "", "line": ""} for x in parts][:n]
            print(f"script writer failed 3 times, using the customer's idea as {len(scenes)} scene(s)", flush=True)
        if not scenes:
            raise ValueError("Script model returned no scenes")
        if needs_frame and (_echoed(scenes[0].get("first_frame"))
                            or not (scenes[0].get("first_frame") or "").strip()):
            scenes[0]["first_frame"] = (
                "Make a photorealistic photo of the person wearing this exact outfit, full body from head to "
                "shoes, hands empty and relaxed, keeping its colors, fabric and details exactly the same. A casual "
                "iPhone photo at home, soft window daylight, a warm smile, the face clear and sharp."
                if _is_clothing(product_desc) else
                "Make a photorealistic photo of the person holding this exact product up beside their face, "
                "the front of the product facing the camera, keeping its colors, prints and details exactly "
                "the same. A casual iPhone photo at home, soft window daylight, an excited smile, framed from "
                "the waist up so the face is large and clear. Never put a face on the product.")
        for s in scenes[1:]:
            s.pop("first_frame", None)
        if talk:
            for i, s in enumerate(scenes):
                if len((s.get("line") or "").split()) < (5 if narrator else 8):
                    # Last resort: a natural line in the reference style, so the voice fills the shot.
                    last = i == len(scenes) - 1
                    if narrator:
                        s["line"] = ("Get yours or gift it to a loved one today." if last
                                     else "Made for real life, and it shows.")
                    else:
                        s["line"] = ("Okay, I honestly can't stop using these, they're even better in person."
                                     if not last else "Honestly, I'm obsessed with these, they're even better in person.")
        cta = (data.get("cta") or "").strip()
        if talk and cta_line:
            # The customer picked the exact call to action: make sure it ends the video word for word.
            last = (scenes[-1].get("line") or "").strip()
            if cta_line.lower().rstrip(".!") not in last.lower():
                lead = last.split(".")[0].split("!")[0].strip() if last else ""
                lead = lead if 0 < len(lead.split()) <= 7 else ""
                scenes[-1]["line"] = f"{lead.rstrip(',')}! {cta_line}".strip("! ") if lead else cta_line
        elif talk and cta:
            # The viewer must HEAR the call to action, so make sure the last line has one.
            last = (scenes[-1].get("line") or "").strip()
            cta_words = ("link", "grab", "get yours", "get one", "get these", "shop", "order", "buy", "tap")
            if not any(k in last.lower() for k in cta_words):
                # Keep it casual like the reference videos: a soft "link's below", not an ad slogan.
                joined = f"{last.rstrip('.!?')}, link's right below." if last else cta
                scenes[-1]["line"] = joined if len(joined.split()) <= 20 else cta
        return {"hook": data.get("hook", ""), "cta": cta, "scenes": scenes}

    @modal.method()
    def run(self, job_id: str):
        sb = _sb()
        job = _claim(sb, job_id)
        if not job:
            return
        project_id = job["project_id"]
        t0 = time.time()
        try:
            project = sb.table("projects").select("*").eq("id", project_id).single().execute().data
            images = (
                sb.table("assets").select("storage_path").eq("project_id", project_id)
                .eq("kind", "image").order("created_at").execute().data
            )
            n = int(job["input"].get("scene_count", 1))
            inp = job["input"]
            idea = (inp.get("idea") or "").strip()
            product = inp.get("product_path")
            avatar = inp.get("avatar_path")
            if product:
                first_image = product
                model_shot = bool(inp.get("model_shot")) or bool(avatar)
                subject = ("product_avatar" if avatar else "product_model") if model_shot else "product"
            elif avatar:
                first_image, model_shot, subject = avatar, False, "avatar"
            else:  # older projects: first uploaded photo
                first_image = images[0]["storage_path"] if images else None
                model_shot = bool(inp.get("model_shot")) and bool(first_image)
                subject = ("product_model" if model_shot else "product") if first_image else "none"
            voice = inp.get("voice") or None
            # Narrator: a voice-over reads the lines while the people on screen just act.
            narrator = bool(voice) and bool(inp.get("narrator")) and subject != "product"
            style = "tv" if inp.get("style") == "tv" else ""
            enhance = inp.get("enhance") is not False  # older jobs have no flag: enhance as before
            minimal = inp.get("thinking") == "minimal"
            product_desc = ""
            if product:
                try:
                    from PIL import Image

                    img = Image.open(io.BytesIO(sb.storage.from_("media").download(product))).convert("RGB")
                    product_desc = self._describe(img)
                except Exception as de:  # noqa: BLE001
                    print(f"could not describe the product photo: {de!r}", flush=True)
            person_desc = ""
            if avatar:
                try:
                    from PIL import Image

                    face = Image.open(io.BytesIO(sb.storage.from_("media").download(avatar))).convert("RGB")
                    person_desc = self._describe_person(face, clothes=not _is_clothing(product_desc))
                except Exception as pe:  # noqa: BLE001
                    print(f"could not describe the avatar photo: {pe!r}", flush=True)
            if _is_clothing(product_desc):
                idea = _no_holding(idea)
            script = self._write(project["title"], project.get("offer_description") or "", idea, subject, n,
                                 talk=bool(voice), narrator=narrator, style=style, enhance=enhance, minimal=minimal, product_name=(inp.get("product_name") or "").strip()[:120],
                                 product_desc=product_desc, person_desc=person_desc,
                                 cta_line=(inp.get("cta_line") or "").strip()[:120])
            script["product"] = product_desc
            if _is_clothing(product_desc):
                for sc in script["scenes"]:
                    for key in ("prompt", "first_frame"):
                        if sc.get(key):
                            sc[key] = _no_holding(sc[key])
            # The writer sometimes returns fewer scenes than asked (one long scene instead of two
            # 5-second ones). When the customer wrote a line for every scene, repeat the last shot
            # so each line gets its own scene.
            wanted = _exact_lines(idea, n) if voice else None
            while wanted and all(wanted) and 0 < len(script["scenes"]) < n:
                extra = {k: v for k, v in script["scenes"][-1].items() if k != "first_frame"}
                script["scenes"].append(extra)
            exact = _exact_lines(idea, len(script["scenes"])) if voice else None
            if exact:
                # The customer wrote the exact words to say: use them, not the model's lines.
                for scene, line in zip(script["scenes"], exact):
                    if line:
                        scene["line"] = line
            _finish(sb, job_id, output=script, gpu_seconds=round(time.time() - t0, 1))

            # Queue one video job per scene. The idempotency key stops duplicates on retry.
            rows = []
            for i, scene in enumerate(script["scenes"]):
                rows.append({
                    "owner_id": job["owner_id"],
                    "project_id": project_id,
                    "job_type": "video",
                    "idempotency_key": f"{job_id}:scene:{i}",
                    "input": {
                        "script_job_id": job_id,
                        "scene_index": i,
                        "prompt": scene["prompt"],
                        "caption": scene.get("caption", ""),
                        "aspect_ratio": project["aspect_ratio"],
                        # Scenes after the first start from the avatar photo too, so the same
                        # person stays on screen (and lip sync finds their face) in every scene.
                        "image_path": first_image if i == 0 else (avatar or None),
                        "avatar_path": avatar if (i == 0 and product and model_shot) else None,
                        "model_shot": (scene.get("first_frame") or None) if (i == 0 and model_shot) else None,
                        "line": (scene.get("line") or "").strip() if voice else "",
                        "voice": voice,
                        "narrator": narrator,
                        "style": style,
                        "holds_product": bool(product) and not _is_clothing(product_desc),
                        "wear": _is_clothing(product_desc),
                        # What the outfit looks like, for the try-on photo check.
                        "outfit": product_desc if _is_clothing(product_desc) else "",
                        # How the avatar looks (hair, skin), so the try-on photo check can tell it's really them.
                        "person": person_desc if _is_clothing(product_desc) else "",
                        # Seconds per silent scene, from presets like "8-second hoodie try-on" (else 5 s).
                        "seconds": inp.get("seconds") if inp.get("seconds") in CLIP_SECONDS else None,
                        # The last scene ends on the customer's real product photo with the call to action.
                        # UGC style ends on the creator holding the product, not a still photo card.
                        "end_card": (product if (product and not model_shot and i == len(script["scenes"]) - 1)
                                     else None),
                        "end_text": (script.get("cta") or scene.get("caption") or "").strip()[:60],
                    },
                })
            if (rows and rows[0]["input"].get("wear") and rows[0]["input"].get("model_shot")
                    and rows[0]["input"].get("avatar_path") and inp.get("photo_review", True) is not False):
                # Daniel, 2026-12-29: clothing videos show the outfit photo first; the videos are only
                # made after he approves it (Use this photo) or asks for another (Try another photo).
                _new_review(sb, job["owner_id"], project_id, job_id, rows, seed=0)
            elif rows and rows[0]["input"].get("model_shot") and len(rows) > 1:
                # Make the product-in-hand photo once and start EVERY scene from it, so the
                # same person holds the same product in every scene (on a cheap CPU container).
                start_scenes.spawn(rows)
            else:
                _queue_scenes(sb, rows)
        except Exception as e:  # noqa: BLE001
            _finish(sb, job_id, error=e, gpu_seconds=round(time.time() - t0, 1))
            _settle_project(sb, project_id)
            raise


# --------------------------------------------------------------------------- image edit


@app.cls(gpu=["H100", "A100-80GB"], image=edit_image, volumes={MODELS_DIR: models},
         secrets=secrets, timeout=1500, scaledown_window=5, max_containers=2)
class ImageEditor:
    pipe = None
    steps, cfg = EDIT_STEPS, 4.0

    def _load(self, report):
        """Load lazily inside the call, so a slow load shows up on the job's stage."""
        if self.pipe is not None:
            return
        import torch
        from diffusers import QwenImageEditPlusPipeline

        report("model photo: loading the photo model")
        self.pipe = QwenImageEditPlusPipeline.from_pretrained(EDIT_ID, torch_dtype=torch.bfloat16).to("cuda")
        if not EDIT_LORA:
            print(f"photo model: {EDIT_ID} ({EDIT_STEPS} steps, no fast LoRA)", flush=True)
            return
        try:
            from huggingface_hub import list_repo_files

            files = [f for f in list_repo_files(EDIT_LORA)
                     if f.endswith(".safetensors") and "4step" in f.lower() and "fp8" not in f.lower()]
            files.sort(key=lambda f: ("bf16" not in f.lower(), f))
            self.pipe.load_lora_weights(EDIT_LORA, weight_name=files[0])
            self.pipe.fuse_lora()
            self.steps, self.cfg = 4, 1.0
            print(f"photo model: {EDIT_ID} + {files[0]} (4 steps)", flush=True)
            try:
                models.commit()  # keep the LoRA in the volume for the next cold start
            except Exception:  # noqa: BLE001
                pass
        except Exception as le:  # noqa: BLE001
            print(f"fast photo LoRA not loaded, using {EDIT_STEPS} steps: {le!r}", flush=True)

    @modal.method()
    def edit(self, images, prompt: str, job_id: str = "", t0: float = 0.0, w: int = 0, h: int = 0,
             seed: int = 0) -> bytes:
        """Make the 'person holding the product' photo. `images` is one PNG, or a list of PNGs
        (the avatar first, then the product). The output is w x h when given."""
        import torch
        from PIL import Image

        sb = _sb() if job_id else None
        t0 = t0 or time.time()

        def report(stage):
            if sb:
                _stage(sb, job_id, stage, t0)
            else:
                print(stage, flush=True)

        report(f"model photo: GPU ready ({torch.cuda.get_device_name(0)})")
        return self._run(images, prompt, report, w, h, seed)

    def _run(self, images, prompt: str, report, w: int = 0, h: int = 0, seed: int = 0) -> bytes:
        import torch
        from PIL import Image

        self._load(report)
        steps = self.steps

        def tick(_pipe, step, _t, kwargs):
            report(f"model photo: step {step + 1}/{steps}")
            return kwargs

        pngs = images if isinstance(images, list) else [images]
        imgs = [Image.open(io.BytesIO(b)).convert("RGB") for b in pngs]
        if not (w and h):
            w, h = imgs[-1].size
        out = self.pipe(
            image=imgs if len(imgs) > 1 else imgs[0], prompt=prompt, negative_prompt=" ",
            true_cfg_scale=self.cfg, num_inference_steps=steps, width=w // 16 * 16, height=h // 16 * 16,
            generator=torch.Generator("cuda").manual_seed(seed), callback_on_step_end=tick,
        ).images[0]
        report("model photo: done")
        buf = io.BytesIO()
        out.save(buf, "PNG")
        return buf.getvalue()

    # ---- try-on picture prep. Daniel, 2026-12-29 (3rd review photo): prompt words alone did not stop the photo
    # copying the product photo's crop at the knees, its white wall and its model's bracelets. So the pictures
    # themselves are changed: the outfit is cut out of the product photo (no model, no jewelry, no wall), the
    # avatar is cut out of its background, and the result is widened into a full-length photo in a real room.
    _parse = None

    def _labels(self, img):
        """Per-pixel clothes-parser labels (numpy, image size) and the label names."""
        import numpy as np
        import torch
        from transformers import AutoImageProcessor, SegformerForSemanticSegmentation

        if self._parse is None:
            proc = AutoImageProcessor.from_pretrained(PARSER_ID)
            net = SegformerForSemanticSegmentation.from_pretrained(PARSER_ID).to("cuda").eval()
            names = {int(k): v.lower() for k, v in net.config.id2label.items()}
            self._parse = (proc, net, names)
        proc, net, names = self._parse
        with torch.no_grad():
            logits = net(**proc(images=img, return_tensors="pt").to("cuda")).logits
            up = torch.nn.functional.interpolate(logits, size=img.size[::-1], mode="bilinear", align_corners=False)
        return up.argmax(1)[0].cpu().numpy().astype(np.uint8), names

    @staticmethod
    def _ids(names, *words):
        return [i for i, n in names.items() if any(w in n for w in words)]

    def _garment(self, img):
        """The outfit alone on white, cropped to it, when a model wears it in the product photo."""
        import numpy as np
        from PIL import Image, ImageFilter

        lab, names = self._labels(img)
        body = np.isin(lab, self._ids(names, "hair", "face", "arm", "leg", "sunglass", "hat"))
        cloth = np.isin(lab, self._ids(names, "upper", "skirt", "pants", "dress", "belt", "shoe", "scarf"))
        if cloth.mean() < 0.03:
            print("try-on prep: no clothes found in the product photo, using it as is", flush=True)
            return img
        if body.sum() < 0.04 * cloth.sum():
            print("try-on prep: no model in the product photo, using it as is", flush=True)
            return img
        # Bracelets and bangles sit on the wrists, next to the visible skin of the arms and hands: drop every
        # clothes pixel close to that skin (2026-12-29 test: the bangles came through on the sleeve cuffs).
        arms = Image.fromarray((np.isin(lab, self._ids(names, "arm")) * 255).astype(np.uint8))
        near = max(5, int(0.025 * img.width)) // 2 * 2 + 1
        cloth = cloth & ~(np.array(arms.filter(ImageFilter.MaxFilter(near))) > 0)
        mask = Image.fromarray((cloth * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5)).filter(
            ImageFilter.GaussianBlur(1.5))
        out = Image.composite(img, Image.new("RGB", img.size, (255, 255, 255)), mask)
        ys, xs = np.where(cloth)
        pad = int(0.04 * max(img.size))
        box = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(img.width, xs.max() + pad),
               min(img.height, ys.max() + pad))
        print(f"try-on prep: outfit cut out of the product photo ({cloth.mean():.0%} of it)", flush=True)
        return out.crop(box)

    def _cutout(self, img):
        """The avatar on a plain light gray background, so its own room is not copied."""
        import numpy as np
        from PIL import Image, ImageFilter

        lab, _ = self._labels(img)
        person = lab > 0
        if person.mean() < 0.05:
            return img
        mask = Image.fromarray((person * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2))
        out = Image.composite(img, Image.new("RGB", img.size, (225, 225, 225)), mask)
        # Crop to her, so her face is as large as possible in picture 1 (a small face drifted in the tests).
        ys, xs = np.where(person)
        pad = int(0.05 * max(xs.max() - xs.min(), ys.max() - ys.min()))
        return out.crop((max(0, xs.min() - pad), max(0, ys.min() - pad), min(img.width, xs.max() + pad),
                         min(img.height, ys.max() + pad)))

    def _widen(self, img, setting: str, w: int, h: int, seed: int, report):
        """Make the try-on a full-length photo in a real room: when her head touches the top or her shoes are
        missing, the photo is shrunk onto a larger gray canvas and the model fills the gray in, then the
        background is replaced by the setting."""
        import numpy as np
        from PIL import Image

        img = img.convert("RGB").resize((w, h), Image.LANCZOS)
        lab, names = self._labels(img)
        person = lab > 0
        rows = np.where(person.any(1))[0]
        shoes = np.isin(lab, self._ids(names, "shoe")).mean() > 0.001
        top_ok = rows.size > 0 and rows[0] > 0.02 * h
        bottom_ok = rows.size > 0 and rows[-1] < 0.985 * h
        full = shoes and top_ok and bottom_ok
        scale = 0.94 if full else 0.72
        sw, sh = int(w * scale) // 2 * 2, int(h * scale) // 2 * 2
        canvas = Image.new("RGB", (w, h), (128, 128, 128))
        canvas.paste(img.resize((sw, sh), Image.LANCZOS), ((w - sw) // 2, int(h * (0.03 if full else 0.05))))
        print(f"try-on widen: shoes={shoes} top_ok={top_ok} bottom_ok={bottom_ok} scale={scale}", flush=True)
        report("model photo: full-length photo and room")
        text = ("The photo sits on a flat gray canvas. Turn the whole canvas into ONE seamless full-length "
                "photo with no border and no frame: where the gray is, continue her body naturally down to the "
                "floor, showing the full length of her pants or skirt and both shoes, and continue the room. Her "
                "whole body from the top of her hair to her shoes is in the photo, with space above and below. "
                f"Replace the entire background, including any plain white, gray or studio wall, with {setting}. "
                "Keep her face, hair, skin tone, body, pose and the outfit (its collar, buttons, pockets, fabric "
                "texture and color) exactly the same. Bare wrists: no bracelets, bangles, watches or rings. One person."
                + PHOTO_SKIN)
        buf = io.BytesIO()
        canvas.save(buf, "PNG")
        return self._run(buf.getvalue(), text, report, w, h, seed + 7)

    @modal.method()
    def tryon(self, avatar_png: bytes, product_png: bytes, prompt: str, job_id: str = "", t0: float = 0.0,
              w: int = 0, h: int = 0, seed: int = 0, setting: str = "", debug: bool = False):
        """Clothing try-on with prepared pictures, then widened into a full-length photo in the setting."""
        from PIL import Image

        sb = _sb() if job_id else None

        def report(stage):
            if sb:
                _stage(sb, job_id, stage, t0 or time.time())
            else:
                print(stage, flush=True)

        avatar = Image.open(io.BytesIO(avatar_png)).convert("RGB")
        product = Image.open(io.BytesIO(product_png)).convert("RGB")
        try:
            report("model photo: preparing the pictures")
            avatar, product = self._cutout(avatar), self._garment(product)
        except Exception as pe:  # noqa: BLE001
            print(f"try-on prep failed, using the pictures as they are: {pe!r}", flush=True)
        first = out = self._run([_png(avatar), _png(product)], prompt, report, w, h, seed)
        try:
            out = self._widen(Image.open(io.BytesIO(out)), setting or DEFAULT_ROOM, w, h, seed, report)
        except Exception as we:  # noqa: BLE001
            print(f"try-on widen failed, keeping the first photo: {we!r}", flush=True)
        return [_png(avatar), _png(product), first, out] if debug else out


# --------------------------------------------------------------------------- video
# Modal bills a GPU for every second it stays up, including the idle "scaledown" wait after a job.
# One run calls each model once (or a few times back to back, which reuse the container while it
# is busy), so the idle waits are kept to a few seconds instead of a minute.


@app.cls(gpu=["H100", "A100-80GB"], image=ltx_image, volumes={MODELS_DIR: models}, memory=81920,
         timeout=1800, scaledown_window=10, max_containers=2)
class VoiceVideo:
    @modal.enter()
    def load(self):
        import torch
        from diffusers import LTX2ImageToVideoPipeline

        self.pipe = LTX2ImageToVideoPipeline.from_pretrained(LTX_ID, torch_dtype=torch.bfloat16)
        # The text encoder and the video model take turns on the GPU so both fit.
        self.pipe.enable_model_cpu_offload()
        self.pipe.vae.enable_tiling()
        # The small 2x latent upscaler for the two-stage render (stays on the GPU, ~1 GB).
        self.upsampler = None
        if LTX_TWO_STAGE:
            try:
                self.upsampler = _load_upsampler().to("cuda", torch.bfloat16).eval()
            except Exception as ue:  # noqa: BLE001
                print(f"latent upscaler not loaded, rendering in one pass: {ue!r}", flush=True)

    @modal.method()
    def render(self, prompt: str, w: int, h: int, image_png: bytes | None,
               two_stage: bool | None = None, out_size: tuple | None = None,
               negative: str = "", guidance: float = 1.0, num_frames: int = NUM_FRAMES) -> bytes:
        """One 5-10 s clip with the person speaking, as mp4 bytes with sound."""
        import tempfile

        import torch
        from diffusers.pipelines.ltx2.utils import DISTILLED_SIGMA_VALUES, STAGE_2_DISTILLED_SIGMA_VALUES
        from diffusers.utils import encode_video
        from PIL import Image

        t = time.time()
        w, h = tuple(out_size) if out_size else LTX_OUT.get((w, h), (w, h))
        two = (LTX_TWO_STAGE if two_stage is None else two_stage) and self.upsampler is not None

        def frame(fw, fh):
            return (Image.open(io.BytesIO(image_png)).convert("RGB").resize((fw, fh), Image.LANCZOS)
                    if image_png else Image.new("RGB", (fw, fh), "white"))

        # Distilled settings: one pass per step, no extra guidance passes.
        fast = dict(prompt=prompt, num_frames=num_frames, frame_rate=float(FPS), guidance_scale=guidance,
                    negative_prompt=negative or None,
                    stg_scale=0.0, modality_scale=1.0, audio_guidance_scale=1.0, audio_stg_scale=0.0,
                    audio_modality_scale=1.0, return_dict=False)
        try:
            if two:
                # Stage 1: the whole motion and voice at half size (a quarter of the pixels).
                lat, audio_lat = self.pipe(
                    image=frame(w // 2, h // 2), width=w // 2, height=h // 2, num_inference_steps=LTX_STEPS,
                    sigmas=DISTILLED_SIGMA_VALUES, output_type="latent", **fast)
                with torch.no_grad():
                    lat = self.upsampler(lat.to("cuda", torch.bfloat16))
                # Stage 2: 3 refine steps at full size add the fine detail (face, skin, product print).
                video, audio = self.pipe(
                    image=frame(w, h), width=w, height=h, latents=lat, audio_latents=audio_lat,
                    noise_scale=STAGE_2_DISTILLED_SIGMA_VALUES[0], num_inference_steps=len(STAGE_2_DISTILLED_SIGMA_VALUES),
                    sigmas=STAGE_2_DISTILLED_SIGMA_VALUES, output_type="np", **fast)
            else:
                video, audio = self.pipe(
                    image=frame(w, h), width=w, height=h, num_inference_steps=LTX_STEPS,
                    sigmas=DISTILLED_SIGMA_VALUES, output_type="np", **fast)
            with tempfile.NamedTemporaryFile(suffix=".mp4") as f:
                encode_video(video[0], fps=FPS, audio=audio[0].float().cpu(),
                             audio_sample_rate=self.pipe.vocoder.config.output_sampling_rate, output_path=f.name)
                data = open(f.name, "rb").read()
            print(f"voice video ({'two-stage' if two else 'one pass'}, {w}x{h}) rendered in "
                  f"{time.time() - t:.0f}s on {torch.cuda.get_device_name(0)}", flush=True)
            return data
        finally:
            import gc

            gc.collect()
            torch.cuda.empty_cache()


def _load_upsampler():
    """LTX-2.3's 2x spatial latent upscaler from Lightricks' original checkpoint."""
    from diffusers.models.latent_upscaler import LTX2LatentUpsamplerModel
    from huggingface_hub import hf_hub_download, list_repo_files
    from safetensors.torch import load_file

    files = sorted(f for f in list_repo_files(UPSAMPLER_REPO)
                   if "spatial-upscaler-x2" in f and f.endswith(".safetensors"))
    if not files:
        raise FileNotFoundError(f"no spatial upscaler in {UPSAMPLER_REPO}")
    sd = load_file(hf_hub_download(UPSAMPLER_REPO, files[-1]))
    for prefix in ("model.", "latent_upsampler.", "upsampler_model."):
        if all(k.startswith(prefix) for k in sd):
            sd = {k[len(prefix):]: v for k, v in sd.items()}
    # 1.1 uses a plain conv + pixel-shuffle upsampler (not the rational resampler).
    rational = any(k.startswith("upsampler.conv.") for k in sd)
    model = LTX2LatentUpsamplerModel(use_rational_resampler=rational)
    missing, unexpected = model.load_state_dict(sd, strict=False)
    if missing:
        raise ValueError(f"{files[-1]}: missing {missing[:5]}, unexpected {unexpected[:5]}")
    print(f"latent upscaler: {UPSAMPLER_REPO}/{files[-1]} (unused keys: {len(unexpected)})", flush=True)
    return model


@app.function(image=ltx_image, volumes={MODELS_DIR: models}, timeout=3600)
def prefetch_ltx() -> str:
    from huggingface_hub import snapshot_download

    t = time.time()
    snapshot_download(LTX_ID)
    try:
        from huggingface_hub import hf_hub_download, list_repo_files

        ups = sorted(f for f in list_repo_files(UPSAMPLER_REPO) if "spatial-upscaler-x2" in f)
        print(f"{UPSAMPLER_REPO} upscaler files: {ups}", flush=True)
        if ups:
            hf_hub_download(UPSAMPLER_REPO, [f for f in ups if f.endswith(".safetensors")][-1])
    except Exception as e:  # noqa: BLE001
        print(f"upscaler prefetch failed: {e!r}", flush=True)
    models.commit()
    return f"{LTX_ID}: {time.time() - t:.0f}s"


@app.cls(gpu=["H100", "A100-80GB"], image=gpu_image, volumes={MODELS_DIR: models},
         secrets=secrets, timeout=VIDEO_TIMEOUT, scaledown_window=10, max_containers=2)
class VideoGenerator:
    @modal.enter()
    def load(self):
        import torch
        from diffusers import AutoencoderKLWan, WanImageToVideoPipeline, WanPipeline

        vae = AutoencoderKLWan.from_pretrained(VIDEO_ID, subfolder="vae", torch_dtype=torch.float32)
        self.t2v = WanPipeline.from_pretrained(VIDEO_ID, vae=vae, torch_dtype=torch.bfloat16)
        self.i2v = WanImageToVideoPipeline.from_pipe(self.t2v)
        # 80 GB GPUs hold everything at once, so no CPU offload (offload made a
        # 5-second clip take 30+ minutes). Both pipelines share the same modules.
        # No VAE tiling: in diffusers 0.35 the tiled path skips the Wan 2.2 VAE's
        # patchify step and crashes.
        self.t2v.to("cuda")
        models.commit()

    @staticmethod
    def _deadline(t0: float):
        """Abort a render that would hit Modal's hard timeout, which kills the
        container before the job can be marked failed."""

        def check(_pipe, step, _t, kwargs):
            elapsed = time.time() - t0
            print(f"step {step + 1}/{STEPS} at {elapsed:.0f}s", flush=True)
            if elapsed > RENDER_BUDGET:
                raise TimeoutError(f"Render took longer than {RENDER_BUDGET // 60} minutes")
            return kwargs

        return check

    @modal.method()
    def animate(self, prompt: str, w: int, h: int, image_png: bytes | None, t0: float,
                negative: str = "") -> bytes:
        """Render one ~5 s clip and return it as mp4 bytes."""
        import tempfile

        import torch
        from diffusers.utils import export_to_video
        from PIL import Image

        common = dict(
            prompt=prompt.rstrip(" .") + SHARP, negative_prompt=negative or NEGATIVE, height=h, width=w,
            num_frames=NUM_FRAMES, guidance_scale=5.0, num_inference_steps=STEPS,
            callback_on_step_end=self._deadline(t0), callback_on_step_end_tensor_inputs=[],
        )
        try:
            if image_png:
                image = Image.open(io.BytesIO(image_png)).convert("RGB")
                frames = self.i2v(image=image, **common).frames[0]
            else:
                frames = self.t2v(**common).frames[0]
            with tempfile.NamedTemporaryFile(suffix=".mp4") as f:
                export_to_video(frames, f.name, fps=FPS, quality=9)
                return open(f.name, "rb").read()
        finally:
            # Release GPU memory so a failed render cannot starve the next one.
            import gc

            gc.collect()
            torch.cuda.empty_cache()


def _fit(img, w: int, h: int):
    """Fit the whole photo into the frame (nothing cut off). Empty space is filled
    with a blurred, enlarged copy of the photo, like social apps do."""
    from PIL import Image, ImageFilter

    img = img.convert("RGB")
    scale = max(w / img.width, h / img.height)
    bg = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    bg = bg.crop(((bg.width - w) // 2, (bg.height - h) // 2, (bg.width - w) // 2 + w, (bg.height - h) // 2 + h))
    bg = bg.filter(ImageFilter.GaussianBlur(40))
    scale = min(w / img.width, h / img.height)
    fg = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    bg.paste(fg, ((w - fg.width) // 2, (h - fg.height) // 2))
    return bg

def _end_card(raw: bytes, text: str, w: int, h: int) -> bytes:
    """The customer's real product photo, fitted to the frame, with the call to action on it."""
    from PIL import Image, ImageDraw, ImageFont

    img = _fit(Image.open(io.BytesIO(raw)), w, h).convert("RGB")
    if text:
        draw = ImageDraw.Draw(img)
        # A slim bar near the bottom so the product stays visible.
        size = max(24, min(w, h) // 18)
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", size)
        words, lines = text.split(), [""]
        for word in words:  # wrap to the frame width
            trial = (lines[-1] + " " + word).strip()
            if draw.textlength(trial, font=font) > w * 0.86 and lines[-1]:
                lines.append(word)
            else:
                lines[-1] = trial
        box_h = len(lines) * int(size * 1.3) + size
        top = h - box_h - h // 20
        draw.rounded_rectangle([w * 0.04, top, w * 0.96, top + box_h], radius=size // 2, fill=(0, 0, 0))
        for k, line in enumerate(lines):
            tw = draw.textlength(line, font=font)
            draw.text(((w - tw) / 2, top + size // 2 + k * int(size * 1.3)), line, font=font, fill=(255, 215, 0))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()



def _queue_scenes(sb, rows: list[dict]):
    for row in rows:
        res = sb.table("generation_jobs").upsert(row, on_conflict="idempotency_key", ignore_duplicates=True).execute()
        if res.data:
            make_scene.spawn(res.data[0]["id"])


def _echoed(first_frame) -> bool:
    """True when the writer copied our instruction text instead of writing its own, or wrote a
    product-only close-up: the start photo must show the person (whole face) with the product,
    or the edit model crops off their head and invents new clothes."""
    t = (first_frame or "").lower()
    if "word image-editing instruction" in t or "40-70 word" in t:
        return True
    person = re.search(r"\b(person|woman|man|girl|guy|she|he|her|his|they|their|model|creator)\b", t)
    return bool(t.strip()) and (not person or t.lstrip().startswith(("close-up of the", "close up of the",
                                                                      "a close-up of the")))


def _png(img) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


TRY_ON = (
    "Virtual try-on. Picture 1 shows the person; use ONLY their face, hair, skin tone and body shape. Picture 2 shows "
    "the clothing to wear; use ONLY the clothes from it (every piece: the top AND the pants or skirt of a set), never "
    "the face, hair, skin, body, jewelry, bracelets, necklaces or pose of the model wearing it there: the new photo "
    "shows the person from picture 1 with their own hair color, hair length and hair style. Make one new photorealistic photo of the person from picture 1 now "
    "WEARING the complete outfit from picture 2: their original clothes from picture 1 are completely gone and "
    "replaced, none of them remain (no old dress, top, belt or colors showing). The outfit keeps its exact color, "
    "fabric, texture, cut, length and fit from picture 2. Nobody holds the clothes up, folds them or carries them on "
    "a hanger: they are worn on the body. Show the whole body from head to shoes so the full outfit is visible, the "
    "face fully inside the picture with space above the hair. The face appears only once. No split screen, no collage. "
    "Her hands are empty (relaxed, on the hips or in the pockets): there is only ONE copy of the outfit in the "
    "picture, the one she wears, never a second or smaller copy held in her hands, hanging from her arm or floating "
    "beside her. Picture 2 may be a shop screenshot with several small views, a hanger or a flat-lay of the same "
    "outfit: those are all the ONE outfit she now wears. Never paste picture 2, a thumbnail, a hanger, folded "
    "clothes or any copy of the outfit anywhere into the new photo. Keep the outfit's exact collar or neckline, its "
    "closure (buttons or zip), its pockets and its fabric texture from picture 2: never change a fold-over collar "
    "into a plain V-neck or a curly sherpa into a ribbed knit. No bracelets, bangles, necklaces or rings unless "
    "the person wears them in picture 1. Frame it like a full-length phone photo taken a few steps back: she fills "
    "about 80% of the photo's height, with space above her hair and below her shoes. "
)

# Daniel, 2026-12-28: in a clothing video she wore the set AND held a small second copy of it beside her face.
# The script writer's first_frame still said "holding the set up beside her face", and that line was added after
# TRY_ON, so the photo model did both. For clothing, the holding words are turned into wearing or dropped.
_HOLD_PART = re.compile(
    r"\bhold(s|ing)?\b|\bheld\b|\bcarr(y|ies|ying)\b|\bhanger\b|\bdraped over\b|"
    r"\b(beside|next to|in front of|against|up to|toward)\s+(her|his|their|the)\s+(face|chest|body|camera|lens)\b",
    re.I)


_HOLD_WHERE = re.compile(
    r"\s*\b(up\s+)?(beside|next to|in front of|against|up to|toward)\s+(her|his|their|the)\s+(face|chest|body|camera|lens)\b",
    re.I)


# Daniel, 2026-12-29: a doll-sized copy of the outfit still floated beside her and she lifted it. The idea
# ("holds the product up beside her face", from the ready-made scripts) went into the writer, so the video
# prompt asked for it too. For clothing, every "holds the product/outfit up" becomes showing off what she wears.
_HOLD_VERB = re.compile(
    r"\b(?:holds?|holding|held|lifts?|lifting|raises?|raising|carr(?:y|ies|ying)|shows?|showing)\s+(?:up\s+)?"
    r"(?:the|this|that|her|his|their|a|an)\s+(?:[\w-]+,?\s+){0,4}?"
    r"(?:product|outfit|set|clothes|clothing|jacket|hoodie|sweater|sweatshirt|top|pants|trousers|joggers|dress|"
    r"garment|piece|look|cardigan|coat)s?\b"
    r"(?:\s+up)?(?:\s+(?:close\s+)?(?:beside|next to|in front of|against|up to|toward|towards|to)\s+(?:her|his|their|the)\s+"
    r"(?:face|chest|body|camera|lens))*", re.I)


def _no_holding(text: str) -> str:
    """For clothing: every 'holds the product up beside her face' becomes showing off the outfit she wears."""
    def repl(m):
        verb = m.group(0).split()[0].lower()
        if verb.endswith("ing") or verb == "held":
            v = "showing"
        elif verb.endswith("s"):
            v = "shows"
        else:
            v = "show"
        return f"{v} off the outfit they are wearing"
    out = _HOLD_VERB.sub(repl, text or "")
    out = re.sub(r"\b(?:holding|holds?)\s+it\s+up\b[^,.;]*", "showing off the outfit", out, flags=re.I)
    return out


# Added to every clothing scene's video prompt.
WEAR_SHOT = (" She is wearing the outfit and her hands are empty: there is only one copy of the outfit, the one on "
             "her body, never a second or smaller copy, a hanger or folded clothes anywhere in the shot. She stays "
             "dressed in this same outfit from the first frame to the last. Her whole "
             "body, head to shoes, stays in the frame the whole time and the camera never moves in closer.")


# Daniel, 2026-12-29: the writer wrote "a young woman with curly blonde hair in a tank top and sweats" into
# first_frame and the scene prompt, so the photo model was told two outfits and drew the tank top. For clothing,
# every clothes phrase the writer adds is replaced by "wearing the outfit" at render time; the product
# description is the only source of what she wears (it is added to the photo and video prompts separately).
_GARMENT = (r"(?:sweater|sweatshirt|sweats|sweatpants|hoodie|cardigan|jumper|pullover|t-?shirt|tee|shirt|blouse|"
            r"top|tank|cami|camisole|dress|gown|skirt|pants|trousers|joggers|leggings|jeans|denim|shorts|jacket|"
            r"coat|blazer|vest|set|two-piece|tracksuit|romper|jumpsuit|bodysuit|loungewear|pajamas?|pyjamas?|"
            r"outfit|clothes|clothing|robe|bra|lingerie|swimsuit|bikini|overalls|sweatsuit|activewear|athleisure)s?")
_NOT_CLOTHES = r"(?!(?:bedroom|room|kitchen|closet|bathroom|home|house|apartment|front|daylight|light|sunlight|mirror|twenties|thirties|forties|20s|30s|the outfit)\b)"
_OWN_CLOTHES = re.compile(
    r"\b(?P<verb>in|wearing|wears|dressed in|clad in|sporting|has on)\s+" + _NOT_CLOTHES +
    r"(?:" + _NOT_CLOTHES + r"[\w'-]+\s+){0,8}?" + _GARMENT + r"\b(?:\s+" + _GARMENT + r"\b)*"
    r"(?:\s*(?:,|and|&|with|plus)\s+(?:" + _NOT_CLOTHES + r"[\w'-]+\s+){0,8}?" + _GARMENT + r"\b(?:\s+" + _GARMENT +
    r"\b)*)*", re.I)


def _wear_outfit(text: str) -> str:
    """For clothing: any clothes the writer named become 'wearing the outfit' (the product is the only source)."""
    out = _OWN_CLOTHES.sub(lambda m: ("wears" if m.group("verb").lower() == "wears" else "wearing") + " the outfit",
                           text or "")
    out = re.sub(r"\b((?:wearing|wears) the outfit)(?:\s*,?\s*(?:and\s+)?(?:wearing|wears) the outfit)+", r"\1", out,
                 flags=re.I)
    return out

def _wear_only(instruction: str) -> str:
    """A clothing photo instruction with every 'holding the product' part removed (she only wears it)."""
    t = re.sub(r"\b(holding|holds)\b", "wearing", _wear_outfit(instruction), count=1, flags=re.I)
    parts = re.split(r"(?<=[,.;])\s+", t)
    kept = []
    for x in parts:
        if re.search(r"\bwearing\b", x, re.I):
            x = _HOLD_WHERE.sub("", x)  # "wearing the set in front of her face" keeps "wearing the set"
        if not _HOLD_PART.search(x):
            kept.append(x)
    out = " ".join(kept).strip()
    out = re.sub(r",\s*$", ".", out)
    return (out + " " if out else "") + "Both hands are empty; the outfit is only worn, never held."




# Daniel, 2026-12-28: "make sure her skin is not plastic looking". His reference is real phone footage: warm
# window light from one side with soft shadows, visible pores and a little natural shine.
PHOTO_SKIN = (" Real, unretouched human skin: visible pores, fine peach fuzz, natural uneven tone, faint freckles and "
              "tiny imperfections, a little natural shine on the nose and cheeks; no airbrushing, no beauty filter, "
              "no smooth, waxy or plastic skin, no doll or CGI look. Warm natural window light from one side with soft "
              "shadows that shape the face and body, not flat, even studio light. Looks like a real iPhone photo. ")


def _two_image_instruction(instruction: str, wear: bool = False) -> str:
    if wear:
        return TRY_ON + PHOTO_SKIN + instruction
    return (
        "Make one photorealistic photo of the person from the first image holding or wearing the exact product "
        "from the second image (if it is worn on the body, like a neck massager, it sits where it is really "
        "used, never in front of the face). Keep the person's face, hair, skin tone and body exactly the same. If the product "
        "is clothing (a top, pants, a dress, a matching set, a jacket), the person WEARS it in place of their own "
        "clothes, with the exact same color, fabric, cut and fit, shown full body from head to shoes (like a mirror try-on selfie, phone held beside the face so the face still shows) so the whole outfit shows, "
        "never held up or folded in their hands; if a model wears it in the second image, take only the clothes, never "
        "that model's face, hair or body. Otherwise keep their exact outfit, clothes, colors, patterns, shoes "
        "and accessories from the first image (never swap them for other clothes). Keep the product's shape, colors, prints and text exactly the same. Their whole "
        "head and face stay fully inside the picture with space above the hair, framed from the waist up (full body, head to shoes, for clothing), "
        "facing the camera: never crop the head or face. The person's face appears only once, on "
        "the person: never put a face, photo or person on the product. No split screen, no collage. "
        + PHOTO_SKIN + instruction
    )


def _photo_request(sb, product_path: str, avatar_path: str | None, instruction: str, w: int, h: int,
                   wear: bool = False):
    """The pictures and instruction for the 'person holding the product' photo: the avatar and
    the product as two separate pictures (the 2511 edit model reads both), or the product alone."""
    from PIL import Image

    raw = sb.storage.from_("media").download(product_path)
    if avatar_path:
        face = Image.open(io.BytesIO(sb.storage.from_("media").download(avatar_path))).convert("RGB")
        product = Image.open(io.BytesIO(raw)).convert("RGB")
        return [_png(face), _png(product)], _two_image_instruction(_wear_only(instruction) if wear else instruction, wear)
    return [_png(_fit(Image.open(io.BytesIO(raw)), w, h))], PHOTO_SKIN + (_wear_only(instruction) if wear else instruction)


DEFAULT_ROOM = ("a bright, cozy, lived-in bedroom with a made bed, a window with soft natural daylight and warm "
                "neutral walls")
_ROOM = re.compile(r"\b(?:in|at|inside)\s+(?:a|an|the|her|his|their)\s+([^,.;]{0,60}?\b(?:bedroom|living room|closet|"
                   r"bathroom|kitchen|apartment|loft|hallway|dressing room|home|room|cafe|street|park|garden|"
                   r"office|boutique|mirror)\b[^,.;]{0,60})", re.I)


def _setting(instruction: str) -> str:
    """The place named in the photo instruction ("in a bright bedroom with ..."), else a bright bedroom."""
    m = _ROOM.search(instruction or "")
    if not m or re.search(r"\bstudio\b|\bbackdrop\b|seamless", m.group(1), re.I):
        return DEFAULT_ROOM
    return "a real " + m.group(1).strip()


# Daniel, 2026-12-29: the photo kept picture 1's dark brown studio, so the black set disappeared into it.
TRY_PLACE = ("SETTING: the photo is taken in the place described just above (a bright bedroom with soft window "
             "daylight if none is given), with bright, even daylight on the outfit so its color and texture show "
             "clearly. Never reuse the background of picture 1 or picture 2. ")
TRY_AGAIN = ("IMPORTANT: the last try left the person in their own clothes. Take their old clothes off completely "
             "and dress them in the outfit from picture 2: {outfit} ")
TRY_FRAME = ("IMPORTANT: the last try cut off her head or feet. Pull the camera back: the whole person, from the "
             "top of the hair to the shoes, fits inside the photo with empty space above and below. ")
TRY_PERSON = ("IMPORTANT: the last try copied the model from picture 2. The new photo must show the person from "
              "picture 1 ({person}): their own face, hair color, hair length, hair style and skin tone. From picture 2 "
              "take ONLY the clothes. ")


def _edit_photo(png, instruction: str, job_id: str, t0: float, w: int, h: int, outfit: str = "",
                tries: int = 3, seed: int = 0, keep_last: bool = False, person: str = "") -> bytes:
    """The model photo. For clothing (outfit given) it is checked and remade up to twice with another seed
    when the person still wears their own clothes; if every try fails, the scene stops before the costly video."""
    tries = tries if outfit else 1
    edited, last = b"", ""
    person = _no_clothes(person)
    who = (f"The person in picture 1: {person[:300]} Keep exactly this face, hair and skin tone. " if person else "")
    for n in range(tries):
        fix = (TRY_PERSON.format(person=person[:300] or "the avatar") if last == "person"
               else TRY_FRAME if last == "framing"
               else TRY_AGAIN.format(outfit=outfit[:300]) if last == "outfit" else "")
        text = instruction if not outfit else (
            fix + who + f"The outfit in picture 2, copy every detail of it: {outfit[:500]} "
            + instruction + " " + TRY_PLACE)
        if outfit and TRYON_PREP and isinstance(png, list) and len(png) == 2:
            call = ImageEditor().tryon.spawn(png[0], png[1], text, job_id, t0, w, h, seed + n,
                                             _setting(instruction))
        else:
            call = ImageEditor().edit.spawn(png, text, job_id, t0, w, h, seed + n)
        try:
            edited = call.get(timeout=1200)
        except BaseException:
            # Stop the photo GPU too, or it keeps billing after we give up.
            call.cancel()
            raise
        if not outfit:
            return edited
        try:
            last = ScriptWriter().check.remote(edited, outfit, person)
        except Exception as ce:  # noqa: BLE001
            print(f"try-on check failed, keeping the photo: {ce!r}", flush=True)
            return edited
        if last == "ok":
            return edited
        print(f"try {n + 1}: check said {last!r}, making the photo again", flush=True)
    if keep_last:
        raise OutfitNotWorn(edited, last)
    raise OutfitNotWorn("The outfit photo didn't come out right after 3 tries (" +
                        {"person": "it showed the product photo's model, not your avatar",
                         "framing": "her head or feet were cut off"}.get(last, "the outfit didn't match") +
                        "). Try a product photo that shows only the outfit, or another avatar photo.")


class OutfitNotWorn(Exception):
    pass


def _new_review(sb, owner_id: str, project_id: str, script_job_id: str, rows: list[dict], seed: int):
    """Queue a 'check the outfit photo' job for a clothing run. Its input keeps the scene rows."""
    job = sb.table("generation_jobs").insert({
        "owner_id": owner_id, "project_id": project_id, "job_type": "photo", "status": "queued",
        "input": {"review": True, "script_job_id": script_job_id, "seed": seed, "rows": rows},
    }).execute().data[0]
    sb.table("projects").update({"status": "generating"}).eq("id", project_id).execute()
    review_photo.spawn(job["id"])
    return job["id"]


@app.function(image=gpu_image, secrets=secrets, timeout=1800)
def review_photo(job_id: str):
    """Makes the try-on photo for a clothing run and waits for the customer to approve it."""
    sb = _sb()
    job = _claim(sb, job_id)
    if not job:
        return
    t0 = time.time()
    inp = job["input"]
    first = inp["rows"][0]["input"]
    try:
        w, h = SIZES.get(first.get("aspect_ratio", "9:16"), SIZES["9:16"])
        png, instruction = _photo_request(sb, first["image_path"], first.get("avatar_path"),
                                          first["model_shot"], w, h, wear=True)
        _stage(sb, job_id, "making the outfit photo", t0)
        note = ""
        person = _no_clothes(first.get("person") or "")
        outfit = first.get("outfit") or first.get("product_name") or "the outfit"
        if "collar" not in outfit.lower() and "neck" not in outfit.lower():
            try:
                outfit = ScriptWriter().product.remote(sb.storage.from_("media").download(first["image_path"])) or outfit
            except Exception as oe:  # noqa: BLE001
                print(f"could not describe the outfit again: {oe!r}", flush=True)
        if "hair" not in person.lower() and first.get("avatar_path"):
            try:
                person = ScriptWriter().person.remote(sb.storage.from_("media").download(first["avatar_path"]))
            except Exception as pe:  # noqa: BLE001
                print(f"could not describe the avatar: {pe!r}", flush=True)
        try:
            edited = _edit_photo(png, instruction, job_id, t0, w, h,
                                 outfit=outfit, tries=2, seed=int(inp.get("seed") or 0), keep_last=True,
                                 person=person)
        except OutfitNotWorn as e:
            edited = e.args[0]
            note = {"person": "The check thinks this may not be your avatar (hair or face). Look closely.",
                    "framing": "The check thinks her head or feet may be cut off. Look closely."}.get(
                        e.args[1] if len(e.args) > 1 else "",
                        "The check thinks the outfit may not match your product photo. Look closely.")
        path = f"{job['owner_id']}/{job['project_id']}/generated/{job_id}-frame.png"
        sb.storage.from_("media").upload(path, edited, {"content-type": "image/png", "upsert": "true"})
        _finish(sb, job_id, output={"photo": path, "note": note}, gpu_seconds=round(time.time() - t0, 1))
        # Waiting for the customer, not working: "draft" until they pick.
        sb.table("projects").update({"status": "draft"}).eq("id", job["project_id"]).execute()
    except Exception as e:  # noqa: BLE001
        _finish(sb, job_id, error=e, gpu_seconds=round(time.time() - t0, 1))
        sb.table("projects").update({"status": "failed"}).eq("id", job["project_id"]).execute()
        raise


def _review_action(action: str, job_id: str, uid: str | None = None):
    """The customer's answer on the outfit photo: 'approve' makes the videos from it, 'redo' makes another."""
    sb = _sb()
    job = sb.table("generation_jobs").select("*").eq("id", job_id).maybe_single().execute()
    job = job.data if job else None
    if job and uid is not None and job["owner_id"] != uid:
        job = None
    if not job or job["job_type"] != "photo" or not (job["input"] or {}).get("review") or job["status"] != "succeeded":
        raise HTTPException(status_code=409, detail="photo not ready")
    if (job["output"] or {}).get("answer"):
        raise HTTPException(status_code=409, detail="already answered")
    sb.table("generation_jobs").update({"output": {**job["output"], "answer": action}}).eq("id", job_id).execute()
    rows = job["input"]["rows"]
    if action == "redo":
        _new_review(sb, job["owner_id"], job["project_id"], job["input"]["script_job_id"], rows,
                    seed=int(job["input"].get("seed") or 0) + 2)
        return {"ok": True}
    frame = job["output"]["photo"]
    for row in rows:
        row["input"].update(image_path=frame, model_shot=None, avatar_path=None)
    sb.table("projects").update({"status": "generating"}).eq("id", job["project_id"]).execute()
    _queue_scenes(sb, rows)
    return {"ok": True}


@app.function(image=gpu_image, secrets=secrets, timeout=1800)
def start_scenes(rows: list[dict]):
    """Makes one shared product-in-hand photo, points every scene at it, then queues the scenes.
    If the photo fails, the scenes are queued the old way (scene 1 makes its own photo)."""
    sb = _sb()
    first = rows[0]["input"]
    try:
        w, h = SIZES.get(first.get("aspect_ratio", "9:16"), SIZES["9:16"])
        png, instruction = _photo_request(sb, first["image_path"], first.get("avatar_path"),
                                          first["model_shot"], w, h, wear=bool(first.get("wear")))
        edited = _edit_photo(png, instruction, "", 0.0, w, h,
                             outfit=(first.get("outfit") or first.get("product_name") or "the outfit") if first.get("wear") else "",
                             person=first.get("person") or "")
        frame_path = f"{rows[0]['owner_id']}/{rows[0]['project_id']}/generated/{first['script_job_id']}-frame.png"
        sb.storage.from_("media").upload(frame_path, edited, {"content-type": "image/png", "upsert": "true"})
        for row in rows:
            row["input"].update(image_path=frame_path, model_shot=None, avatar_path=None)
    except OutfitNotWorn as e:
        # Every scene would show her old clothes: stop here instead of paying for the videos.
        for row in rows:
            row.update(status="failed", error=str(e))
            sb.table("generation_jobs").upsert(row, on_conflict="idempotency_key", ignore_duplicates=True).execute()
        _settle_project(sb, rows[0]["project_id"])
        return
    except Exception as e:  # noqa: BLE001
        print(f"shared model photo failed, scenes make their own: {e!r}", flush=True)
    _queue_scenes(sb, rows)


@app.function(image=gpu_image, secrets=secrets, timeout=VIDEO_TIMEOUT)
def make_scene(job_id: str):
    """Directs one scene on a cheap CPU container: model photo, animation and voice each
    run on their own GPU, which is billed only while it works (not while it waits)."""
    from PIL import Image

    sb = _sb()
    job = _claim(sb, job_id)
    if not job:
        return
    inp, project_id = job["input"], job["project_id"]
    if inp.get("wear"):
        # Clothing: never ask the video model to hold the outfit up (that drew a second, tiny copy).
        wp = _wear_outfit(_no_holding(inp.get("prompt") or "")).rstrip()
        inp = {**inp, "prompt": wp + ("" if wp.endswith((".", "!", "?", "'", '"')) else ".") + WEAR_SHOT}
    t0 = time.time()
    _stage(sb, job_id, "started", t0)
    photo_note = ""
    try:
        w, h = SIZES.get(inp.get("aspect_ratio", "9:16"), SIZES["9:16"])
        if inp.get("image_path"):
            raw = sb.storage.from_("media").download(inp["image_path"])
            image = _fit(Image.open(io.BytesIO(raw)), w, h)
            if inp.get("model_shot"):
                # Put the product on a person first, then animate that photo.
                photo_png, instruction = _photo_request(sb, inp["image_path"], inp.get("avatar_path"),
                                                        inp["model_shot"], w, h, wear=bool(inp.get("wear")))
                _stage(sb, job_id, "making the model photo", t0)
                try:
                    # Bounded so the animation and voice still fit in this job's time.
                    edited = _edit_photo(photo_png, instruction, job_id, t0, w, h,
                                         outfit=(inp.get("outfit") or inp.get("product_name") or "the outfit")
                                         if inp.get("wear") else "", person=inp.get("person") or "")
                    image = Image.open(io.BytesIO(edited)).convert("RGB").resize((w, h), Image.LANCZOS)
                    frame_path = f"{job['owner_id']}/{project_id}/generated/{job_id}-frame.png"
                    sb.storage.from_("media").upload(frame_path, edited, {"content-type": "image/png", "upsert": "true"})
                except OutfitNotWorn:
                    raise
                except Exception as ee:  # noqa: BLE001
                    # Fall back to the avatar's own photo (or the product photo) rather than failing.
                    print(f"model photo failed, using the original photo: {ee!r}", flush=True)
                    photo_note = f"failed: {ee!r}"[:300]
                    _stage(sb, job_id, "model photo " + photo_note, t0)
                    fallback = sb.storage.from_("media").download(inp["avatar_path"]) if inp.get("avatar_path") else raw
                    image = _fit(Image.open(io.BytesIO(fallback)), w, h)
        else:
            image = None
        _stage(sb, job_id, "animating", t0)
        png = None
        if image is not None:
            buf = io.BytesIO()
            image.save(buf, "PNG")
            png = buf.getvalue()
        data, voice_mode = None, None
        # Scenes with the product in them get the "hold it, don't take it apart" rule. Older jobs
        # have no holds_product flag, so a product-in-hand photo counts too.
        holds = bool(inp.get("holds_product") or inp.get("model_shot")) and not inp.get("wear")
        narrate_it = bool(inp.get("narrator") and inp.get("voice") and inp.get("line"))
        if narrate_it:
            voice_mode = "narrator"  # silent picture first, the voice-over is added below
        elif inp.get("voice") and inp.get("line") and os.environ.get("VOICE_ENGINE", "ltx") != "classic":
            # Best quality: picture and voice made together, so the lips really match.
            _stage(sb, job_id, "animating with voice", t0)
            try:
                call = VoiceVideo().render.spawn(_voice_prompt(inp["prompt"], inp["line"], inp["voice"], holds), w, h, png,
                                                 num_frames=_clip_frames(inp["line"]))
                try:
                    # Leave enough time for the backup path if this one fails.
                    data = call.get(timeout=max(120, min(1500, VIDEO_TIMEOUT - (time.time() - t0) - 1500)))
                except BaseException:
                    call.cancel()
                    raise
                voice_mode = "native"
            except Exception as le:  # noqa: BLE001
                print(f"voice video failed, using the backup engine: {le!r}", flush=True)
                _stage(sb, job_id, f"voice video failed ({le!r})"[:200] + ", using backup", t0)
                data = None
        if data is None and os.environ.get("SILENT_ENGINE", "ltx") == "ltx":
            # Cheapest path for clips nobody talks in (silent or narrator scenes): the 8-step LTX
            # model takes ~2-4 minutes on the GPU, where Wan's 35 guided steps took ~15-18 minutes
            # (about $1.10 a scene). Its own audio is dropped; narrator scenes get the voice-over below.
            _stage(sb, job_id, "animating", t0)
            try:
                secs = inp.get("seconds") if inp.get("seconds") in CLIP_SECONDS else None
                call = VoiceVideo().render.spawn(_silent_prompt(inp["prompt"], holds), w, h, png,
                                                 **({"num_frames": secs * FPS + 1} if secs else {}))
                try:
                    data = _strip_audio(call.get(timeout=max(120, min(1500, VIDEO_TIMEOUT - (time.time() - t0) - 1500))))
                except BaseException:
                    call.cancel()
                    raise
            except Exception as se:  # noqa: BLE001
                print(f"fast silent render failed, using Wan: {se!r}", flush=True)
                data = None
        if data is None:
            data = VideoGenerator().animate.remote(inp["prompt"] + (PRODUCT_STEADY if holds else ""), w, h, png, t0,
                                                   NEGATIVE_TV if inp.get("style") == "tv" else "")
        if narrate_it:
            _stage(sb, job_id, "adding the narrator", t0)
            try:
                data = narrate.remote(data, inp["line"], inp["voice"])
            except Exception as ne:  # noqa: BLE001
                print(f"narrator failed, keeping the silent clip: {ne!r}", flush=True)
                voice_mode = "failed"

        if voice_mode is None and inp.get("voice") and inp.get("line"):
            # Give the avatar a voice and sync their lips. If anything goes wrong the
            # silent clip is still delivered rather than failing the whole scene.
            _stage(sb, job_id, "adding the voice", t0)
            try:
                # Leave time to save the clip before this container's own timeout.
                wait = max(30, VIDEO_TIMEOUT - (time.time() - t0) - 240)
                talked = Talker().speak.spawn(data, inp["line"], inp["voice"]).get(timeout=wait)
                data, voice_mode = talked["video"], talked["mode"]
            except Exception as te:  # noqa: BLE001
                print(f"voice step failed, keeping silent clip: {te!r}", flush=True)
                voice_mode = "failed"

        if inp.get("end_card"):
            _stage(sb, job_id, "adding the product end card", t0)
            try:
                card = _end_card(sb.storage.from_("media").download(inp["end_card"]),
                                      inp.get("end_text") or "", w, h)
                data = _append_card(data, card, w, h)
            except Exception as ce:  # noqa: BLE001
                print(f"end card failed, keeping the clip without it: {ce!r}", flush=True)

        path = f"{job['owner_id']}/{project_id}/generated/{job_id}.mp4"
        sb.storage.from_("media").upload(path, data, {"content-type": "video/mp4", "upsert": "true"})
        asset = sb.table("assets").insert({
            "owner_id": job["owner_id"],
            "project_id": project_id,
            "kind": "generated_clip",
            "storage_path": path,
            "file_name": f"Scene {inp.get('scene_index', 0) + 1}.mp4",
            "mime_type": "video/mp4",
            "size_bytes": len(data),
        }).execute().data[0]
        _finish(sb, job_id, output={"asset_id": asset["id"], "storage_path": path, "voice": voice_mode,
                                             "model_photo": photo_note or None},
                gpu_seconds=round(time.time() - t0, 1))
    except Exception as e:  # noqa: BLE001
        _finish(sb, job_id, error=e, gpu_seconds=round(time.time() - t0, 1))
        raise
    finally:
        _settle_project(sb, project_id)




# --------------------------------------------------------------------------- talking avatar


class _NoFace:
    """Marks a frame where no face was found: it keeps its original pixels on output."""


def _tolerate_missing_faces(pipeline_cls):
    """LatentSync gives up on the whole clip if ANY frame has no face (a turn of the head,
    a hand or the product in front of it). Instead: borrow the nearest frame's face for the
    model's input, and leave those frames untouched in the output. Only clips where the
    face is missing most of the time still fall back to a voice-over."""
    import torch

    def affine_transform_video(self, video_frames):
        found = []
        for frame in video_frames:
            try:
                found.append(self.image_processor.affine_transform(frame))
            except RuntimeError as e:
                if "Face not detected" not in str(e):
                    raise
                found.append(None)
        good = [i for i, r in enumerate(found) if r is not None]
        if len(good) < 0.4 * len(found):
            raise RuntimeError("Face not detected")
        faces, boxes, matrices = [], [], []
        for i, r in enumerate(found):
            if r is None:
                face, box, _ = found[min(good, key=lambda g: abs(g - i))]
                faces.append(face)
                boxes.append(box)
                matrices.append(_NoFace())
            else:
                faces.append(r[0])
                boxes.append(r[1])
                matrices.append(r[2])
        print(f"lip sync: face found in {len(good)}/{len(found)} frames", flush=True)
        return torch.stack(faces), boxes, matrices

    original_restore = pipeline_cls.restore_video

    def restore_video(self, faces, video_frames, boxes, affine_matrices):
        import numpy as np

        keep = [i for i, m in enumerate(affine_matrices[: len(faces)]) if isinstance(m, _NoFace)]
        if not keep:
            return original_restore(self, faces, video_frames, boxes, affine_matrices)
        # Restore only the frames that had a face, then put the untouched ones back in place.
        idx = [i for i in range(len(faces)) if i not in set(keep)]
        done = original_restore(self, faces[idx], video_frames[idx], [boxes[i] for i in idx],
                                [affine_matrices[i] for i in idx])
        out = np.array(video_frames[: len(faces)], copy=True)
        out[idx] = done
        return out

    pipeline_cls.affine_transform_video = affine_transform_video
    pipeline_cls.restore_video = restore_video


@app.function(image=talk_image, volumes={MODELS_DIR: models}, cpu=2, memory=4096, timeout=600)
def narrate(video_mp4: bytes, line: str, voice: str) -> bytes:
    """Voice-over: reads the line in the chosen voice over the clip (no lip sync). Runs on a CPU."""
    import subprocess
    import tempfile

    import numpy as np
    import soundfile as sf
    from kokoro import KPipeline

    pipe = KPipeline(lang_code=voice[0] if voice[:1] in ("a", "b") else "a")
    with tempfile.TemporaryDirectory() as d:
        src, wav, out = f"{d}/in.mp4", f"{d}/voice.wav", f"{d}/out.mp4"
        open(src, "wb").write(video_mp4)
        probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", src],
                               capture_output=True, text=True)
        length = float(probe.stdout.strip() or TALK_SECONDS)

        def synth(speed):
            parts = [np.asarray(a, dtype=np.float32) for _, _, a in pipe(line, voice=voice, speed=speed)]
            return np.concatenate(parts) if parts else np.zeros(1, np.float32)

        audio = synth(1.0)
        limit = length - 0.6
        if len(audio) / 24000 > limit:
            audio = synth(min(1.35, len(audio) / 24000 / limit))
        audio = np.concatenate([np.zeros(int(0.3 * 24000), np.float32), audio])
        audio = np.pad(audio, (0, max(0, int(length * 24000) - len(audio))))[:int(length * 24000)]
        sf.write(wav, audio, 24000)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-i", wav, "-map", "0:v:0", "-map", "1:a:0",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", out], check=True)
        return open(out, "rb").read()


# Lip sync fits in 24 GB, so it runs on mid-range GPUs only (never the pricey A100/H100),
# and the GPU shuts off 20 s after the last line instead of idling for a minute.
@app.cls(gpu=["L40S", "A10G", "L4"], image=talk_image, volumes={MODELS_DIR: models},
         timeout=2400, scaledown_window=20, max_containers=2)
class Talker:
    @modal.enter()
    def load(self):
        import torch
        from huggingface_hub import hf_hub_download

        # LatentSync isn't pip-installable: import it from its repo folder, which is also where
        # it loads its config files from (relative paths).
        import sys

        if LS_DIR not in sys.path:
            sys.path.insert(0, LS_DIR)
        os.chdir(LS_DIR)
        ckpt = f"{MODELS_DIR}/latentsync"
        for name in ("latentsync_unet.pt", "whisper/tiny.pt"):
            hf_hub_download("ByteDance/LatentSync-1.6", name, local_dir=ckpt)
        os.makedirs(f"{ckpt}/auxiliary", exist_ok=True)  # insightface face models land here
        if not os.path.islink(f"{LS_DIR}/checkpoints"):
            os.symlink(ckpt, f"{LS_DIR}/checkpoints")

        from diffusers import AutoencoderKL, DDIMScheduler
        from kokoro import KPipeline
        from omegaconf import OmegaConf

        from latentsync.models.unet import UNet3DConditionModel
        from latentsync.pipelines.lipsync_pipeline import LipsyncPipeline
        from latentsync.whisper.audio2feature import Audio2Feature

        self.config = OmegaConf.load("configs/unet/stage2_512.yaml")
        self.dtype = torch.float16
        audio_encoder = Audio2Feature(
            model_path="checkpoints/whisper/tiny.pt", device="cuda",
            num_frames=self.config.data.num_frames, audio_feat_length=self.config.data.audio_feat_length,
        )
        vae = AutoencoderKL.from_pretrained("stabilityai/sd-vae-ft-mse", torch_dtype=self.dtype)
        vae.config.scaling_factor = 0.18215
        vae.config.shift_factor = 0
        unet, _ = UNet3DConditionModel.from_pretrained(
            OmegaConf.to_container(self.config.model), "checkpoints/latentsync_unet.pt", device="cpu"
        )
        _tolerate_missing_faces(LipsyncPipeline)
        self.lipsync = LipsyncPipeline(
            vae=vae, audio_encoder=audio_encoder, unet=unet.to(dtype=self.dtype),
            scheduler=DDIMScheduler.from_pretrained("configs"),
        ).to("cuda")
        self.tts = {"a": KPipeline(lang_code="a"), "b": KPipeline(lang_code="b")}
        models.commit()

    def _say(self, line: str, voice: str):
        """Speak the line (24 kHz mono). Speed up a little if it would overrun the clip."""
        import numpy as np

        pipe = self.tts.get(voice[0], self.tts["a"])

        def synth(speed):
            parts = [np.asarray(a, dtype=np.float32) for _, _, a in pipe(line, voice=voice, speed=speed)]
            return np.concatenate(parts) if parts else np.zeros(1, np.float32)

        audio = synth(1.0)
        limit = TALK_SECONDS - 0.4
        if len(audio) / 24000 > limit:
            audio = synth(min(1.35, len(audio) / 24000 / limit))
        return audio

    @modal.method()
    def selftest(self) -> dict:
        t0 = time.time()
        clip = open(f"{LS_DIR}/assets/demo1_video.mp4", "rb").read()
        res = self.speak.local(clip, "Hey! I found the perfect gift, and you need one too.", "af_heart")
        return {"mode": res["mode"], "bytes": len(res["video"]), "seconds": round(time.time() - t0, 1)}

    @modal.method()
    def speak(self, video_mp4: bytes, line: str, voice: str) -> dict:
        import subprocess
        import tempfile

        import numpy as np
        import soundfile as sf

        os.chdir(LS_DIR)
        audio = self._say(line, voice)
        # Start speaking a beat in, and pad with silence to the full clip length.
        lead = np.zeros(int(0.25 * 24000), np.float32)
        audio = np.concatenate([lead, audio])
        total = int(TALK_SECONDS * 24000)
        audio = np.pad(audio, (0, max(0, total - len(audio))))[:total]

        with tempfile.TemporaryDirectory() as tmp:
            src, wav = f"{tmp}/in.mp4", f"{tmp}/voice.wav"
            src25, out = f"{tmp}/in25.mp4", f"{tmp}/out.mp4"
            open(src, "wb").write(video_mp4)
            sf.write(wav, audio, 24000)
            # LatentSync works at 25 fps.
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-r", "25", "-c:v", "libx264",
                            "-crf", "16", "-pix_fmt", "yuv420p", src25], check=True)
            try:
                self.lipsync(
                    video_path=src25, audio_path=wav, video_out_path=out,
                    num_frames=self.config.data.num_frames, num_inference_steps=LIPSYNC_STEPS, guidance_scale=1.5,
                    weight_dtype=self.dtype, width=self.config.data.resolution,
                    height=self.config.data.resolution, mask_image_path=self.config.data.mask_image_path,
                    temp_dir=f"{tmp}/ls",
                )
                return {"video": open(out, "rb").read(), "mode": "lipsync"}
            except RuntimeError as e:
                if "Face not detected" not in str(e):
                    raise
                # No face on screen (e.g. a product shot): use the line as a voice-over.
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-i", wav, "-c:v", "copy",
                                "-c:a", "aac", "-b:a", "192k", "-shortest", out], check=True)
                return {"video": open(out, "rb").read(), "mode": "voiceover"}


@app.function(image=talk_image, volumes={MODELS_DIR: models}, timeout=3600)
def prefetch() -> list[str]:
    """Download every model's weights into the shared volume (CPU only), so the first
    real video doesn't spend its GPU time and time limit on downloads. Fast when cached."""
    from huggingface_hub import hf_hub_download, snapshot_download

    done = []
    for repo in (LLM_ID, VIDEO_ID, EDIT_ID, "stabilityai/sd-vae-ft-mse"):
        t = time.time()
        snapshot_download(repo)
        models.commit()
        done.append(f"{repo}: {time.time() - t:.0f}s")
    for name in ("latentsync_unet.pt", "whisper/tiny.pt"):
        hf_hub_download("ByteDance/LatentSync-1.6", name, local_dir=f"{MODELS_DIR}/latentsync")
    models.commit()
    done.append("LatentSync-1.6: ok")
    return done


@app.local_entrypoint()
def warm_models():
    """`modal run worker/modal_app.py::warm_models`"""
    print(prefetch.remote())
    print(prefetch_ltx.remote())


@app.local_entrypoint()
def voice_smoke():
    """`modal run worker/modal_app.py::voice_smoke` renders one test clip with LTX voice + video
    to voice-smoke.mp4 (about $0.30 of GPU time)."""
    import urllib.request

    print(prefetch_ltx.remote())
    url = "https://huggingface.co/datasets/a-r-r-o-w/tiny-meme-dataset-captioned/resolve/main/images/8.png"
    raw = urllib.request.urlopen(url, timeout=60).read()
    from PIL import Image

    buf = io.BytesIO()
    _fit(Image.open(io.BytesIO(raw)), *SIZES["9:16"]).save(buf, "PNG")
    prompt = _voice_prompt(
        "Medium close-up, vertical iPhone video, of a young woman looking straight into the camera with wide eyes, "
        "she leans in with an excited, surprised smile and talks with her hands, static camera",
        "Okay, I cannot believe how good this is, I literally use it every single day now!", "af_heart")
    t = time.time()
    data = VoiceVideo().render.remote(prompt, *SIZES["9:16"], buf.getvalue())
    open("voice-smoke.mp4", "wb").write(data)
    print(f"voice-smoke.mp4: {len(data)} bytes in {time.time() - t:.0f}s")


@app.function(image=ltx_image, timeout=600)
def _sheet(mp4: bytes, n: int = 4, width: int = 240) -> dict:
    """Small JPEG contact sheet + sound stats of a clip, for test logs."""
    import base64
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as d:
        open(f"{d}/c.mp4", "wb").write(mp4)
        dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0",
                                    f"{d}/c.mp4"], capture_output=True, text=True).stdout.strip() or 0)
        size = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                               "stream=width,height", "-of", "csv=p=0", f"{d}/c.mp4"],
                              capture_output=True, text=True).stdout.strip()
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", f"{d}/c.mp4", "-vf",
                        f"fps={n}/{max(dur, 1):.2f},scale={width}:-2,tile={n}x1", "-frames:v", "1", "-q:v", "4",
                        f"{d}/s.jpg"], check=True)
        # A full-resolution crop of the face area at 2.5 s, to compare sharpness.
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "2.5", "-i", f"{d}/c.mp4", "-vf",
                        "crop=iw*0.6:iw*0.6:iw*0.2:ih*0.08", "-frames:v", "1", "-q:v", "3", f"{d}/f.jpg"], check=True)
        vol = subprocess.run(["ffmpeg", "-i", f"{d}/c.mp4", "-af", "volumedetect", "-f", "null", "-"],
                             capture_output=True, text=True).stderr
        mean = re.search(r"mean_volume: ([-\d.]+)", vol)
        return {"duration": dur, "size": size, "mean_db": mean.group(1) if mean else None,
                "sheet_b64": base64.b64encode(open(f"{d}/s.jpg", "rb").read()).decode(),
                "crop_b64": base64.b64encode(open(f"{d}/f.jpg", "rb").read()).decode()}


@app.local_entrypoint()
def upgrade_smoke():
    """`modal run worker/modal_app.py::upgrade_smoke` tests the 2511 photo model and the two-stage
    LTX render on public test images, printing timings and small contact sheets (~$1 of GPU)."""
    import base64
    import urllib.request

    from PIL import Image

    def b64(png: bytes, width: int = 240) -> str:
        im = Image.open(io.BytesIO(png)).convert("RGB")
        im = im.resize((width, round(im.height * width / im.width)))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=80)
        return base64.b64encode(buf.getvalue()).decode()

    print(prefetch.remote())  # downloads on CPU, so the GPUs never wait on a download
    print(prefetch_ltx.remote())
    url = "https://huggingface.co/datasets/a-r-r-o-w/tiny-meme-dataset-captioned/resolve/main/images/8.png"
    person = Image.open(io.BytesIO(urllib.request.urlopen(url, timeout=60).read())).convert("RGB")
    w, h = SIZES["9:16"]
    t = time.time()
    product = ImageEditor().edit.remote(
        [_png(Image.new("RGB", (768, 768), "white"))],
        "Turn this blank image into a clean e-commerce product photo of a matte lavender insulated "
        "tumbler with a silver lid, a handle and a white straw, standing on a plain white background.",
        "", 0.0, 768, 768)
    print(f"RESULT product photo {time.time() - t:.0f}s (includes model load)")
    print("IMG product " + b64(product))
    t = time.time()
    photo = ImageEditor().edit.remote(
        [_png(person), product],
        _two_image_instruction("A casual iPhone photo at home in a bright kitchen, soft window daylight, the person "
                               "holding the tumbler up beside their face with an excited smile, framed from the "
                               "waist up so the face is large and clear."), "", 0.0, w, h)
    print(f"RESULT person photo {time.time() - t:.0f}s (warm)")
    print("IMG photo " + b64(photo))
    prompt = _voice_prompt(
        "Medium close-up, vertical iPhone video on a tripod, of a young woman in her bright kitchen, soft window "
        "daylight. She leans toward the camera with wide eyes and an excited smile, lifts the lavender tumbler "
        "up beside her face toward the lens and talks with her other hand moving. Static camera, her face and "
        "the tumbler in sharp focus, realistic skin texture, authentic TikTok UGC look.",
        "Okay, I've been using this tumbler every day and it keeps my water cold all day.", "af_heart")
    runs = [("one-pass", False, (704, 1280), "", 1.0),
            ("two-stage", True, (704, 1280), "", 1.0),
            ("two-stage-again", True, (704, 1280), "", 1.0)]
    vv = VoiceVideo()
    for name, two, size, negative, guidance in runs:
        t = time.time()
        try:
            clip = vv.render.remote(prompt, w, h, photo, two, size, negative, guidance)
        except Exception as e:  # noqa: BLE001
            print(f"RESULT {name} FAILED after {time.time() - t:.0f}s: {e!r}")
            continue
        info = _sheet.remote(clip)
        print(f"RESULT {name}: {time.time() - t:.0f}s, {info['size']}, {info['duration']:.2f}s, "
              f"mean {info['mean_db']} dB, {len(clip) // 1024} KB")
        for kind in ("sheet", "crop"):
            data = info[f"{kind}_b64"]
            for i in range(0, len(data), 3000):
                print(f"IMG {name.replace(' ', '_')}-{kind} {i // 3000} {data[i:i + 3000]}", flush=True)


VOICE_IDS = ["af_heart", "af_bella", "am_michael", "am_fenrir", "bf_emma", "bm_george"]
SAMPLE_LINE = "Hi! This is the voice I'd use for your video. Let me show you why you'll love this."


@app.function(image=talk_image, volumes={MODELS_DIR: models}, secrets=secrets, timeout=900)
def voice_samples() -> list[str]:
    """Render a short preview of each voice (CPU) into the public voice-samples bucket."""
    import subprocess, tempfile, urllib.request
    import numpy as np, soundfile as sf
    from kokoro import KPipeline

    pipes = {}
    base, key = os.environ["SUPABASE_URL"].rstrip("/"), os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    done = []
    for v in VOICE_IDS:
        try:  # already rendered? (runs after every deploy, so skip the ones that exist)
            urllib.request.urlopen(f"{base}/storage/v1/object/public/voice-samples/{v}.mp3", timeout=20).read(1)
            done.append(f"{v}: exists")
            continue
        except Exception:
            pass
        if v[0] not in pipes:
            pipes[v[0]] = KPipeline(lang_code=v[0])
        audio = np.concatenate([np.asarray(a, dtype=np.float32) for _, _, a in pipes[v[0]](SAMPLE_LINE, voice=v)])
        with tempfile.TemporaryDirectory() as d:
            sf.write(f"{d}/v.wav", audio, 24000)
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", f"{d}/v.wav", "-b:a", "64k", f"{d}/v.mp3"], check=True)
            data = open(f"{d}/v.mp3", "rb").read()
        req = urllib.request.Request(f"{base}/storage/v1/object/voice-samples/{v}.mp3", data=data, method="POST",
                                     headers={"Authorization": f"Bearer {key}", "apikey": key,
                                              "Content-Type": "audio/mpeg", "x-upsert": "true"})
        urllib.request.urlopen(req, timeout=60).read()
        done.append(f"{v}: {len(audio) / 24000:.1f}s")
    models.commit()
    return done


@app.local_entrypoint()
def make_voice_samples():
    """`modal run worker/modal_app.py::make_voice_samples`"""
    print(voice_samples.remote())


@app.local_entrypoint()
def talk_smoke():
    """Self-test: voice + lip-sync on LatentSync's own demo clip. `modal run worker/modal_app.py::talk_smoke`"""
    print(Talker().selftest.remote())


# --------------------------------------------------------------------------- motion control
# Like Kling's Motion Control: a character photo copies the moves (body, hands and face) of a motion
# video. Wan2.2-Animate-14B (Alibaba, Apache 2.0) runs on our own GPU. Its preprocessing (person
# detector + whole-body pose, from the official Wan2.2 repo) turns the motion video into a pose video
# and a face video; the model then animates the photo to follow them.
WAN_ANIMATE_ID = "Wan-AI/Wan2.2-Animate-14B-Diffusers"
WAN_ANIMATE_PRE = "Wan-AI/Wan2.2-Animate-14B"  # holds process_checkpoint/{det,pose2d}
WAN_DIR = "/opt/Wan2.2"
WAN_COMMIT = "1ea34ff48f87168174e12956e200b1d908b1c5ff"
MOTION_STEPS = int(os.environ.get("MOTION_STEPS", "20"))
MOTION_FPS = 30  # the rate Wan-Animate was trained on
MOTION_MAX_SECONDS = 10
MOTION_AREA = {"fast": 832 * 480, "hd": 1280 * 720}
motion_image = (
    edit_image.apt_install("git", "libgl1", "libglib2.0-0")
    .pip_install("opencv-python-headless", "onnxruntime-gpu==1.22.0", "decord==0.6.0", "matplotlib", "loguru", "ftfy")
    .run_commands(f"git clone https://github.com/Wan-Video/Wan2.2 {WAN_DIR} && cd {WAN_DIR} && git checkout {WAN_COMMIT}")
)


# Ready-made motions (ids match src/lib/motion-presets.ts). One person, whole body and face in view,
# fixed phone camera, so the pose and face trackers can read every move.
_MP = ("A young woman in a fitted top and jeans stands in a bright, tidy apartment living room, filmed "
       "head to knees by a phone on a tripod at chest height, facing the camera. ")
MOTION_PRESETS = {
    "excited": _MP + "She gasps with joy, presses both hands to her cheeks, bounces on her toes and grins big.",
    "shocked": _MP + "She freezes, eyes go wide, covers her mouth with one hand in shock, then slowly lowers it.",
    "laughing": _MP + "She bursts out laughing, leans back, then bends forward with a hand on her stomach.",
    "love": _MP + "She smiles softly, puts both hands over her heart and sways side to side, dreamy and happy.",
    "thinking": _MP + "She taps her chin with one finger, looks up and to the side thinking, then nods slowly.",
    "convinced": _MP + "She raises one eyebrow and crosses her arms, skeptical, then her face lights up and she points at the camera.",
    "sadhappy": _MP + "She frowns and drops her shoulders, sad, then breaks into a wide smile and lifts her arms.",
    "holdup": _MP + "She raises her right hand beside her face as if holding a small bottle, smiles and points at it with her left hand.",
    "pointdown": _MP + "She smiles at the camera and points down with both index fingers twice, nodding, like saying the link is below.",
    "talking": _MP + "She talks to the camera with lively hand gestures, open palms, counting on her fingers, nodding along.",
    "thumbsup": _MP + "She nods with a confident smile and gives a big thumbs up with both hands toward the camera.",
    "mirrorwalk": _MP + "She walks slowly toward the camera like walking up to a mirror, glancing down at her outfit, then back up.",
    "outfitspin": _MP + "She does one slow full turn to show her outfit, then poses with a hand on her hip.",
    "hairflip": _MP + "She runs a hand through her long hair, flips it over one shoulder and gives a confident look.",
    "poses": _MP + "She strikes three model poses: hand on hip, a side angle look, then both hands in her hair.",
    "groove": _MP + "She does a simple happy groove: bouncing to the beat, rolling her shoulders, stepping side to side.",
    "armwave": _MP + "She dances with smooth arm waves over her head and a little hip sway, smiling.",
    "bounce": _MP + "She bounces happily to music, claps her hands twice, and does a small twirl.",
}


def _probe(path: str) -> dict:
    import json as _json
    import subprocess

    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration",
                          "-of", "json", path], capture_output=True, text=True).stdout
    info = _json.loads(out or "{}")
    v = next((x for x in info.get("streams", []) if x.get("codec_type") == "video"), {})
    return {"w": int(v.get("width") or 0), "h": int(v.get("height") or 0),
            "dur": float((info.get("format") or {}).get("duration") or 0),
            "audio": any(x.get("codec_type") == "audio" for x in info.get("streams", []))}


@app.cls(gpu=["H100", "A100-80GB"], image=motion_image, volumes={MODELS_DIR: models}, secrets=secrets,
         timeout=VIDEO_TIMEOUT, scaledown_window=10, memory=65536)
class MotionVideo:
    @modal.enter()
    def load(self):
        import sys

        import torch
        from diffusers import WanAnimatePipeline
        from huggingface_hub import snapshot_download

        sys.path.insert(0, f"{WAN_DIR}/wan/modules/animate/preprocess")
        pre = snapshot_download(WAN_ANIMATE_PRE, allow_patterns=["process_checkpoint/det/*", "process_checkpoint/pose2d/*"])
        import onnxruntime

        try:
            onnxruntime.preload_dlls()  # use the CUDA/cuDNN libraries that came with torch
        except Exception as e:  # noqa: BLE001
            print(f"onnxruntime preload: {e!r}", flush=True)
        from pose2d import Pose2d

        self.pose2d = Pose2d(checkpoint=f"{pre}/process_checkpoint/pose2d/vitpose_h_wholebody.onnx",
                             detector_checkpoint=f"{pre}/process_checkpoint/det/yolov10m.onnx")
        self.pipe = WanAnimatePipeline.from_pretrained(WAN_ANIMATE_ID, torch_dtype=torch.bfloat16)
        self.pipe.to("cuda")
        models.commit()

    def _prepare(self, video_path: str, photo, area: int, match: str, seconds: float = MOTION_MAX_SECONDS):
        """Motion video -> (pose frames, face frames, character photo, w, h), the official way (no retarget)."""
        import cv2
        import numpy as np
        from decord import VideoReader
        from PIL import Image
        from human_visualization import draw_aapose_by_meta_new
        from pose2d_utils import AAPoseMeta
        from utils import get_face_bboxes, get_frame_indices, padding_resize, resize_by_area

        vr = VideoReader(video_path)
        fps = vr.get_avg_fps() or MOTION_FPS
        n = min(len(vr), int(min(seconds, MOTION_MAX_SECONDS) * fps))
        idxs = get_frame_indices(n, fps, max(1, int(n / fps * MOTION_FPS)), MOTION_FPS)
        idxs = [min(i, len(vr) - 1) for i in idxs]
        frames = vr.get_batch(idxs).asnumpy()
        ref = resize_by_area(np.array(photo.convert("RGB")), area, divisor=16)
        if match == "video":  # the clip takes the motion video's shape; the photo is fitted into it
            vid = resize_by_area(frames[0], area, divisor=16)
            h, w = vid.shape[:2]
            ref = padding_resize(ref, h, w)
        h, w = ref.shape[:2]
        metas = self.pose2d(frames)
        faces, poses = [], []
        for i, meta in enumerate(metas):
            x1, x2, y1, y2 = get_face_bboxes(meta["keypoints_face"][:, :2], scale=1.3, image_shape=frames[0].shape[:2])
            faces.append(Image.fromarray(cv2.resize(frames[i][y1:y2, x1:x2], (512, 512))))
            canvas = draw_aapose_by_meta_new(np.zeros_like(frames[0]), AAPoseMeta.from_humanapi_meta(meta))
            poses.append(Image.fromarray(padding_resize(canvas, h, w)))
        return poses, faces, Image.fromarray(ref), w, h

    @modal.method()
    def animate(self, video: bytes, photo_bytes: bytes, prompt: str, quality: str, match: str,
                job_id: str = "", t0: float = 0.0, seconds: float = MOTION_MAX_SECONDS) -> bytes:
        import io
        import tempfile

        from diffusers.utils import export_to_video
        from PIL import Image

        sb = _sb() if job_id else None
        with tempfile.TemporaryDirectory() as d:
            open(f"{d}/motion.mp4", "wb").write(video)
            if sb:
                _stage(sb, job_id, "reading the moves", t0)
            poses, faces, ref, w, h = self._prepare(f"{d}/motion.mp4", Image.open(io.BytesIO(photo_bytes)),
                                                    MOTION_AREA.get(quality, MOTION_AREA["fast"]), match, seconds)
            print(f"motion: {len(poses)} frames at {w}x{h}, {MOTION_STEPS} steps", flush=True)
            segs = max(1, -(-(len(poses) - 1) // 76))

            done = [0]  # the pipeline restarts its step count for each ~2.5 s segment

            def step(pipe, i, t, kw):
                done[0] += 1
                if sb and done[0] % 5 == 0:
                    _stage(sb, job_id, f"animating ({round(100 * done[0] / (MOTION_STEPS * segs))}%)", t0)
                return kw

            frames = self.pipe(
                image=ref, pose_video=poses, face_video=faces,
                prompt=prompt or "A person moving naturally, realistic, sharp, natural light.",
                negative_prompt="blurry, distorted face, extra fingers, deformed hands, low quality, watermark, text",
                height=h, width=w, segment_frame_length=77, num_inference_steps=MOTION_STEPS,
                mode="animate", guidance_scale=1.0, callback_on_step_end=step,
            ).frames[0]
            export_to_video(frames, f"{d}/out.mp4", fps=MOTION_FPS)
            return open(f"{d}/out.mp4", "rb").read()


RECREATE_PROMPT = (
    "Regenerate and recreate Image 1 with the person from Image 2. Not a face swap: the person's face and body "
    "are accurately and realistically integrated into the scene with consistent lighting, realistic shadows, "
    "colors, skin tone and seamless scene integration. Face: match the person in Image 2 1:1, including bone "
    "structure, eyes, nose, lips, skin tone, makeup, freckles, hair color and hair style. Outfit: the clothes "
    "the person wears in Image 2, replicated 1:1 in fit, color, design and material. Background: Image 1, "
    "altered only if needed to fit the person in. Pose and position: the same pose as Image 1. Camera angle, "
    "perspective and framing: the same as Image 1. No background blur, no text overlay, candid, shot on an "
    "iPhone 15 Pro Max, realistic consistent lighting, ultra realistic."
)


def _first_frame(video: bytes, d: str, long_side: int = 1024) -> tuple[bytes, int, int]:
    """The motion video's first frame as PNG, sized for the photo model (long side ~1024, multiples of 16)."""
    import subprocess

    open(f"{d}/m.mp4", "wb").write(video)
    info = _probe(f"{d}/m.mp4")
    k = long_side / max(info["w"], info["h"], 1)
    w, h = max(16, int(info["w"] * k) // 16 * 16), max(16, int(info["h"] * k) // 16 * 16)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", f"{d}/m.mp4", "-frames:v", "1",
                    "-vf", f"scale={w}:{h}:flags=lanczos", f"{d}/f.png"], check=True)
    return open(f"{d}/f.png", "rb").read(), w, h


def _finish_motion(clip: bytes, motion: bytes, audio: bool, d: str) -> bytes:
    """1080p (lanczos + light sharpen) and, if asked, the motion video's own sound."""
    import subprocess

    open(f"{d}/clip.mp4", "wb").write(clip)
    open(f"{d}/motion.mp4", "wb").write(motion)
    info = _probe(f"{d}/clip.mp4")
    short = min(info["w"], info["h"]) or 1080
    k = 1080 / short
    w, h = int(info["w"] * k) // 2 * 2, int(info["h"] * k) // 2 * 2
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", f"{d}/clip.mp4"]
    keep = audio and _probe(f"{d}/motion.mp4")["audio"]
    if keep:
        cmd += ["-i", f"{d}/motion.mp4", "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "160k", "-shortest"]
    cmd += ["-vf", f"scale={w}:{h}:flags=lanczos,unsharp=5:5:0.6", "-c:v", "libx264", "-preset", "medium",
            "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", f"{d}/final.mp4"]
    subprocess.run(cmd, check=True)
    return open(f"{d}/final.mp4", "rb").read()


# --------------------------------------------------------------------------- UGC Studio
# A step-by-step flow: make a few photo options of the avatar wearing or holding the product in a
# scene, the user picks one, then that photo is animated into one short silent clip with text on it.
STUDIO_SECONDS = (5, 8, 10)


@app.function(image=gpu_image, secrets=secrets, timeout=1800)
def make_photos(job_id: str):
    """Studio step 1, job input {product_path, avatar_path, prompt, count}. Saves each photo as an
    "image" asset of the project and lists them in the job output as they come in."""
    sb = _sb()
    job = sb.table("generation_jobs").select("*").eq("id", job_id).single().execute().data
    inp, t0, project_id = job.get("input") or {}, time.time(), job["project_id"]
    if not _claim(sb, job_id):
        return
    try:
        w, h = SIZES["9:16"]
        if inp.get("product_path"):
            pngs, instruction = _photo_request(sb, inp["product_path"], inp.get("avatar_path"), inp.get("prompt") or "", w, h,
                                              wear=bool(inp.get("wear")))
        else:  # avatar only: put the person in the scene
            from PIL import Image
            face = Image.open(io.BytesIO(sb.storage.from_("media").download(inp["avatar_path"]))).convert("RGB")
            pngs = [_png(face)]
            instruction = ("Make one photorealistic photo of this exact person (same face, hair, skin tone and body). "
                           + (inp.get("prompt") or ""))
        n = max(1, min(4, int(inp.get("count") or 4)))
        photos = []
        for i in range(n):
            sb.table("generation_jobs").update({"output": {"stage": f"making photo {i + 1} of {n}", "photos": photos,
                                                           "seconds": round(time.time() - t0)}}).eq("id", job_id).execute()
            # Back-to-back calls reuse the warm GPU, so only the first photo pays for loading the model.
            png = ImageEditor().edit.remote(pngs, instruction, "", 0.0, w, h, seed=i)
            path = f"{job['owner_id']}/{project_id}/generated/{job_id}-photo{i + 1}.png"
            sb.storage.from_("media").upload(path, png, {"content-type": "image/png", "upsert": "true"})
            asset = sb.table("assets").insert({
                "owner_id": job["owner_id"], "project_id": project_id, "kind": "image", "storage_path": path,
                "file_name": f"Photo {i + 1}.png", "mime_type": "image/png", "size_bytes": len(png),
            }).execute().data[0]
            photos.append({"asset_id": asset["id"], "storage_path": path})
        _finish(sb, job_id, output={"photos": photos}, gpu_seconds=round(time.time() - t0, 1))
        sb.table("projects").update({"status": "draft"}).eq("id", project_id).execute()
    except Exception as e:  # noqa: BLE001
        print(f"photos failed: {e!r}", flush=True)
        _finish(sb, job_id, error=e, gpu_seconds=round(time.time() - t0, 1))
        sb.table("projects").update({"status": "failed"}).eq("id", project_id).execute()


# --------------------------------------------------------------------------- Muse Video 2 (Meta)
# A second video maker for Studio clips: Meta's hosted Muse Video 2 model (https://dev.meta.ai/docs/muse-video).
# It costs MUSE_PRICE per second of video (paid to Meta), so a monthly spending limit is checked before every
# clip. The API key lives only in the Modal secret (META_API_KEY), never in the web app or the repo.
MUSE_URL = "https://api.meta.ai/v1"
MUSE_MODEL = "muse-video-2.0"
MUSE_PRICE = 0.08  # dollars per second of 720p output (dev.meta.ai pricing page, 2026-12-30)
MUSE_LIMIT = float(os.environ.get("MUSE_MONTHLY_LIMIT", "10"))  # dollars per calendar month (UTC)


def _muse_spent(sb, owner_id: str) -> float:
    """Dollars of Muse video sent to Meta this month: every clip job marked muse_charged (kept even if it
    later failed, because Meta may bill a blocked or failed video)."""
    import datetime

    start = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-01T00:00:00+00:00")
    rows = (sb.table("generation_jobs").select("input").eq("owner_id", owner_id).eq("job_type", "clip")
            .gte("created_at", start).execute().data or [])
    return round(sum(float((r.get("input") or {}).get("muse_charged") or 0) for r in rows), 2)


def _muse_prompt(inp: dict, has_product: bool) -> str:
    wear = inp.get("wear") is not False
    parts = ["@Image1 is the first frame of the video. Keep this exact person (same face, hair, skin tone and body), "
             "the same outfit, the same room and the same framing for the whole clip. Vertical phone video, "
             "candid and believable, like a real TikTok try-on."]
    if has_product:
        parts.append(
            ("@Image2 is the real product she is wearing. Match its cut, fit, fabric, color and details exactly: "
             "keep the same loose or wide shape, and add no pockets, logos, seams or details that are not in @Image2. "
             "She keeps facing the camera the whole time and never turns around or shows her back."
             if wear else
             "@Image2 is the real product she holds. Keep it exactly like @Image2, front facing the camera, held "
             "whole in her hands the whole time."))
    fit = (inp.get("fit") or "").strip()
    if fit:
        parts.append(f"The outfit fits like this: {fit}.")
    parts.append((inp.get("prompt") or "").strip())
    speech = (inp.get("speech") or "").strip().replace('"', "'")
    if speech:
        parts.append(f'She talks to the camera the whole time in a bright, natural, friendly young American voice, '
                     f'lips matching every word, and says: "{speech}"')
    else:
        parts.append("She does not speak. Natural room sound only, no music.")
    return " ".join(p for p in parts if p)[:4000]


def _muse_clip(sb, job: dict, png: bytes, seconds: int, t0: float) -> bytes:
    """Make one Studio clip with Muse Video 2 from the picked photo (plus the product photo, so the outfit
    keeps its real shape). Returns the mp4 with Muse's own sound."""
    import base64

    import httpx

    key = os.environ.get("META_API_KEY", "").strip()
    if not key:
        raise RuntimeError("Muse 2 isn't connected yet: add META_API_KEY to the Modal secret viralking-secrets.")
    inp, owner_id, cost = job.get("input") or {}, job["owner_id"], round(seconds * MUSE_PRICE, 2)
    spent = _muse_spent(sb, owner_id)
    if spent + cost > MUSE_LIMIT + 1e-9:
        raise RuntimeError(f"Muse 2 monthly spending limit reached (${spent:.2f} of ${MUSE_LIMIT:.2f} used, this clip "
                           f"is ${cost:.2f}). Raise MUSE_MONTHLY_LIMIT in the Modal secret to go on.")
    images = [{"image_url": "data:image/png;base64," + base64.b64encode(png).decode()}]
    product_path = None
    photo_job = (sb.table("generation_jobs").select("input").eq("project_id", job["project_id"]).eq("job_type", "photo")
                 .order("created_at", desc=True).limit(1).execute().data or [])
    if photo_job:
        product_path = (photo_job[0].get("input") or {}).get("product_path")
        inp = {**inp, "wear": (photo_job[0].get("input") or {}).get("wear", True)}
    if product_path:
        raw = sb.storage.from_("media").download(product_path)
        mime = "image/jpeg" if raw[:3] == b"\xff\xd8\xff" else "image/webp" if raw[8:12] == b"WEBP" else "image/png"
        images.append({"image_url": f"data:{mime};base64," + base64.b64encode(raw).decode()})
    body = {"model": MUSE_MODEL, "prompt": _muse_prompt(inp, bool(product_path)), "reference_images": images,
            "duration": seconds, "ratio": "9:16", "resolution": "720p", "safety_identifier": owner_id[:64]}
    headers = {"authorization": f"Bearer {key}", "content-type": "application/json"}
    with httpx.Client(timeout=120) as http:
        for attempt in range(4):  # 429 = Meta's rate limit (20 a minute): wait and try again
            r = http.post(f"{MUSE_URL}/videos", json=body, headers=headers)
            if r.status_code != 429:
                break
            time.sleep(15 * (attempt + 1))
        if r.status_code >= 400:
            try:
                err = r.json().get("error") or {}
            except Exception:  # noqa: BLE001
                err = {}
            if err.get("code") == "content_policy_violation":
                raise RuntimeError("Muse refused one of the photos (content rules). Try another photo.")
            raise RuntimeError(f"Muse refused the clip ({r.status_code}): {err.get('message') or r.text[:300]}")
        video = r.json()
        # Sent to Meta, so count it toward the limit from now on, whatever happens next.
        sb.table("generation_jobs").update({"input": {**(job.get("input") or {}), "muse_charged": cost,
                                                      "muse_video_id": video.get("id")}}).eq("id", job["id"]).execute()
        _stage(sb, job["id"], "Muse 2 is filming", t0)
        deadline = time.time() + 20 * 60
        while video.get("status") in ("queued", "in_progress"):
            if time.time() > deadline:
                raise RuntimeError("Muse took longer than 20 minutes. Try again in a few minutes.")
            time.sleep(15)
            g = http.get(f"{MUSE_URL}/videos/{video['id']}", headers=headers)
            if g.status_code == 429:
                continue
            g.raise_for_status()
            video = g.json()
        if video.get("status") != "completed":
            err = video.get("error") or {}
            if err.get("code") == "service_overloaded":
                raise RuntimeError("Muse is busy right now. Wait a few minutes, then try again.")
            reasons = ", ".join(err.get("block_reasons") or [])
            raise RuntimeError(f"Muse could not make the clip: {err.get('message') or video.get('status')}"
                               + (f" ({reasons})" if reasons else ""))
        _stage(sb, job["id"], "saving the Muse clip", t0)
        mp4 = http.get(f"{MUSE_URL}/videos/{video['id']}/content", headers=headers, follow_redirects=True, timeout=300)
        mp4.raise_for_status()
        return mp4.content


@app.function(image=gpu_image, secrets=secrets, timeout=VIDEO_TIMEOUT)
def make_clip(job_id: str):
    """Studio step 2, job input {image_path, prompt, seconds, resolution, caption_title, caption_sub}.
    Animates the picked photo into one silent clip and saves it as the project's full video."""
    sb = _sb()
    job = sb.table("generation_jobs").select("*").eq("id", job_id).single().execute().data
    inp, t0, project_id = job.get("input") or {}, time.time(), job["project_id"]
    if not _claim(sb, job_id):
        return
    try:
        _stage(sb, job_id, "animating the photo", t0)
        png = sb.storage.from_("media").download(inp["image_path"])
        w, h = SIZES["9:16"]
        seconds = int(inp.get("seconds") or 5)
        seconds = seconds if seconds in STUDIO_SECONDS else 5
        if inp.get("engine") == "muse":  # Meta's Muse Video 2 (paid per second, keeps its own voice and sound)
            data = _muse_clip(sb, job, png, seconds, t0)
        else:
            clip = VoiceVideo().render.remote(_silent_prompt(inp.get("prompt") or ""), w, h, png,
                                              num_frames=seconds * FPS + 1)
            data = _strip_audio(clip)
        _stage(sb, job_id, "adding the text", t0)
        fw, fh = FULL_SIZES["9:16"]
        k = UPSCALE.get(inp.get("resolution") or "", 1.0)
        fw, fh = int(round(fw * k / 2)) * 2, int(round(fh * k / 2)) * 2
        data = _join_clips([data], fw, fh)
        if (inp.get("caption_title") or "").strip():
            try:
                data = _burn_caption(data, inp["caption_title"], inp.get("caption_sub") or "", fw, fh)
            except Exception as ce:  # noqa: BLE001
                print(f"on-screen text failed, keeping the video without it: {ce!r}", flush=True)
        path = f"{job['owner_id']}/{project_id}/generated/{job_id}-full.mp4"
        sb.storage.from_("media").upload(path, data, {"content-type": "video/mp4", "upsert": "true"})
        row = {"owner_id": job["owner_id"], "project_id": project_id, "storage_path": path,
               "mime_type": "video/mp4", "size_bytes": len(data)}
        # One asset row per file: storage_path is unique, so the clip is saved once, as the export.
        asset = sb.table("assets").insert({**row, "kind": "export", "file_name": "Full video.mp4"}).execute().data[0]
        _finish(sb, job_id, output={"asset_id": asset["id"], "storage_path": path}, gpu_seconds=round(time.time() - t0, 1))
        sb.table("projects").update({"status": "ready"}).eq("id", project_id).execute()
    except Exception as e:  # noqa: BLE001
        print(f"clip failed: {e!r}", flush=True)
        _finish(sb, job_id, error=e, gpu_seconds=round(time.time() - t0, 1))
        sb.table("projects").update({"status": "failed"}).eq("id", project_id).execute()


@app.function(image=gpu_image, secrets=secrets, cpu=2, memory=4096, timeout=VIDEO_TIMEOUT)
def make_motion(job_id: str):
    """Motion control job: input {motion_path, photo_path, prompt, quality, match, audio}."""
    import tempfile

    sb = _sb()
    job = sb.table("generation_jobs").select("*").eq("id", job_id).single().execute().data
    inp = job.get("input") or {}
    t0 = time.time()
    project_id = job["project_id"]
    try:
        sb.table("generation_jobs").update({"status": "running"}).eq("id", job_id).execute()
        project = sb.table("projects").select("*").eq("id", project_id).single().execute().data
        mp = inp["motion_path"]
        motion = (sb.storage.from_("motion-presets").download(mp.split(":", 1)[1] + ".mp4")
                  if mp.startswith("preset:") else sb.storage.from_("media").download(mp))
        photo = sb.storage.from_("media").download(inp["photo_path"])
        match = inp.get("match") or "video"
        if inp.get("recreate"):
            # Like the Kling workflow: first put the character into the motion video's first frame
            # (same pose, framing and background), so the moves line up with the photo.
            try:
                with tempfile.TemporaryDirectory() as d:
                    frame, fw, fh = _first_frame(motion, d)
                photo = ImageEditor().edit.remote([frame, photo], RECREATE_PROMPT, job_id, t0, fw, fh)
                path = f"{project['owner_id']}/{project_id}/generated/{job_id}-character.png"
                sb.storage.from_("media").upload(path, photo, {"content-type": "image/png", "upsert": "true"})
                match = "video"
            except Exception as e:  # noqa: BLE001
                print(f"recreate failed, using the photo as is: {e!r}", flush=True)
        clip = MotionVideo().animate.remote(motion, photo, inp.get("prompt") or "", inp.get("quality") or "fast",
                                            match, job_id, t0, float(inp.get("seconds") or MOTION_MAX_SECONDS))
        with tempfile.TemporaryDirectory() as d:
            data = _finish_motion(clip, motion, bool(inp.get("audio", True)), d)
        path = f"{project['owner_id']}/{project_id}/generated/{job_id}-motion.mp4"
        sb.storage.from_("media").upload(path, data, {"content-type": "video/mp4", "upsert": "true"})
        sb.table("assets").insert({
            "owner_id": project["owner_id"], "project_id": project_id, "kind": "generated_clip",
            "storage_path": path, "file_name": "Motion control.mp4", "mime_type": "video/mp4",
            "size_bytes": len(data),
        }).execute()
        _finish(sb, job_id, output={"storage_path": path}, gpu_seconds=round(time.time() - t0, 1))
        sb.table("projects").update({"status": "ready"}).eq("id", project_id).execute()
    except Exception as e:  # noqa: BLE001
        print(f"motion failed: {e!r}", flush=True)
        _finish(sb, job_id, error=e, gpu_seconds=round(time.time() - t0, 1))
        sb.table("projects").update({"status": "failed"}).eq("id", project_id).execute()


@app.function(image=gpu_image, secrets=secrets, timeout=7200)
def motion_presets(only: str = "") -> list[str]:
    """Render each ready-made motion once into the public motion-presets bucket (skips ones that exist).
    The first ("excited") is made from text with Wan; the rest start from its first frame and are made
    by the fast LTX model (~80 s each), so the whole library shows the same person and room."""
    import subprocess
    import tempfile
    import urllib.request

    sb = _sb()
    base = os.environ["SUPABASE_URL"].rstrip("/")
    w, h = SIZES["9:16"]

    def exists(pid):
        try:
            urllib.request.urlopen(f"{base}/storage/v1/object/public/motion-presets/{pid}.mp4", timeout=20).read(1)
            return True
        except Exception:
            return False

    if not exists("excited"):
        clip = VideoGenerator().animate.remote(MOTION_PRESETS["excited"], w, h, None, time.time())
        sb.storage.from_("motion-presets").upload("excited.mp4", clip, {"content-type": "video/mp4", "upsert": "true"})
    first = sb.storage.from_("motion-presets").download("excited.mp4")
    with tempfile.TemporaryDirectory() as d:
        open(f"{d}/e.mp4", "wb").write(first)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", f"{d}/e.mp4", "-frames:v", "1", f"{d}/f.png"], check=True)
        start = open(f"{d}/f.png", "rb").read()
    done = []
    for pid, prompt in MOTION_PRESETS.items():
        if (only and pid not in only.split(",")) or exists(pid):
            continue
        t = time.time()
        try:
            clip = _strip_audio(VoiceVideo().render.remote(_silent_prompt(prompt), w, h, start))
            sb.storage.from_("motion-presets").upload(f"{pid}.mp4", clip, {"content-type": "video/mp4", "upsert": "true"})
            done.append(f"{pid}: {time.time() - t:.0f}s, {len(clip) // 1024} KB")
        except Exception as e:  # noqa: BLE001
            done.append(f"{pid}: FAILED {e!r}"[:300])
        print(done[-1], flush=True)
    return done


@app.local_entrypoint()
def make_motion_presets(only: str = ""):
    """`modal run worker/modal_app.py::make_motion_presets` (optionally --only excited,shocked)"""
    print("\n".join(motion_presets.remote(only)))


@app.local_entrypoint()
def motion_job(job_id: str):
    """Run one motion job by id: `modal run worker/modal_app.py::motion_job --job-id X`"""
    make_motion.remote(job_id)


# --------------------------------------------------------------------------- web entry point


@app.function(image=gpu_image, secrets=secrets, cpu=4, memory=8192, timeout=1800)
def render_edit(job_id: str):
    """Render the editor's timeline into a new "Edited video" on the project page."""
    sb = _sb()
    job = sb.table("generation_jobs").select("*").eq("id", job_id).single().execute().data
    inp = job.get("input") or {}
    t0 = time.time()
    try:
        sb.table("generation_jobs").update({"status": "running"}).eq("id", job_id).execute()
        project = sb.table("projects").select("*").eq("id", job["project_id"]).single().execute().data
        w, h = FULL_SIZES.get(project.get("aspect_ratio") or "9:16", FULL_SIZES["9:16"])
        clips = [(sb.storage.from_("media").download(it["path"]), it) for it in inp["items"]]
        data = _render_edit(clips, w, h)
        path = f"{project['owner_id']}/{project['id']}/generated/{job_id}-edit.mp4"
        sb.storage.from_("media").upload(path, data, {"content-type": "video/mp4", "upsert": "true"})
        sb.table("assets").insert({
            "owner_id": project["owner_id"], "project_id": project["id"], "kind": "export",
            "storage_path": path, "file_name": "Edited video.mp4", "mime_type": "video/mp4",
            "size_bytes": len(data),
        }).execute()
        _finish(sb, job_id, output={"storage_path": path}, gpu_seconds=round(time.time() - t0, 1))
    except Exception as e:  # noqa: BLE001
        print(f"edit render failed: {e!r}", flush=True)
        sb.table("generation_jobs").update({"status": "failed", "error": str(e)[:500]}).eq("id", job_id).execute()


@app.function(image=web_image, secrets=secrets)
@modal.fastapi_endpoint(method="POST")
async def edit(request: Request):
    """The editor's Export button: {"project_id", "owner_id", "items": [{path, in, out, volume, effect,
    zoom, text, speed, color, flip, pan, fades, audioFx, transition}]}. The web app has already checked the signed-in user owns the project.
    Auth: the signed-in person's Supabase token (see _caller)."""
    uid = _caller(request)
    body = await request.json()
    project_id, owner_id = str(body.get("project_id", "")), _owner(body.get("owner_id"), uid)
    items = body.get("items") or []
    if not (0 < len(items) <= 60):
        raise HTTPException(status_code=400, detail="add 1-60 clips to the timeline")
    sb = _sb()
    project = sb.table("projects").select("id, owner_id").eq("id", project_id).maybe_single().execute()
    if not project or not project.data or project.data["owner_id"] != owner_id:
        raise HTTPException(status_code=404, detail="project not found")
    clean = []
    for it in items:
        path = str(it.get("path", ""))
        if not path.startswith(f"{owner_id}/") or ".." in path:  # only the owner's own files
            raise HTTPException(status_code=400, detail="bad clip")
        clean.append({"path": path, "in": float(it.get("in") or 0), "out": float(it.get("out") or 0),
                      "volume": float(it["volume"]) if it.get("volume") is not None else 1.0,
                      "effect": str(it.get("effect") or "")[:20], "zoom": float(it.get("zoom") or 1),
                      "text": str(it.get("text") or "")[:60],
                      **{k: float(it[k]) for k in ("speed", "brightness", "contrast", "saturation", "panX", "panY",
                                                   "fadeIn", "fadeOut", "audioFadeIn", "audioFadeOut", "transitionDur") if _is_num(it.get(k))},
                      "flip": bool(it.get("flip")),
                      "audioFx": str(it.get("audioFx") or "")[:20],
                      "effects": [str(x)[:20] for x in (it.get("effects") or [])][:4]
                      if isinstance(it.get("effects"), list) else [],
                      "audioFxs": [str(x)[:20] for x in (it.get("audioFxs") or [])][:4]
                      if isinstance(it.get("audioFxs"), list) else [],
                      "transition": str(it.get("transition") or "")[:20]})
    job = sb.table("generation_jobs").insert({
        "owner_id": owner_id, "project_id": project_id, "job_type": "render", "status": "queued",
        "input": {"items": clean},
    }).execute().data[0]
    render_edit.spawn(job["id"])
    return {"ok": True, "job_id": job["id"]}


@app.function(image=web_image, secrets=secrets)
@modal.fastapi_endpoint(method="POST")
async def motion(request: Request):
    """The Create box's Motion control: {"project_id", "owner_id", "motion_path", "photo_path", "prompt",
    "quality": fast|hd, "match": video|image, "audio"}. The web app has checked the user owns the project
    and both files. Auth: the signed-in person's Supabase token (see _caller)."""
    uid = _caller(request)
    body = await request.json()
    project_id, owner_id = str(body.get("project_id", "")), _owner(body.get("owner_id"), uid)
    paths = [str(body.get("motion_path", "")), str(body.get("photo_path", ""))]
    ok_motion = paths[0].startswith("preset:") and paths[0].split(":", 1)[1] in MOTION_PRESETS
    if not ok_motion and (not paths[0].startswith(f"{owner_id}/") or ".." in paths[0]):  # only the owner's own files
        raise HTTPException(status_code=400, detail="bad file")
    if not paths[1].startswith(f"{owner_id}/") or ".." in paths[1]:
        raise HTTPException(status_code=400, detail="bad file")
    sb = _sb()
    project = sb.table("projects").select("id, owner_id").eq("id", project_id).maybe_single().execute()
    if not project or not project.data or project.data["owner_id"] != owner_id:
        raise HTTPException(status_code=404, detail="project not found")
    job = sb.table("generation_jobs").insert({
        "owner_id": owner_id, "project_id": project_id, "job_type": "motion", "status": "queued",
        "input": {"motion_path": paths[0], "photo_path": paths[1], "prompt": str(body.get("prompt") or "")[:600],
                  "quality": "hd" if body.get("quality") == "hd" else "fast",
                  "seconds": 10 if body.get("seconds") == 10 else 5,
                  "match": "image" if body.get("match") == "image" else "video",
                  "audio": bool(body.get("audio", True)), "recreate": bool(body.get("recreate", True))},
    }).execute().data[0]
    make_motion.spawn(job["id"])
    return {"ok": True, "job_id": job["id"]}


@app.function(image=web_image, secrets=secrets)
@modal.fastapi_endpoint(method="POST")
async def enhance(request: Request):
    """The Create box's Enhance prompt button: {"idea", "scenes", "talk", "style"} -> {"text"}.
    Auth: the signed-in person's Supabase token (see _caller)."""
    uid = _caller(request)
    body = await request.json()
    idea = str(body.get("idea", "")).strip()[:3000]
    if not idea:
        raise HTTPException(status_code=400, detail="empty prompt")
    scenes = max(1, min(6, int(body.get("scenes") or 3)))
    text = await ScriptWriter().enhance.remote.aio(idea, scenes, bool(body.get("talk", True)),
                                                    "tv" if body.get("style") == "tv" else "")
    return {"text": text or idea}

def _caller(request) -> str | None:
    """Who is calling an endpoint. The web app sends the signed-in person's Supabase login token, which is
    checked with Supabase here: returns that person's user id, and the endpoints then only touch their own
    projects, jobs and files. The old shared password (WORKER_SHARED_SECRET, if set) still works and returns
    None, meaning a trusted server call. Anything else is refused, because every job spends money."""
    import hmac

    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    shared = os.environ.get("WORKER_SHARED_SECRET", "")
    if shared and hmac.compare_digest(auth.encode(), f"Bearer {shared}".encode()):
        return None
    if token.count(".") == 2:  # a JWT; Supabase says whose it is (and that it is real and not expired)
        try:
            user = _sb().auth.get_user(token)
            if user and user.user and user.user.id:
                return str(user.user.id)
        except Exception as e:  # noqa: BLE001
            print(f"token check failed: {e!r}", flush=True)
    raise HTTPException(status_code=401, detail="unauthorized")


def _owner(body_owner, uid: str | None) -> str:
    """The owner a request acts for: the signed-in person, never someone else named in the body."""
    if uid is not None and str(body_owner or uid) != uid:
        raise HTTPException(status_code=403, detail="not your project")
    return uid if uid is not None else str(body_owner or "")


EXPORT_SIZES = {"720p": (720, 1280), "1080p": (1080, 1920), "4k": (2160, 3840)}


def _sized_path(path: str, res: str) -> str:
    return path[:-4] + f"-{res}.mp4"


@app.function(image=gpu_image, secrets=secrets, cpu=4, memory=8192, timeout=900)
def export_size(path: str, res: str):
    """Download step: re-renders a finished video at 720p, 1080p or 4K (CPU only, no GPU)."""
    import subprocess
    import tempfile

    w, h = EXPORT_SIZES[res]
    sb = _sb()
    with tempfile.TemporaryDirectory() as d:
        src, out = f"{d}/in.mp4", f"{d}/out.mp4"
        open(src, "wb").write(sb.storage.from_("media").download(path))
        vf = (f"scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos,"
              f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1" + (",unsharp=5:5:0.6" if res == "4k" else ""))
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-vf", vf, "-c:v", "libx264",
                        "-preset", "veryfast" if res == "4k" else "medium", "-crf", "18", "-pix_fmt", "yuv420p",
                        "-c:a", "copy", "-movflags", "+faststart", out], check=True)
        sb.storage.from_("media").upload(_sized_path(path, res), open(out, "rb").read(),
                                         {"content-type": "video/mp4", "upsert": "true"})


def _resize_job(req: dict, uid: str | None = None):
    """The web app checked the signed-in user owns the video; start the size change."""
    owner_id, path, res = _owner(req.get("owner_id"), uid), str(req.get("path", "")), req.get("res")
    if res not in EXPORT_SIZES or not path.startswith(f"{owner_id}/") or ".." in path or not path.endswith(".mp4"):
        raise HTTPException(status_code=400, detail="bad export")
    export_size.spawn(path, res)
    return {"ok": True}


def _studio_job(req: dict, uid: str | None = None):
    """UGC Studio: the web app has checked the signed-in user owns the project and files (like the
    motion endpoint), so the job row is written here with the service key and started at once."""
    owner_id, project_id = _owner(req.get("owner_id"), uid), str(req.get("project_id", ""))
    job_type, inp = req.get("job_type"), req.get("input") or {}
    if job_type not in ("photo", "clip") or not isinstance(inp, dict):
        raise HTTPException(status_code=400, detail="bad job")
    for key in ("product_path", "avatar_path", "image_path"):
        v = inp.get(key)
        if v and (not str(v).startswith(f"{owner_id}/") or ".." in str(v)):  # only the owner's own files
            raise HTTPException(status_code=400, detail="bad file")
    sb = _sb()
    project = sb.table("projects").select("id, owner_id").eq("id", project_id).maybe_single().execute()
    if not project or not project.data or project.data["owner_id"] != owner_id:
        raise HTTPException(status_code=404, detail="project not found")
    job = sb.table("generation_jobs").insert({
        "owner_id": owner_id, "project_id": project_id, "job_type": job_type, "status": "queued", "input": inp,
    }).execute().data[0]
    (make_photos if job_type == "photo" else make_clip).spawn(job["id"])
    return {"ok": True, "job_id": job["id"]}


@app.function(image=web_image, secrets=secrets)
@modal.fastapi_endpoint(method="POST")
async def submit(request: Request):
    """Called by the web app with {"job_id": ...}. Auth: the signed-in person's Supabase token (see _caller)."""
    uid = _caller(request)
    body = await request.json()
    if isinstance(body.get("resize"), dict):
        return _resize_job(body["resize"], uid)
    if isinstance(body.get("studio"), dict):
        return _studio_job(body["studio"], uid)
    if body.get("review") in ("approve", "redo"):
        return _review_action(body["review"], str(body.get("job_id", "")), uid)
    job_id = str(body.get("job_id", ""))
    job = (
        _sb().table("generation_jobs").select("id, job_type, status, owner_id")
        .eq("id", job_id).maybe_single().execute()
    )
    if job and job.data and uid is not None and job.data["owner_id"] != uid:
        job = None
    if not job or not job.data or job.data["status"] != "queued":
        raise HTTPException(status_code=409, detail="job not found or not queued")
    if job.data["job_type"] == "script":
        ScriptWriter().run.spawn(job_id)
    elif job.data["job_type"] == "video":
        make_scene.spawn(job_id)
    elif job.data["job_type"] == "photo":
        make_photos.spawn(job_id)
    elif job.data["job_type"] == "clip":
        make_clip.spawn(job_id)
    else:
        raise HTTPException(status_code=400, detail="unsupported job type")
    return {"ok": True}

