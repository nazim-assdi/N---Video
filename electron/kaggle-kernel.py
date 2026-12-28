import base64
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import requests
import torch


def say(message):
    print("[KalaNode] " + str(message), flush=True)


def run_command(command, cwd=None):
    say("Running: " + " ".join(str(item) for item in command[:4]))
    subprocess.run(command, cwd=str(cwd) if cwd else None, check=True)


def download_model(repo_id, filename, destination):
    from huggingface_hub import hf_hub_download
    say("Downloading model file: " + destination.name + " (this may take a while).")
    cached = hf_hub_download(
        repo_id=repo_id,
        filename=filename,
        cache_dir="/kaggle/temp/kalanode-hf-cache",
    )
    destination.parent.mkdir(parents=True, exist_ok=True)
    import shutil
    shutil.copy2(cached, destination)
    say("Model ready: " + destination.name)


def resize_input_image(image_bytes, width, height, destination):
    from PIL import Image
    from io import BytesIO
    image = Image.open(BytesIO(image_bytes)).convert("RGB")
    target_ratio = width / height
    current_ratio = image.width / image.height
    if current_ratio > target_ratio:
        crop_width = int(image.height * target_ratio)
        left = (image.width - crop_width) // 2
        image = image.crop((left, 0, left + crop_width, image.height))
    else:
        crop_height = int(image.width / target_ratio)
        top = (image.height - crop_height) // 2
        image = image.crop((0, top, image.width, top + crop_height))
    image = image.resize((width, height), Image.Resampling.LANCZOS)
    destination.parent.mkdir(parents=True, exist_ok=True)
    image.save(destination, format="JPEG", quality=90)


def wait_for_comfy(base_url, process, log_path, timeout_seconds=900):
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        if process.poll() is not None:
            detail = ""
            try:
                detail = log_path.read_text(encoding="utf-8", errors="replace")[-5000:]
            except Exception:
                pass
            raise RuntimeError("ComfyUI stopped before becoming ready. " + detail)
        try:
            response = requests.get(base_url + "/system_stats", timeout=8)
            if response.ok:
                return
        except requests.RequestException:
            pass
        time.sleep(5)
    raise RuntimeError("ComfyUI did not become ready in time.")


def build_workflow(job, uploaded_image_name):
    graph = {
        "1": {
            "class_type": "UNETLoader",
            "inputs": {
                "unet_name": "wan2.2_ti2v_5B_fp16.safetensors",
                "weight_dtype": "default",
            },
        },
        "2": {
            "class_type": "CLIPLoader",
            "inputs": {
                "clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
                "type": "wan",
                "device": "default",
            },
        },
        "3": {
            "class_type": "VAELoader",
            "inputs": {"vae_name": "wan2.2_vae.safetensors"},
        },
        "4": {
            "class_type": "ModelSamplingSD3",
            "inputs": {"model": ["1", 0], "shift": 8},
        },
        "5": {
            "class_type": "CLIPTextEncode",
            "inputs": {"clip": ["2", 0], "text": job["prompt"]},
        },
        "6": {
            "class_type": "CLIPTextEncode",
            "inputs": {"clip": ["2", 0], "text": job.get("negativePrompt", "")},
        },
        "7": {
            "class_type": "Wan22ImageToVideoLatent",
            "inputs": {
                "positive": ["5", 0],
                "negative": ["6", 0],
                "vae": ["3", 0],
                "width": int(job["width"]),
                "height": int(job["height"]),
                "length": int(job["frames"]),
                "batch_size": 1,
            },
        },
        "9": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["4", 0],
                "positive": ["7", 0],
                "negative": ["7", 1],
                "latent_image": ["7", 2],
                "seed": int(job["seed"]),
                "steps": 20,
                "cfg": 5,
                "sampler_name": "uni_pc",
                "scheduler": "simple",
                "denoise": 1,
            },
        },
        "10": {
            "class_type": "VAEDecode",
            "inputs": {"samples": ["9", 0], "vae": ["3", 0]},
        },
        "11": {
            "class_type": "CreateVideo",
            "inputs": {"images": ["10", 0], "fps": 24},
        },
        "12": {
            "class_type": "SaveVideo",
            "inputs": {
                "video": ["11", 0],
                "filename_prefix": "KalaNode-Wan22",
                "format": "mp4",
                "codec": "h264",
            },
        },
    }
    if uploaded_image_name:
        graph["8"] = {
            "class_type": "LoadImage",
            "inputs": {"image": uploaded_image_name},
        }
        graph["7"]["inputs"]["start_image"] = ["8", 0]
    return graph


def gpu_environment_diagnostic():
    details = [
        "PyTorch " + str(torch.__version__),
        "CUDA build " + str(torch.version.cuda or "CPU-only"),
        "CUDA_VISIBLE_DEVICES=" + str(os.environ.get("CUDA_VISIBLE_DEVICES", "<unset>")),
    ]
    try:
        probe = subprocess.run(
            ["nvidia-smi", "-L"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        output = (probe.stdout or probe.stderr or "").strip()
        details.append("nvidia-smi: " + (output[:600] if output else "no NVIDIA device reported"))
    except Exception as error:
        details.append("nvidia-smi unavailable: " + str(error)[:180])
    return "; ".join(details)


def main():
    if not torch.cuda.is_available():
        raise RuntimeError(
            "Kaggle started this kernel without a usable CUDA GPU. "
            "KalaNode requested GPU T4 ×2 (NvidiaTeslaT4). "
            + gpu_environment_diagnostic()
            + ". Check Kaggle GPU quota and account GPU eligibility; the render will not continue on CPU."
        )
    say("GPU detected: " + torch.cuda.get_device_name(0) + " (devices: " + str(torch.cuda.device_count()) + ")")
    say("Starting Wan 2.2 TI2V-5B setup.")

    temp_root = Path("/kaggle/temp")
    working_root = Path("/kaggle/working")
    comfy_dir = temp_root / "kalanode-comfyui"
    log_path = temp_root / "kalanode-comfyui.log"
    input_dir = comfy_dir / "input"
    comfy_dir.parent.mkdir(parents=True, exist_ok=True)

    if not comfy_dir.exists():
        run_command(["git", "clone", "--depth", "1", "https://github.com/comfyanonymous/ComfyUI.git", str(comfy_dir)])
    say("Installing ComfyUI dependencies while preserving Kaggle's preinstalled CUDA PyTorch.")
    requirements = (comfy_dir / "requirements.txt").read_text(encoding="utf-8").splitlines()
    filtered_requirements = []
    for requirement in requirements:
        normalized = requirement.strip().lower()
        package_name = normalized.split(";", 1)[0].split("[", 1)[0].split("=", 1)[0].split("<", 1)[0].split(">", 1)[0].strip()
        if package_name in ("torch", "torchvision", "torchaudio"):
            continue
        filtered_requirements.append(requirement)
    requirements_file = temp_root / "kalanode-comfy-requirements.txt"
    requirements_file.write_text("\n".join(filtered_requirements) + "\n", encoding="utf-8")
    run_command([sys.executable, "-m", "pip", "install", "-q", "-r", str(requirements_file)])
    run_command([sys.executable, "-m", "pip", "install", "-q", "huggingface_hub"])

    diffusion = comfy_dir / "models" / "diffusion_models" / "wan2.2_ti2v_5B_fp16.safetensors"
    text_encoder = comfy_dir / "models" / "text_encoders" / "umt5_xxl_fp8_e4m3fn_scaled.safetensors"
    vae = comfy_dir / "models" / "vae" / "wan2.2_vae.safetensors"

    if not diffusion.is_file():
        download_model(
            "Comfy-Org/Wan_2.2_ComfyUI_Repackaged",
            "split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors",
            diffusion,
        )
    if not text_encoder.is_file():
        download_model(
            "Comfy-Org/Wan_2.1_ComfyUI_repackaged",
            "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
            text_encoder,
        )
    if not vae.is_file():
        download_model(
            "Comfy-Org/Wan_2.2_ComfyUI_Repackaged",
            "split_files/vae/wan2.2_vae.safetensors",
            vae,
        )

    input_image_name = None
    image_b64 = JOB.get("sourceImageBase64", "")
    prepared_image = None
    if JOB.get("mode") == "image-to-video":
        if not image_b64:
            raise RuntimeError("The Image-to-Video job has no source image.")
        raw_image = base64.b64decode(image_b64)
        prepared_image = input_dir / "kalanode-reference.jpg"
        resize_input_image(raw_image, int(JOB["width"]), int(JOB["height"]), prepared_image)

    process = None
    log_file = None
    try:
        log_file = open(log_path, "w", encoding="utf-8")
        process = subprocess.Popen(
            [sys.executable, "main.py", "--listen", "127.0.0.1", "--port", "8188", "--lowvram"],
            cwd=str(comfy_dir),
            stdout=log_file,
            stderr=subprocess.STDOUT,
            env={**os.environ, "PYTHONUTF8": "1"},
        )
        base_url = "http://127.0.0.1:8188"
        wait_for_comfy(base_url, process, log_path)
        if JOB.get("mode") == "image-to-video":
            say("Uploading the reference image to ComfyUI.")
            with open(prepared_image, "rb") as image_file:
                upload = requests.post(
                    base_url + "/upload/image",
                    files={"image": ("kalanode-reference.jpg", image_file, "image/jpeg")},
                    data={"overwrite": "true"},
                    timeout=120,
                )
            upload.raise_for_status()
            input_image_name = upload.json().get("name")
            if not input_image_name:
                raise RuntimeError("ComfyUI did not accept the reference image.")

        workflow = build_workflow(JOB, input_image_name)
        say("Submitting Wan 2.2 video workflow.")
        submitted = requests.post(base_url + "/prompt", json={"prompt": workflow}, timeout=120)
        if not submitted.ok:
            raise RuntimeError("ComfyUI rejected the workflow: " + submitted.text[-5000:])
        prompt_id = submitted.json().get("prompt_id")
        if not prompt_id:
            raise RuntimeError("ComfyUI did not return a video job ID.")

        deadline = time.time() + 4 * 60 * 60
        history_item = None
        while time.time() < deadline:
            if process.poll() is not None:
                raise RuntimeError("ComfyUI stopped during video generation. " + log_path.read_text(encoding="utf-8", errors="replace")[-5000:])
            history_response = requests.get(base_url + "/history/" + prompt_id, timeout=30)
            history_response.raise_for_status()
            history = history_response.json()
            if prompt_id in history:
                history_item = history[prompt_id]
                status = history_item.get("status", {})
                if status.get("completed") is True:
                    break
                if status.get("status_str") == "error":
                    messages = status.get("messages", [])
                    raise RuntimeError("ComfyUI workflow failed: " + json.dumps(messages)[-4000:])
            time.sleep(12)
        else:
            raise RuntimeError("Wan 2.2 generation exceeded the 4-hour job limit.")

        output_records = []
        for node_output in (history_item or {}).get("outputs", {}).values():
            for key in ("videos", "images", "gifs"):
                for record in node_output.get(key, []) or []:
                    if str(record.get("filename", "")).lower().endswith(".mp4"):
                        output_records.append(record)
        if not output_records:
            raise RuntimeError("ComfyUI finished but no MP4 file was found in its output.")
        selected = output_records[-1]
        params = {
            "filename": selected.get("filename", ""),
            "subfolder": selected.get("subfolder", ""),
            "type": selected.get("type", "output"),
        }
        video_response = requests.get(base_url + "/view", params=params, timeout=300)
        video_response.raise_for_status()
        result_path = working_root / "KalaNode-Wan22.mp4"
        with open(result_path, "wb") as output_file:
            output_file.write(video_response.content)
        if result_path.stat().st_size == 0:
            raise RuntimeError("ComfyUI returned an empty MP4.")
        say("Video saved to Kaggle output: " + str(result_path))
    finally:
        if process and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                process.kill()
        if log_file:
            log_file.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        say("ERROR: " + str(error))
        raise
