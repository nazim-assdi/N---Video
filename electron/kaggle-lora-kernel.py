import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import torch


MUSUBI_REPO = "https://github.com/kohya-ss/musubi-tuner.git"
MUSUBI_COMMIT = "f8a1b03794a49239a3539015075f5123d6c07d66"
WAN_DIT_REPO = "Comfy-Org/Wan-2.1"
WAN_DIT_FILE = "split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors"
WAN_TEXT_REPO = "Wan-AI/Wan2.1-T2V-1.3B"
WAN_TEXT_FILE = "models_t5_umt5-xxl-enc-bf16.pth"
WAN_VAE_FILE = "Wan2.1_VAE.pth"


def say(message):
    print("[KalaNode LoRA] " + str(message), flush=True)


def run_command(command, cwd=None, env=None):
    say("Running: " + " ".join(str(item) for item in command[:5]))
    process = subprocess.Popen(
        [str(item) for item in command],
        cwd=str(cwd) if cwd else None,
        env=env or os.environ.copy(),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )
    tail = []
    for line in process.stdout:
        line = line.rstrip()
        if line:
            print(line, flush=True)
            tail.append(line)
            if len(tail) > 70:
                tail.pop(0)
    code = process.wait()
    if code != 0:
        raise RuntimeError(
            "Command failed with exit code " + str(code) + ": "
            + " ".join(str(item) for item in command[:4]) + "\n"
            + "\n".join(tail[-35:])
        )


def download_file(repo_id, filename, cache_dir):
    from huggingface_hub import hf_hub_download

    say("Downloading " + repo_id + "/" + filename + " (first run may use several GB).")
    cached = hf_hub_download(
        repo_id=repo_id,
        filename=filename,
        cache_dir=str(cache_dir),
    )
    cached_path = Path(cached)
    if not cached_path.is_file() or cached_path.stat().st_size < 1024 * 1024:
        raise RuntimeError("The downloaded model file is missing or incomplete: " + filename)
    say("Model ready in the Hugging Face cache: " + cached_path.name)
    return cached_path


def progress(percent, message):
    print("KALANODE_PROGRESS:" + str(int(percent)) + "|" + str(message), flush=True)


def main():
    if not torch.cuda.is_available():
        raise RuntimeError("Kaggle did not assign a CUDA GPU. Wan 2.1 LoRA training will not run on CPU.")
    gpu_count = torch.cuda.device_count()
    gpu_names = [torch.cuda.get_device_name(index) for index in range(gpu_count)]
    say("CUDA is ready: " + "; ".join(gpu_names))
    if gpu_count < 1:
        raise RuntimeError("No usable CUDA device was found.")

    job = JOB
    training_root = Path("/kaggle/temp/kalanode-wan21-lora")
    output_root = Path("/kaggle/working/kalanode-wan21-lora-output")
    cache_root = training_root / "hf-cache"
    tuner_root = training_root / "musubi-tuner"
    dataset_root = Path("/kaggle/input") / str(job["datasetSlug"])
    for folder in (training_root, output_root, cache_root):
        folder.mkdir(parents=True, exist_ok=True)

    videos = sorted(
        path for path in dataset_root.iterdir()
        if path.is_file() and path.suffix.lower() in (".mp4", ".webm")
    )
    if len(videos) < 3 or len(videos) > 12:
        raise RuntimeError(
            "Private Kaggle dataset must contain 3–12 MP4/WebM videos. "
            "Kaggle mounted " + str(len(videos)) + " supported clips."
        )

    say("Checking Kaggle scratch storage.")
    try:
        free_gb = shutil.disk_usage("/kaggle/temp").free / (1024 ** 3)
        say("Temporary storage available: %.1f GB." % free_gb)
        if free_gb < 18:
            raise RuntimeError(
                "Not enough Kaggle temporary storage for Wan 2.1 1.3B training. "
                "At least 18 GB free is required for the base model, T5 encoder, VAE and caches."
            )
    except OSError:
        pass

    if not tuner_root.exists():
        run_command(["git", "clone", "--filter=blob:none", MUSUBI_REPO, str(tuner_root)])
    run_command(["git", "checkout", MUSUBI_COMMIT], cwd=tuner_root)
    say("Installing Musubi Tuner dependencies without replacing Kaggle's preinstalled PyTorch.")
    run_command([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-e", "."], cwd=tuner_root)

    progress(8, "Downloading Wan 2.1 1.3B base model, T5 and VAE.")
    dit_path = download_file(WAN_DIT_REPO, WAN_DIT_FILE, cache_root)
    t5_path = download_file(WAN_TEXT_REPO, WAN_TEXT_FILE, cache_root)
    vae_path = download_file(WAN_TEXT_REPO, WAN_VAE_FILE, cache_root)

    dataset_config = training_root / "dataset.toml"
    dataset_config.write_text(
        "[general]\n"
        "resolution = [640, 384]\n"
        "caption_extension = \".txt\"\n"
        "batch_size = 1\n"
        "num_repeats = 3\n"
        "enable_bucket = true\n"
        "bucket_no_upscale = true\n\n"
        "[[datasets]]\n"
        "video_directory = " + json.dumps(str(dataset_root)) + "\n"
        "cache_directory = " + json.dumps(str(training_root / "latent-cache")) + "\n"
        "target_frames = [33]\n"
        "frame_extraction = \"head\"\n"
        "source_fps = 16.0\n",
        encoding="utf-8",
    )

    trigger = str(job["triggerToken"]).strip()
    for video in videos:
        caption_file = dataset_root / (video.stem + ".txt")
        if not caption_file.is_file():
            raise RuntimeError("A caption file is missing for " + video.name + ".")
        caption = caption_file.read_text(encoding="utf-8", errors="replace").strip()
        if trigger.lower() not in caption.lower():
            caption_file.write_text(trigger + ", " + caption, encoding="utf-8")

    progress(22, "Caching Wan 2.1 video latents (640×384, 33 frames).")
    run_command([
        sys.executable, "src/musubi_tuner/wan_cache_latents.py",
        "--dataset_config", str(dataset_config),
        "--vae", str(vae_path),
        "--vae_dtype", "float16",
        "--vae_cache_cpu",
    ], cwd=tuner_root)

    progress(30, "Caching captions with the Wan T5 encoder in low-memory FP8 mode.")
    run_command([
        sys.executable, "src/musubi_tuner/wan_cache_text_encoder_outputs.py",
        "--dataset_config", str(dataset_config),
        "--t5", str(t5_path),
        "--batch_size", "1",
        "--fp8_t5",
    ], cwd=tuner_root)

    output_name = str(job["name"])
    train_command = [
        "accelerate", "launch",
        "--num_cpu_threads_per_process", "1",
        "--mixed_precision", "fp16",
        "src/musubi_tuner/wan_train_network.py",
        "--task", "t2v-1.3B",
        "--dit", str(dit_path),
        "--dataset_config", str(dataset_config),
        "--vae", str(vae_path),
        "--vae_dtype", "float16",
        "--sdpa",
        "--mixed_precision", "fp16",
        "--save_precision", "fp16",
        "--optimizer_type", "adamw8bit",
        "--learning_rate", "0.0001",
        "--gradient_checkpointing",
        "--gradient_checkpointing_cpu_offload",
        "--max_data_loader_n_workers", "1",
        "--network_module", "networks.lora_wan",
        "--network_dim", str(int(job["rank"])),
        "--network_alpha", str(int(job["rank"])),
        "--timestep_sampling", "shift",
        "--discrete_flow_shift", "3.0",
        "--max_train_epochs", str(int(job["epochs"])),
        "--save_every_n_epochs", str(int(job["epochs"])),
        "--save_last_n_epochs", "1",
        "--seed", "42",
        "--output_dir", str(output_root),
        "--output_name", output_name,
    ]
    say(
        "Starting LoRA training: rank " + str(job["rank"])
        + ", " + str(job["epochs"]) + " epochs, "
        + str(len(videos)) + " clips. This may take a long time on free T4 GPUs."
    )
    if gpu_count > 1:
        train_command[2:2] = ["--multi_gpu", "--num_processes", str(min(gpu_count, 2))]
    progress(42, "Training the Wan 2.1 LoRA. This phase can take a long time on free GPUs.")
    run_command(train_command, cwd=tuner_root)
    progress(82, "LoRA training finished. Checking the saved adapter.")

    lora_files = sorted(
        (path for path in output_root.rglob("*.safetensors") if path.is_file()),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    if not lora_files:
        raise RuntimeError("Musubi Tuner finished but did not create a .safetensors LoRA file.")
    lora_path = lora_files[0]
    if lora_path.stat().st_size < 1024 or lora_path.stat().st_size > 512 * 1024 * 1024:
        raise RuntimeError("The trained LoRA output is empty or larger than 512 MB.")

    preview_path = output_root / (output_name + "-preview.mp4")
    preview_prompt = str(job["previewPrompt"]).strip()
    progress(88, "Rendering a short Wan 2.1 preview with the trained LoRA.")
    try:
        run_command([
            sys.executable, "src/musubi_tuner/wan_generate_video.py",
            "--task", "t2v-1.3B",
            "--dit", str(dit_path),
            "--vae", str(vae_path),
            "--vae_dtype", "float16",
            "--t5", str(t5_path),
            "--fp8_t5",
            "--lora_weight", str(lora_path),
            "--lora_multiplier", "0.8",
            "--prompt", preview_prompt,
            "--video_size", "384", "640",
            "--video_length", "33",
            "--fps", "16",
            "--infer_steps", "20",
            "--attn_mode", "sdpa",
            "--save_path", str(preview_path),
        ], cwd=tuner_root)
    except Exception as error:
        say("LoRA was trained, but the optional preview render failed: " + str(error)[-1800:])

    progress(96, "LoRA and preview outputs are ready for download.")
    result = {
        "ok": True,
        "loraPath": str(lora_path),
        "previewPath": str(preview_path) if preview_path.is_file() else "",
        "baseModel": "Wan 2.1 T2V 1.3B",
        "triggerToken": trigger,
    }
    print("KALANODE_RESULT:" + json.dumps(result), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("[KalaNode LoRA] ERROR: " + str(error)[-7000:], file=sys.stderr, flush=True)
        raise
