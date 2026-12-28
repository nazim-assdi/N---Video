import argparse
import base64
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path


def emit(phase, progress, message):
    print("KALANODE_EVENT:" + json.dumps({
        "phase": phase,
        "progress": progress,
        "message": message,
    }), flush=True)


def result(payload):
    print("KALANODE_RESULT:" + json.dumps(payload), flush=True)


def add_kaggle_packages():
    packages = os.environ.get("KALANODE_KAGGLE_PACKAGES")
    if packages and packages not in sys.path:
        sys.path.insert(0, packages)


def create_api():
    add_kaggle_packages()
    from kaggle.api.kaggle_api_extended import KaggleApi
    api = KaggleApi()
    api.authenticate()
    return api


def status_name(value):
    if hasattr(value, "name"):
        value = value.name
    text = str(value).split(".")[-1].strip().upper()
    numeric = {
        "0": "UNKNOWN",
        "1": "QUEUED",
        "2": "RUNNING",
        "3": "COMPLETE",
        "4": "ERROR",
        "5": "CANCELLED",
    }
    return numeric.get(text, text)


def check_gpu_quota(api):
    try:
        quota = api.quota_view()
    except Exception:
        emit("preparing", 10, "Could not read Kaggle GPU quota; continuing with an explicit T4 GPU request.")
        return
    gpu_quota = getattr(quota, "gpu_quota", None)
    if gpu_quota is None:
        emit("preparing", 10, "Kaggle GPU quota details are not available; checking GPU allocation.")
        return
    total = getattr(gpu_quota, "total_time_allowed", None)
    used = getattr(gpu_quota, "time_used", None)
    if total is not None and used is not None:
        remaining_seconds = max(0.0, total.total_seconds() - used.total_seconds())
        remaining_hours = remaining_seconds / 3600.0
        if remaining_seconds <= 0:
            raise RuntimeError("Your Kaggle account has no GPU quota remaining for this quota period. Check Kaggle Settings → Quota and retry when GPU time is available.")
        emit("preparing", 10, "Kaggle GPU quota available: approximately %.1f hours." % remaining_hours)


def verify_gpu_metadata(api, kernel_id, work_root):
    verify_dir = work_root / "verified-kernel-metadata"
    verify_dir.mkdir(parents=True, exist_ok=True)
    api.kernels_pull(kernel_id, str(verify_dir), metadata=True, quiet=True)
    metadata_path = verify_dir / "kernel-metadata.json"
    if not metadata_path.is_file():
        raise RuntimeError("Kaggle accepted the render request, but KalaNode could not verify the saved GPU setting.")
    saved = json.loads(metadata_path.read_text(encoding="utf-8"))
    enabled = saved.get("enable_gpu") is True or str(saved.get("enable_gpu", "")).lower() == "true"
    machine_shape = str(saved.get("machine_shape") or "").strip()
    if not enabled or machine_shape != "NvidiaTeslaT4":
        raise RuntimeError(
            "Kaggle did not save the requested GPU accelerator. "
            "KalaNode requested GPU T4 ×2 (NvidiaTeslaT4), but Kaggle returned "
            + json.dumps({"enable_gpu": saved.get("enable_gpu"), "machine_shape": machine_shape})
            + ". Check the Kaggle account's GPU access and retry."
        )


def run_check():
    api = create_api()
    username = ""
    config_dir = os.environ.get("KAGGLE_CONFIG_DIR", "")
    credential_path = Path(config_dir) / "kaggle.json"
    if credential_path.is_file():
        username = json.loads(credential_path.read_text(encoding="utf-8")).get("username", "")
    api.kernels_list(page=1, page_size=1, mine=True)
    result({"ok": True, "username": username})


def run_generate(job_config_path):
    api = create_api()
    credential_path = Path(os.environ["KAGGLE_CONFIG_DIR"]) / "kaggle.json"
    credentials = json.loads(credential_path.read_text(encoding="utf-8"))
    username = credentials["username"].strip()
    job = json.loads(Path(job_config_path).read_text(encoding="utf-8"))

    work_root = Path(job_config_path).resolve().parent / "runner"
    work_root.mkdir(parents=True, exist_ok=True)
    kernel_dir = work_root / "kernel"
    kernel_dir.mkdir(parents=True, exist_ok=True)
    output_dir = work_root / "output"
    output_dir.mkdir(parents=True, exist_ok=True)
    kernel_slug = "kalanode-wan22-cloud-render"
    kernel_id = username + "/" + kernel_slug
    kernel_source_name = kernel_slug + ".py"

    template_path = Path(__file__).with_name("kaggle-kernel.py")
    template = template_path.read_text(encoding="utf-8")
    encoded_job = base64.b64encode(json.dumps(job, separators=(",", ":")).encode("utf-8")).decode("ascii")
    source = (
        "import base64, json\n"
        "JOB = json.loads(base64.b64decode('" + encoded_job + "').decode('utf-8'))\n"
        + template
    )
    (kernel_dir / kernel_source_name).write_text(source, encoding="utf-8")
    metadata = {
        "id": kernel_id,
        "title": "KalaNode Wan22 Cloud Render",
        "code_file": kernel_source_name,
        "language": "python",
        "kernel_type": "script",
        "is_private": True,
        "enable_gpu": "true",
        "enable_internet": "true",
        "machine_shape": "NvidiaTeslaT4",
        "dataset_sources": [],
        "competition_sources": [],
        "kernel_sources": [],
        "model_sources": [],
    }
    (kernel_dir / "kernel-metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    check_gpu_quota(api)
    emit("uploading", 15, "Submitting a private Wan 2.2 GPU T4 ×2 job to Kaggle...")
    pushed = api.kernels_push(str(kernel_dir), acc="NvidiaTeslaT4")
    verify_gpu_metadata(api, kernel_id, work_root)
    version = getattr(pushed, "version_number", None) or getattr(pushed, "versionNumber", None)
    kernel_url = getattr(pushed, "url", "") or ("https://www.kaggle.com/code/" + kernel_id)

    emit("queued", 23, "Kaggle saved GPU T4 ×2 settings. Waiting for the GPU session to start...")
    deadline = time.time() + 10.5 * 60 * 60
    last_status = ""
    while time.time() < deadline:
        status_response = api.kernels_status(kernel_id)
        status = status_name(getattr(status_response, "status", ""))
        failure = str(getattr(status_response, "failure_message", "") or "").strip()
        if status != last_status:
            last_status = status
            if "RUN" in status:
                emit("running", 38, "Wan 2.2 is generating video on the Kaggle GPU. Keep KalaNode open.")
            elif "QUEUE" in status or "PENDING" in status or "INITIAL" in status:
                emit("queued", 25, "Kaggle GPU is queued. Waiting for the session to start...")
            else:
                emit("running", 35, "Kaggle job status: " + status)
        if any(token in status for token in ("COMPLETE", "SUCCESS", "SUCCEEDED", "FINISHED")):
            break
        if any(token in status for token in ("ERROR", "FAIL", "CANCEL", "ABORT", "STOPPED")):
            try:
                log = api.kernels_logs(kernel_id)
            except Exception:
                log = ""
            detail = failure or str(log or "")[-5000:] or ("Kaggle kernel ended with status " + status)
            raise RuntimeError(detail)
        time.sleep(25)
    else:
        raise RuntimeError("Kaggle has not completed the job within the 10.5-hour wait limit. Check the private kernel in Kaggle before retrying.")

    emit("downloading", 90, "Kaggle finished. Downloading the MP4 into KalaNode...")
    output_files, _ = api.kernels_output(
        kernel_id,
        str(output_dir),
        file_pattern=r".*\.mp4$",
        force=True,
        quiet=True,
    )
    mp4_files = [Path(item) for item in output_files if str(item).lower().endswith(".mp4") and Path(item).is_file()]
    if not mp4_files:
        raise RuntimeError("Kaggle completed but did not return an MP4 file. Open the Kaggle kernel output to inspect the run.")
    mp4_files.sort(key=lambda item: item.stat().st_size, reverse=True)
    selected = mp4_files[0]
    final_path = work_root / "KalaNode-Wan22.mp4"
    shutil.copy2(selected, final_path)
    result({
        "ok": True,
        "outputPath": str(final_path),
        "kernelUrl": kernel_url,
        "version": version,
    })




def run_train_lora(job_config_path):
    api = create_api()
    credential_path = Path(os.environ["KAGGLE_CONFIG_DIR"]) / "kaggle.json"
    credentials = json.loads(credential_path.read_text(encoding="utf-8"))
    username = credentials["username"].strip()
    job = json.loads(Path(job_config_path).read_text(encoding="utf-8"))

    work_root = Path(job_config_path).resolve().parent / "wan21-lora-runner"
    dataset_dir = work_root / "dataset"
    kernel_dir = work_root / "kernel"
    output_dir = work_root / "output"
    for folder in (dataset_dir, kernel_dir, output_dir):
        folder.mkdir(parents=True, exist_ok=True)

    local_clips = Path(job_config_path).resolve().parent / "clips"
    clip_files = sorted(
        item for item in local_clips.iterdir()
        if item.is_file() and item.suffix.lower() in (".mp4", ".webm")
    )
    if len(clip_files) < 3 or len(clip_files) > 12:
        raise RuntimeError("The private Wan 2.1 dataset must contain 3–12 video clips.")
    for source in clip_files:
        shutil.copy2(source, dataset_dir / source.name)
        caption = local_clips / (source.stem + ".txt")
        if not caption.is_file():
            raise RuntimeError("A caption file is missing for " + source.name + ".")
        shutil.copy2(caption, dataset_dir / caption.name)

    dataset_slug = str(job["datasetSlug"])
    dataset_id = username + "/" + dataset_slug
    dataset_metadata = {
        "title": str(dataset_slug),
        "id": dataset_id,
        "licenses": [{"name": "other"}],
        "subtitle": "Private user-provided videos for a KalaNode Wan 2.1 LoRA training run",
        "description": (
            "Private training dataset uploaded by its owner from KalaNode Studio. "
            "The videos and captions are user-provided and are not released publicly or relicensed for redistribution. "
            "Delete this private dataset from Kaggle after training if you no longer need it."
        ),
        "keywords": ["video", "private", "training"],
    }
    (dataset_dir / "dataset-metadata.json").write_text(
        json.dumps(dataset_metadata, indent=2), encoding="utf-8"
    )

    check_gpu_quota(api)
    emit("uploading", 12, "Uploading your clips to a new PRIVATE Kaggle dataset...")
    dataset_response = api.dataset_create_new(
        str(dataset_dir),
        public=False,
        quiet=True,
        convert_to_csv=False,
        dir_mode="skip",
    )
    dataset_error = str(getattr(dataset_response, "error", "") or "").strip()
    dataset_status = str(getattr(dataset_response, "status", "") or "").strip().lower()
    if dataset_error or dataset_status == "error":
        raise RuntimeError("Kaggle could not create the private training dataset: " + (dataset_error or dataset_status))
    emit("uploading", 24, "Private training dataset created. Preparing the GPU training kernel...")

    kernel_slug = str(job["kernelSlug"])
    kernel_id = username + "/" + kernel_slug
    kernel_source_name = "kalanode-wan21-lora.py"
    template_path = Path(__file__).with_name("kaggle-lora-kernel.py")
    template = template_path.read_text(encoding="utf-8")
    encoded_job = base64.b64encode(json.dumps(job, separators=(",", ":")).encode("utf-8")).decode("ascii")
    source = (
        "import base64, json\n"
        "JOB = json.loads(base64.b64decode('" + encoded_job + "').decode('utf-8'))\n"
        + template
    )
    (kernel_dir / kernel_source_name).write_text(source, encoding="utf-8")
    metadata = {
        "id": kernel_id,
        "title": kernel_slug,
        "code_file": kernel_source_name,
        "language": "python",
        "kernel_type": "script",
        "is_private": True,
        "enable_gpu": "true",
        "enable_internet": "true",
        "machine_shape": "NvidiaTeslaT4",
        "dataset_sources": [dataset_id],
        "competition_sources": [],
        "kernel_sources": [],
        "model_sources": [],
    }
    (kernel_dir / "kernel-metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    emit("uploading", 30, "Submitting a private Wan 2.1 1.3B LoRA training job to Kaggle T4 ×2...")
    pushed = api.kernels_push(str(kernel_dir), acc="NvidiaTeslaT4")
    verify_gpu_metadata(api, kernel_id, work_root)
    version = getattr(pushed, "version_number", None) or getattr(pushed, "versionNumber", None)
    kernel_url = getattr(pushed, "url", "") or ("https://www.kaggle.com/code/" + kernel_id)

    emit("queued", 35, "Kaggle saved the T4 ×2 accelerator settings. Waiting for the training session...")
    deadline = time.time() + 10.5 * 60 * 60
    last_status = ""
    last_log_check = 0.0
    last_log_text = ""
    last_kernel_progress = 42
    while time.time() < deadline:
        status_response = api.kernels_status(kernel_id)
        status = status_name(getattr(status_response, "status", ""))
        failure = str(getattr(status_response, "failure_message", "") or "").strip()
        if status != last_status:
            last_status = status
            if "RUN" in status:
                emit("running", 42, "Wan 2.1 1.3B LoRA is training on Kaggle GPU. Keep KalaNode open.")
            elif "QUEUE" in status or "PENDING" in status or "INITIAL" in status:
                emit("queued", 38, "Kaggle GPU is queued. Waiting for the training session...")
            else:
                emit("running", 42, "Wan LoRA training status: " + status)
        if time.time() - last_log_check > 75:
            last_log_check = time.time()
            try:
                logs = api.kernels_logs(kernel_id)
                if isinstance(logs, bytes):
                    logs = logs.decode("utf-8", errors="replace")
                log_text = str(logs or "")
                if log_text and log_text != last_log_text:
                    last_log_text = log_text[-18000:]
                    progress_matches = re.findall(r"KALANODE_PROGRESS:(\\d+)\\|([^\\r\\n]+)", log_text)
                    if progress_matches:
                        try:
                            last_kernel_progress = max(last_kernel_progress, min(96, int(progress_matches[-1][0])))
                            emit("running", last_kernel_progress, progress_matches[-1][1][:220])
                        except (TypeError, ValueError):
                            pass
                    if "OUT_OF_MEMORY" in log_text.upper() or "CUDA OUT OF MEMORY" in log_text.upper():
                        emit("running", 48, "The training process reported a GPU memory warning. Checking the final Kaggle status...")
            except Exception:
                pass
        if any(token in status for token in ("COMPLETE", "SUCCESS", "SUCCEEDED", "FINISHED")):
            break
        if any(token in status for token in ("ERROR", "FAIL", "CANCEL", "ABORT", "STOPPED")):
            try:
                logs = api.kernels_logs(kernel_id)
            except Exception:
                logs = ""
            detail = failure or str(logs or "")[-6500:] or ("Kaggle LoRA training kernel ended with status " + status)
            raise RuntimeError(detail)
        time.sleep(25)
    else:
        raise RuntimeError(
            "Wan 2.1 LoRA training exceeded Kaggle's wait limit. Check the private kernel before starting another run."
        )

    emit("downloading", 88, "Training finished. Downloading the LoRA and preview from Kaggle...")
    output_files, _ = api.kernels_output(
        kernel_id,
        str(output_dir),
        file_pattern=r".*\.(safetensors|mp4)$",
        force=True,
        quiet=True,
    )
    downloaded = [
        Path(item) for item in output_files
        if str(item).lower().endswith((".safetensors", ".mp4")) and Path(item).is_file()
    ]
    lora_files = [item for item in downloaded if item.suffix.lower() == ".safetensors"]
    preview_files = [item for item in downloaded if item.suffix.lower() == ".mp4"]
    if not lora_files:
        try:
            logs = api.kernels_logs(kernel_id)
        except Exception:
            logs = ""
        raise RuntimeError(
            "Kaggle completed, but no .safetensors LoRA was returned. "
            + str(logs or "")[-5000:]
        )
    lora_files.sort(key=lambda item: item.stat().st_mtime, reverse=True)
    selected_lora = lora_files[0]
    final_lora = work_root / selected_lora.name
    shutil.copy2(selected_lora, final_lora)

    preview_path = ""
    if preview_files:
        preview_files.sort(key=lambda item: item.stat().st_size, reverse=True)
        selected_preview = preview_files[0]
        final_preview = work_root / (str(job["name"]) + "-preview.mp4")
        shutil.copy2(selected_preview, final_preview)
        preview_path = str(final_preview)

    result({
        "ok": True,
        "loraPath": str(final_lora),
        "previewPath": preview_path,
        "datasetId": dataset_id,
        "kernelUrl": kernel_url,
        "version": version,
    })

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--action", choices=("check", "generate", "train-lora"), required=True)
    parser.add_argument("--job-config")
    args = parser.parse_args()
    try:
        if args.action == "check":
            emit("connecting", 5, "Authenticating with Kaggle...")
            run_check()
        elif args.action == "generate":
            if not args.job_config or not Path(args.job_config).is_file():
                raise RuntimeError("The local Wan 2.2 job configuration is missing.")
            run_generate(args.job_config)
        else:
            if not args.job_config or not Path(args.job_config).is_file():
                raise RuntimeError("The local Wan 2.1 LoRA job configuration is missing.")
            run_train_lora(args.job_config)
    except Exception as error:
        print("KALANODE_ERROR:" + str(error)[-7000:], file=sys.stderr, flush=True)
        raise


if __name__ == "__main__":
    main()
